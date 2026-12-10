import { DurableObject } from "cloudflare:workers";
import {
  HttpError,
  createRoomState,
  expiresAt,
  isExpired,
  joinRoomState,
  roomSummary,
  snapshot,
  submitMovesState,
  touchActivity,
  validateRoomCreate,
  verifyOwner,
} from "./game.js";

const ROOM_ID_PATTERN = /^[a-zA-Z0-9-]+$/;
const NOT_FOUND_MESSAGE =
  "ルームが見つかりません。削除されたか、サーバーが再起動した可能性があります。";

function buildCorsHeaders(request, env) {
  const configured = (env?.FRONTEND_URL || "*").trim();
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Player-Token, X-Room-Token",
  };
  if (configured === "*") {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }
  const allowed = configured
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const origin = request.headers.get("Origin");
  headers["Vary"] = "Origin";
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function errorResponse(err, extraHeaders = {}) {
  if (err instanceof HttpError) {
    return jsonResponse({ detail: err.detail }, err.status, extraHeaders);
  }
  return jsonResponse(
    { detail: "サーバーエラーが発生しました。" },
    500,
    extraHeaders,
  );
}

async function readJsonBody(request) {
  const text = await request.text();
  if (!text) {
    throw new HttpError(422, "リクエストボディが空です。");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(422, "JSONの形式が不正です。");
  }
}

function getLobbyStub(env) {
  return env.LOBBY.get(env.LOBBY.idFromName("global"));
}

function getRoomStub(env, roomId) {
  return env.ROOMS.get(env.ROOMS.idFromName(roomId));
}

function withCors(response, corsHeaders) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export class LobbyDO extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/list") {
      const entries = await this.ctx.storage.list({ prefix: "room:" });
      const now = Date.now();
      const active = [];
      const expiredIds = [];
      for (const [key, entry] of entries) {
        if (entry.expiresAt !== null && entry.expiresAt <= now) {
          expiredIds.push(key.slice(5));
        } else {
          active.push(entry);
        }
      }
      if (expiredIds.length > 0) {
        await this.ctx.storage.delete(expiredIds.map((id) => `room:${id}`));
        this.ctx.waitUntil(
          Promise.all(
            expiredIds.map((id) =>
              getRoomStub(this.env, id)
                .fetch("https://room/internal-expire", { method: "POST" })
                .catch(() => {}),
            ),
          ),
        );
      }
      active.sort((a, b) => b.seq - a.seq);
      return jsonResponse(active.map((entry) => entry.summary));
    }

    if (request.method === "POST" && url.pathname === "/upsert") {
      const { summary, expiresAt: exp } = await request.json();
      const key = `room:${summary.id}`;
      const existing = await this.ctx.storage.get(key);
      let seq = existing?.seq;
      if (seq === undefined) {
        seq = ((await this.ctx.storage.get("seq")) ?? 0) + 1;
        await this.ctx.storage.put("seq", seq);
      }
      await this.ctx.storage.put(key, { seq, summary, expiresAt: exp });
      return jsonResponse({ ok: true });
    }

    if (request.method === "POST" && url.pathname === "/remove") {
      const { id } = await request.json();
      await this.ctx.storage.delete(`room:${id}`);
      const warmupId = await this.ctx.storage.get("warmupId");
      if (warmupId === id) {
        await this.ctx.storage.delete("warmupId");
      }
      return jsonResponse({ ok: true });
    }

    if (request.method === "GET" && url.pathname === "/warmup") {
      const id = (await this.ctx.storage.get("warmupId")) ?? null;
      return jsonResponse({ id });
    }

    if (request.method === "POST" && url.pathname === "/warmup") {
      const { id } = await request.json();
      await this.ctx.storage.put("warmupId", id);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ detail: "Not Found" }, 404);
  }
}

export class RoomDO extends DurableObject {
  #queue = Promise.resolve();

  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", JSON.stringify({ type: "pong" })),
    );
  }

  #runExclusive(fn) {
    const next = this.#queue.then(fn, fn);
    this.#queue = next.catch(() => {});
    return next;
  }

  async #saveRoom(room) {
    await this.ctx.storage.put("room", room);
    const exp = expiresAt(room);
    if (exp !== null) {
      await this.ctx.storage.setAlarm(exp);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async #syncLobby(room) {
    const lobby = getLobbyStub(this.env);
    if (room.name === "__warmup__") {
      await lobby.fetch("https://lobby/warmup", {
        method: "POST",
        body: JSON.stringify({ id: room.id }),
      });
      return;
    }
    await lobby.fetch("https://lobby/upsert", {
      method: "POST",
      body: JSON.stringify({
        summary: roomSummary(room),
        expiresAt: expiresAt(room),
      }),
    });
  }

  async #removeFromLobby(roomId) {
    if (!roomId) return;
    await getLobbyStub(this.env).fetch("https://lobby/remove", {
      method: "POST",
      body: JSON.stringify({ id: roomId }),
    });
  }

  #broadcast(payload) {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        try {
          ws.close(1011, "Send failed");
        } catch {
          /* Ignore already closed sockets. */
        }
      }
    }
  }

  async #destroyRoom(reason, roomId) {
    this.#broadcast({ type: "room_deleted", reason });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4004, reason);
      } catch {
        /* Ignore already closed sockets. */
      }
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await this.#removeFromLobby(roomId);
  }

  async #loadActiveRoom() {
    const room = await this.ctx.storage.get("room");
    if (!room) return null;
    if (isExpired(room, Date.now())) {
      await this.#destroyRoom("expired", room.id);
      return null;
    }
    return room;
  }

  async alarm() {
    await this.#runExclusive(async () => {
      const room = await this.ctx.storage.get("room");
      if (!room) return;
      if (isExpired(room, Date.now())) {
        await this.#destroyRoom("expired", room.id);
      } else {
        const exp = expiresAt(room);
        if (exp !== null) {
          await this.ctx.storage.setAlarm(exp);
        }
      }
    });
  }

  async webSocketMessage(ws, _message) {
    try {
      ws.send(JSON.stringify({ type: "pong" }));
    } catch {
      try {
        ws.close(1011, "Send failed");
      } catch {
        /* Ignore already closed sockets. */
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      /* Ignore already closed sockets. */
    }
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      /* Ignore already closed sockets. */
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" && path.startsWith("/ws/")) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return jsonResponse({ detail: "WebSocket upgrade required" }, 426);
      }
      return this.#runExclusive(async () => {
        const room = await this.#loadActiveRoom();
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        if (!room) {
          server.accept();
          server.close(4004, "Room not found");
          return new Response(null, { status: 101, webSocket: client });
        }
        this.ctx.acceptWebSocket(server);
        server.send(JSON.stringify({ type: "room", room: snapshot(room) }));
        return new Response(null, { status: 101, webSocket: client });
      });
    }

    try {
      return await this.#runExclusive(async () => {
        if (request.method === "POST" && path === "/internal-init") {
          const { roomId, settings } = await request.json();
          const room = createRoomState(settings, { id: roomId });
          await this.#saveRoom(room);
          await this.#syncLobby(room);
          return jsonResponse(
            { ...snapshot(room), owner_token: room._owner_token },
            201,
          );
        }

        if (request.method === "POST" && path === "/internal-expire") {
          const room = await this.ctx.storage.get("room");
          if (room && isExpired(room, Date.now())) {
            await this.#destroyRoom("expired", room.id);
          }
          return jsonResponse({ ok: true });
        }

        const room = await this.#loadActiveRoom();
        if (!room) {
          throw new HttpError(404, NOT_FOUND_MESSAGE);
        }

        if (request.method === "GET" && /^\/rooms\/[^/]+$/.test(path)) {
          return jsonResponse(snapshot(room));
        }

        if (request.method === "DELETE" && /^\/rooms\/[^/]+$/.test(path)) {
          verifyOwner(room, request.headers.get("X-Room-Token"));
          await this.#destroyRoom("deleted", room.id);
          return jsonResponse({ deleted: true });
        }

        if (request.method === "POST" && path.endsWith("/activity")) {
          touchActivity(room, {
            playerToken: request.headers.get("X-Player-Token"),
            ownerToken: request.headers.get("X-Room-Token"),
          });
          await this.#saveRoom(room);
          await this.#syncLobby(room);
          return jsonResponse({ active: true });
        }

        if (request.method === "POST" && path.endsWith("/join")) {
          const body = await readJsonBody(request);
          const result = joinRoomState(
            room,
            body,
            request.headers.get("X-Player-Token"),
          );
          await this.#saveRoom(room);
          await this.#syncLobby(room);
          this.#broadcast({ type: "room", room: result.room });
          return jsonResponse(result);
        }

        if (request.method === "POST" && path.endsWith("/submit")) {
          const body = await readJsonBody(request);
          const result = submitMovesState(
            room,
            body,
            request.headers.get("X-Player-Token"),
          );
          if (result.changed) {
            await this.#saveRoom(room);
            await this.#syncLobby(room);
            this.#broadcast({ type: "room", room: result.room });
          }
          return jsonResponse(result.room);
        }

        return jsonResponse({ detail: "Not Found" }, 404);
      });
    } catch (err) {
      return errorResponse(err);
    }
  }
}

export default {
  async fetch(request, env) {
    const cors = buildCorsHeaders(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === "GET" && path === "/health") {
        return jsonResponse({ status: "online", version: 2 }, 200, cors);
      }

      if (request.method === "GET" && path === "/rooms") {
        const res = await getLobbyStub(env).fetch("https://lobby/list");
        return withCors(res, cors);
      }

      if (request.method === "POST" && path === "/rooms") {
        const raw = await readJsonBody(request);
        const settings = validateRoomCreate(raw);

        if (settings.name === "__warmup__") {
          const warmupRes = await getLobbyStub(env).fetch(
            "https://lobby/warmup",
          );
          const { id: existingId } = await warmupRes.json();
          if (existingId) {
            const check = await getRoomStub(env, existingId).fetch(
              `https://room/rooms/${existingId}`,
            );
            if (check.ok) {
              const data = await check.json();
              return jsonResponse(data, 201, cors);
            }
          }
        }

        const roomId = crypto.randomUUID();
        const res = await getRoomStub(env, roomId).fetch(
          "https://room/internal-init",
          {
            method: "POST",
            body: JSON.stringify({ roomId, settings }),
          },
        );
        return withCors(res, cors);
      }

      const wsMatch = path.match(/^\/ws\/([^/]+)$/);
      if (wsMatch && request.method === "GET") {
        const roomId = wsMatch[1];
        if (!ROOM_ID_PATTERN.test(roomId)) {
          return jsonResponse({ detail: NOT_FOUND_MESSAGE }, 404, cors);
        }
        return getRoomStub(env, roomId).fetch(request);
      }

      const roomMatch = path.match(
        /^\/rooms\/([^/]+)(?:\/(join|submit|activity))?$/,
      );
      if (roomMatch) {
        const roomId = roomMatch[1];
        if (!ROOM_ID_PATTERN.test(roomId)) {
          return jsonResponse({ detail: NOT_FOUND_MESSAGE }, 404, cors);
        }
        const res = await getRoomStub(env, roomId).fetch(request);
        return withCors(res, cors);
      }

      return jsonResponse({ detail: "Not Found" }, 404, cors);
    } catch (err) {
      return errorResponse(err, cors);
    }
  },
};
