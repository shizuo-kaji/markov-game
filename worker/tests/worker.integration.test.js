import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WORKER_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitForHealth(baseUrl, child, logs) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `wrangler dev exited early with code ${child.exitCode}\n${logs.join("")}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return await res.json();
    } catch {
      /* Still starting up. */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for wrangler dev\n${logs.join("")}`);
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const waiters = [];
    let closedInfo = null;
    const closeWaiters = [];

    ws.addEventListener("message", (event) => {
      const data = JSON.parse(event.data);
      if (waiters.length > 0) {
        waiters.shift()(data);
      } else {
        messages.push(data);
      }
    });

    ws.addEventListener("close", (event) => {
      closedInfo = { code: event.code, reason: event.reason };
      while (closeWaiters.length > 0) {
        closeWaiters.shift()(closedInfo);
      }
    });

    ws.addEventListener("open", () => {
      resolve({
        ws,
        nextMessage(timeoutMs = 5000) {
          if (messages.length > 0) return Promise.resolve(messages.shift());
          return new Promise((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error("Timed out waiting for WebSocket message")),
              timeoutMs,
            );
            waiters.push((msg) => {
              clearTimeout(timer);
              res(msg);
            });
          });
        },
        waitClose(timeoutMs = 5000) {
          if (closedInfo) return Promise.resolve(closedInfo);
          return new Promise((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error("Timed out waiting for WebSocket close")),
              timeoutMs,
            );
            closeWaiters.push((info) => {
              clearTimeout(timer);
              res(info);
            });
          });
        },
      });
    });

    ws.addEventListener("error", () => {
      reject(new Error("WebSocket failed to connect"));
    });
  });
}

let baseUrl = "";
let wsBaseUrl = "";
let wranglerProc = null;
let tempDir = "";

before(async () => {
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  wsBaseUrl = `ws://127.0.0.1:${port}`;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "markov-worker-test-"));
  const wranglerBin = path.join(
    WORKER_DIR,
    "node_modules",
    "wrangler",
    "bin",
    "wrangler.js",
  );
  const logs = [];
  wranglerProc = spawn(
    process.execPath,
    [
      wranglerBin,
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--persist-to",
      tempDir,
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: WORKER_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CI: "true" },
    },
  );
  wranglerProc.stdout.on("data", (chunk) => logs.push(chunk.toString()));
  wranglerProc.stderr.on("data", (chunk) => logs.push(chunk.toString()));

  const health = await waitForHealth(baseUrl, wranglerProc, logs);
  assert.deepEqual(health, { status: "online", version: 2 });
});

after(async () => {
  if (wranglerProc && wranglerProc.exitCode === null) {
    if (process.platform === "win32" && wranglerProc.pid) {
      try {
        execFileSync("taskkill", ["/pid", String(wranglerProc.pid), "/t", "/f"], {
          stdio: "ignore",
        });
      } catch {
        wranglerProc.kill();
      }
    } else {
      wranglerProc.kill();
    }
    await new Promise((resolve) => {
      wranglerProc.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
  }
  if (tempDir) {
    fs.rmSync(tempDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  }
});

test("CORS preflight and health headers work", async () => {
  const allowedPreflight = await fetch(`${baseUrl}/rooms`, {
    method: "OPTIONS",
    headers: { Origin: "https://shizuo-kaji.github.io" },
  });
  assert.equal(allowedPreflight.status, 204);
  assert.equal(
    allowedPreflight.headers.get("access-control-allow-origin"),
    "https://shizuo-kaji.github.io",
  );
  assert.match(allowedPreflight.headers.get("vary") || "", /Origin/i);
  assert.match(
    allowedPreflight.headers.get("access-control-allow-headers") || "",
    /X-Player-Token/i,
  );

  const deniedPreflight = await fetch(`${baseUrl}/rooms`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(deniedPreflight.status, 204);
  assert.equal(
    deniedPreflight.headers.get("access-control-allow-origin"),
    null,
  );
});

test("warmup room is reused and hidden from lobby", async () => {
  const r1 = await fetch(`${baseUrl}/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "__warmup__" }),
  });
  assert.equal(r1.status, 201);
  const first = await r1.json();

  const r2 = await fetch(`${baseUrl}/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "__warmup__" }),
  });
  assert.equal(r2.status, 201);
  const second = await r2.json();
  assert.equal(second.id, first.id);

  const list = await (await fetch(`${baseUrl}/rooms`)).json();
  assert.deepEqual(list, []);
});

test("full multiplayer HTTP + WebSocket lifecycle", async () => {
  // Create room
  const createRes = await fetch(`${baseUrl}/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "統合テスト街" }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(created.owner_token);

  // Appears in lobby without leaking owner_token
  const lobby = await (await fetch(`${baseUrl}/rooms`)).json();
  assert.equal(lobby.length, 1);
  assert.equal(lobby[0].id, created.id);
  assert.equal(JSON.stringify(lobby).includes(created.owner_token), false);

  // Connect WebSocket
  const client = await connectWs(`${wsBaseUrl}/ws/${created.id}`);
  const initialMsg = await client.nextMessage();
  assert.equal(initialMsg.type, "room");
  assert.equal(initialMsg.room.id, created.id);

  // Heartbeat ping -> pong
  client.ws.send("ping");
  const pongMsg = await client.nextMessage();
  assert.equal(pongMsg.type, "pong");

  // Join p1 & p2
  const j1 = await (
    await fetch(`${baseUrl}/rooms/${created.id}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: "p1", name: "Alice" }),
    })
  ).json();
  const wsUpdate1 = await client.nextMessage();
  assert.equal(wsUpdate1.type, "room");
  assert.equal(wsUpdate1.room.players[0].claimed, true);
  assert.equal(JSON.stringify(wsUpdate1).includes(j1.token), false);

  const j2 = await (
    await fetch(`${baseUrl}/rooms/${created.id}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: "p2", name: "Bob" }),
    })
  ).json();
  const wsUpdate2 = await client.nextMessage();
  assert.equal(wsUpdate2.room.players[1].claimed, true);

  // Concurrent final submissions
  const move = [{ source: "n1", target: "p1", delta: -2 }];
  const [s1, s2] = await Promise.all([
    fetch(`${baseUrl}/rooms/${created.id}/submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Player-Token": j1.token,
      },
      body: JSON.stringify({ round: 1, request_id: "req-player-1", moves: move }),
    }),
    fetch(`${baseUrl}/rooms/${created.id}/submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Player-Token": j2.token,
      },
      body: JSON.stringify({ round: 1, request_id: "req-player-2", moves: move }),
    }),
  ]);
  assert.equal(s1.status, 200);
  assert.equal(s2.status, 200);

  // Drain WS messages until round 2 snapshot arrives
  let resolvedMsg = await client.nextMessage();
  if (resolvedMsg.room.round === 1) {
    resolvedMsg = await client.nextMessage();
  }
  assert.equal(resolvedMsg.room.round, 2);
  assert.equal(resolvedMsg.room.matrix[2][0], 0);
  assert.equal(resolvedMsg.room.history.at(-1).changes[0].requested_delta, -4);

  // Activity check
  const actNoAuth = await fetch(`${baseUrl}/rooms/${created.id}/activity`, {
    method: "POST",
  });
  assert.equal(actNoAuth.status, 403);
  const actPlayer = await fetch(`${baseUrl}/rooms/${created.id}/activity`, {
    method: "POST",
    headers: { "X-Player-Token": j1.token },
  });
  assert.equal(actPlayer.status, 200);

  // Delete requires owner token
  const badDel = await fetch(`${baseUrl}/rooms/${created.id}`, {
    method: "DELETE",
    headers: { "X-Room-Token": j1.token },
  });
  assert.equal(badDel.status, 403);

  const delRes = await fetch(`${baseUrl}/rooms/${created.id}`, {
    method: "DELETE",
    headers: { "X-Room-Token": created.owner_token },
  });
  assert.equal(delRes.status, 200);

  const deletedMsg = await client.nextMessage();
  assert.deepEqual(deletedMsg, { type: "room_deleted", reason: "deleted" });
  const closed = await client.waitClose();
  assert.equal(closed.code, 4004);

  const afterList = await (await fetch(`${baseUrl}/rooms`)).json();
  assert.deepEqual(afterList, []);
  const afterGet = await fetch(`${baseUrl}/rooms/${created.id}`);
  assert.equal(afterGet.status, 404);
});

test("connecting WebSocket to missing room closes with code 4004", async () => {
  const client = await connectWs(`${wsBaseUrl}/ws/nonexistent-room-id`);
  const closed = await client.waitClose();
  assert.equal(closed.code, 4004);
});
