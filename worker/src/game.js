/**
 * Pure game engine for Markovian Town.
 * Ports backend/main.py with identical math, validation, AI, and state transitions.
 */

export const EPSILON = 0.01;

export const DEFAULT_PLAYER_ICONS = [
  "まぐろ.png",
  "いか.png",
  "えび.png",
  "たまご.png",
  "かっぱ.png",
  "てっか.png",
  "なっとう.png",
  "ふと.png",
  "ちゅうとろ.png",
];

export const DEFAULT_NEUTRAL_NAMES = [
  "駅",
  "公園",
  "学校",
  "映画館",
  "図書館",
  "広場",
];

const ROOM_CREATE_KEYS = new Set([
  "name",
  "num_players_N",
  "num_non_player_nodes_M",
  "points_per_round_K",
  "max_turns_S",
  "ai_player_positions",
  "idle_timeout_minutes",
]);

const JOIN_REQUEST_KEYS = new Set(["player_id", "name"]);
const SUBMISSION_KEYS = new Set(["round", "request_id", "moves"]);
const MOVE_KEYS = new Set(["source", "target", "delta"]);

export class HttpError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export function transitionMatrix(weights, alpha = 1.0, epsilon = EPSILON) {
  const n = weights.length;
  if (
    !n ||
    weights.some(
      (row) =>
        row.length !== n || row.some((w) => !Number.isFinite(w) || w < 0),
    )
  ) {
    throw new Error("Weights must form a nonnegative square matrix.");
  }
  return weights.map((row) => {
    const sum = row.reduce((a, b) => a + b, 0) + n * epsilon;
    return row.map(
      (w) => alpha * (sum ? (w + epsilon) / sum : 1 / n) + (1 - alpha) / n,
    );
  });
}

export function stationaryDistribution(transition) {
  const n = transition.length;
  const a = transition.map((_, i) => [
    ...transition.map((row, j) => row[i] - Number(i === j)),
    0,
  ]);
  a[n - 1] = [...Array(n).fill(1), 1];
  // Partial pivoting for stable, fast solves even when convergence is very slow.
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    if (Math.abs(divisor) < 1e-14) {
      throw new Error("Stationary distribution is not unique.");
    }
    for (let j = col; j <= n; j++) a[col][j] /= divisor;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = col; j <= n; j++) a[row][j] -= factor * a[col][j];
    }
  }
  const values = a.map((row) => Math.max(0, row[n]));
  const sum = values.reduce((acc, v) => acc + v, 0);
  return values.map((value) => value / sum);
}

export function updateScores(room) {
  const transition = transitionMatrix(room.matrix);
  room.transition = transition;
  room.scores = stationaryDistribution(transition);
}

export function generateToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStrictInt(value) {
  return typeof value === "number" && Number.isInteger(value);
}

function assertAllowedKeys(obj, allowed, label = "入力") {
  if (!isPlainObject(obj)) {
    throw new HttpError(422, `${label}の形式が不正です。`);
  }
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new HttpError(422, `不明な項目があります: ${key}`);
    }
  }
}

export function validateRoomCreate(raw) {
  const input = raw === undefined ? {} : raw;
  assertAllowedKeys(input, ROOM_CREATE_KEYS, "ルーム設定");

  const nameRaw = input.name === undefined ? "はじめての街" : input.name;
  if (
    typeof nameRaw !== "string" ||
    nameRaw.length < 1 ||
    nameRaw.length > 40
  ) {
    throw new HttpError(422, "ルーム名は1〜40文字で入力してください。");
  }
  const name = nameRaw.trim();
  if (!name) {
    throw new HttpError(422, "ルーム名を入力してください。");
  }

  const numPlayersN =
    input.num_players_N === undefined ? 2 : input.num_players_N;
  if (!isStrictInt(numPlayersN) || numPlayersN < 1 || numPlayersN > 6) {
    throw new HttpError(422, "プレイヤー数は1〜6の整数にしてください。");
  }

  const numNeutralsM =
    input.num_non_player_nodes_M === undefined
      ? 2
      : input.num_non_player_nodes_M;
  if (!isStrictInt(numNeutralsM) || numNeutralsM < 0 || numNeutralsM > 6) {
    throw new HttpError(422, "中立ノード数は0〜6の整数にしてください。");
  }

  if (numPlayersN + numNeutralsM < 2 || numPlayersN + numNeutralsM > 10) {
    throw new HttpError(422, "街のノード数は合計2〜10個にしてください。");
  }

  const pointsPerRoundK =
    input.points_per_round_K === undefined ? 3 : input.points_per_round_K;
  if (
    !isStrictInt(pointsPerRoundK) ||
    pointsPerRoundK < 1 ||
    pointsPerRoundK > 20
  ) {
    throw new HttpError(422, "ポイントは1〜20の整数にしてください。");
  }

  const maxTurnsS = input.max_turns_S === undefined ? 5 : input.max_turns_S;
  if (!isStrictInt(maxTurnsS) || maxTurnsS < 1 || maxTurnsS > 12) {
    throw new HttpError(422, "ターン数は1〜12の整数にしてください。");
  }

  const aiRaw =
    input.ai_player_positions === undefined ? [] : input.ai_player_positions;
  if (!Array.isArray(aiRaw) || aiRaw.some((p) => !isStrictInt(p))) {
    throw new HttpError(422, "AIのプレイヤー番号が不正です。");
  }
  if (aiRaw.some((p) => p < 1 || p > numPlayersN)) {
    throw new HttpError(422, "AIのプレイヤー番号が不正です。");
  }
  if (new Set(aiRaw).size >= numPlayersN) {
    throw new HttpError(422, "少なくとも1人は人間のプレイヤーにしてください。");
  }

  const idleTimeout =
    input.idle_timeout_minutes === undefined ? 60 : input.idle_timeout_minutes;
  if (!isStrictInt(idleTimeout) || idleTimeout < 0 || idleTimeout > 1440) {
    throw new HttpError(422, "無操作タイムアウトは0〜1440の整数にしてください。");
  }

  return {
    name,
    num_players_N: numPlayersN,
    num_non_player_nodes_M: numNeutralsM,
    points_per_round_K: pointsPerRoundK,
    max_turns_S: maxTurnsS,
    ai_player_positions: [...aiRaw],
    idle_timeout_minutes: idleTimeout,
  };
}

export function validateJoinRequest(raw) {
  assertAllowedKeys(raw, JOIN_REQUEST_KEYS, "参加リクエスト");
  if (typeof raw.player_id !== "string") {
    throw new HttpError(422, "player_id を指定してください。");
  }
  let name = null;
  if (raw.name !== undefined && raw.name !== null) {
    if (typeof raw.name !== "string" || raw.name.length < 1 || raw.name.length > 24) {
      throw new HttpError(422, "名前は1〜24文字で入力してください。");
    }
    name = raw.name;
  }
  return { player_id: raw.player_id, name };
}

export function validateSubmission(raw) {
  assertAllowedKeys(raw, SUBMISSION_KEYS, "提出データ");
  if (!isStrictInt(raw.round) || raw.round < 1) {
    throw new HttpError(422, "round は1以上の整数にしてください。");
  }
  if (
    typeof raw.request_id !== "string" ||
    raw.request_id.length < 8 ||
    raw.request_id.length > 80
  ) {
    throw new HttpError(422, "request_id は8〜80文字で指定してください。");
  }
  const movesRaw = raw.moves === undefined ? [] : raw.moves;
  if (!Array.isArray(movesRaw) || movesRaw.length > 20) {
    throw new HttpError(422, "moves は20件以内の配列で指定してください。");
  }
  const moves = movesRaw.map((move) => {
    assertAllowedKeys(move, MOVE_KEYS, "変更内容");
    if (typeof move.source !== "string" || typeof move.target !== "string") {
      throw new HttpError(422, "source と target は文字列にしてください。");
    }
    if (!isStrictInt(move.delta) || move.delta < -20 || move.delta > 20) {
      throw new HttpError(422, "delta は-20〜20の整数にしてください。");
    }
    return { source: move.source, target: move.target, delta: move.delta };
  });
  return { round: raw.round, request_id: raw.request_id, moves };
}

export function createRoomState(
  rawSettings,
  {
    id = crypto.randomUUID(),
    ownerToken = generateToken(),
    now = Date.now(),
  } = {},
) {
  const settings = validateRoomCreate(rawSettings);
  const { name, ...restSettings } = settings;
  const n = settings.num_players_N;
  const m = settings.num_non_player_nodes_M;
  const aiSet = new Set(settings.ai_player_positions);

  const nodes = [];
  for (let i = 0; i < n; i++) {
    nodes.push({
      id: `p${i + 1}`,
      name: `プレイヤー ${i + 1}`,
      kind: "player",
      name_key: "player",
      icon: DEFAULT_PLAYER_ICONS[i % DEFAULT_PLAYER_ICONS.length],
      is_ai: aiSet.has(i + 1),
    });
  }
  for (let i = 0; i < m; i++) {
    nodes.push({
      id: `n${i + 1}`,
      name: DEFAULT_NEUTRAL_NAMES[i],
      name_key: DEFAULT_NEUTRAL_NAMES[i],
      kind: "neutral",
      is_ai: false,
    });
  }

  const weights = Array.from({ length: n + m }, (_, i) =>
    Array.from({ length: n + m }, (_, j) =>
      i === j ? 0 : (i < n) !== (j < n) ? 2 : 1,
    ),
  );

  const room = {
    id,
    name,
    settings: restSettings,
    nodes,
    matrix: weights,
    round: 1,
    status: "playing",
    revision: 0,
    epsilon: EPSILON,
    history: [],
    _tokens: {},
    _pending: {},
    _receipts: {},
    _owner_token: ownerToken,
    _last_activity_at: now,
  };
  updateScores(room);
  room.history.push({
    round: 0,
    matrix: structuredClone(weights),
    scores: [...room.scores],
    changes: [],
    moves: [],
  });
  return room;
}

export function snapshot(room) {
  const pub = {};
  for (const [key, value] of Object.entries(room)) {
    if (!key.startsWith("_")) {
      pub[key] = structuredClone(value);
    }
  }
  pub.submitted = Object.keys(room._pending);
  pub.players = room.nodes
    .filter((node) => node.kind === "player")
    .map((node) => ({
      ...structuredClone(node),
      claimed: Object.hasOwn(room._tokens, node.id),
    }));
  return pub;
}

export function roomSummary(room) {
  return {
    id: room.id,
    name: room.name,
    round: room.round,
    status: room.status,
    settings: structuredClone(room.settings),
    players: room.nodes
      .filter((node) => node.kind === "player")
      .map((node) => ({
        ...structuredClone(node),
        claimed: Object.hasOwn(room._tokens, node.id),
      })),
  };
}

export function expiresAt(room) {
  const timeout = room.settings.idle_timeout_minutes;
  if (room.name === "__warmup__" || timeout <= 0) return null;
  return room._last_activity_at + timeout * 60_000;
}

export function isExpired(room, now = Date.now()) {
  const deadline = expiresAt(room);
  return deadline !== null && now >= deadline;
}

export function computerMoves(room, playerIndex) {
  const weights = room.matrix.map((row) => [...row]);
  const nPlayers = room.settings.num_players_N;
  const planned = new Map();

  for (let step = 0; step < room.settings.points_per_round_K; step++) {
    let best = null;
    for (let source = 0; source < weights.length; source++) {
      for (let target = 0; target < nPlayers; target++) {
        const delta = target === playerIndex ? 1 : -1;
        if (weights[source][target] + delta < 0) continue;
        weights[source][target] += delta;
        const scores = stationaryDistribution(transitionMatrix(weights));
        let maxRival = 0;
        let hasRival = false;
        for (let r = 0; r < nPlayers; r++) {
          if (r === playerIndex) continue;
          if (!hasRival || scores[r] > maxRival) {
            maxRival = scores[r];
            hasRival = true;
          }
        }
        const value = scores[playerIndex] - (hasRival ? maxRival : 0);
        weights[source][target] -= delta;
        if (best === null || value > best.value) {
          best = { value, source, target, delta };
        }
      }
    }
    if (best === null) break;
    weights[best.source][best.target] += best.delta;
    const key = `${best.source},${best.target}`;
    planned.set(key, (planned.get(key) ?? 0) + best.delta);
  }

  const result = [];
  for (const [key, delta] of planned.entries()) {
    if (!delta) continue;
    const [s, t] = key.split(",").map(Number);
    result.push({
      source: room.nodes[s].id,
      target: room.nodes[t].id,
      delta,
    });
  }
  return result;
}

function resolveRound(room) {
  const before = room.matrix.map((row) => [...row]);
  const n = before.length;
  const deltas = Array.from({ length: n }, () => Array(n).fill(0));
  const index = new Map(room.nodes.map((node, i) => [node.id, i]));
  const revealed = [];

  for (let i = 0; i < room.nodes.length; i++) {
    const node = room.nodes[i];
    if (node.kind !== "player") continue;
    const moves = node.is_ai
      ? computerMoves(room, i)
      : room._pending[node.id];
    for (const move of moves) {
      deltas[index.get(move.source)][index.get(move.target)] += move.delta;
      revealed.push({ ...move, player_id: node.id });
    }
  }

  const after = before.map((row, i) =>
    row.map((val, j) => Math.max(0, val + deltas[i][j])),
  );
  room.matrix = after;
  updateScores(room);

  const changes = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (!deltas[i][j]) continue;
      changes.push({
        source: room.nodes[i].id,
        target: room.nodes[j].id,
        before: before[i][j],
        after: after[i][j],
        delta: after[i][j] - before[i][j],
        requested_delta: deltas[i][j],
      });
    }
  }

  room.history.push({
    round: room.round,
    matrix: structuredClone(room.matrix),
    scores: [...room.scores],
    changes,
    moves: revealed,
  });
  room._pending = {};
  room.round += 1;
  if (room.round > room.settings.max_turns_S) {
    room.status = "finished";
  }
}

export function joinRoomState(
  room,
  rawRequest,
  playerToken,
  { now = Date.now(), tokenFactory = generateToken } = {},
) {
  const req = validateJoinRequest(rawRequest);
  if (room.status === "finished") {
    throw new HttpError(
      409,
      "終了したゲームです。結果を見たり、新しいルームを作ったりできます。",
    );
  }
  const node = room.nodes.find(
    (p) => p.id === req.player_id && p.kind === "player",
  );
  if (!node || node.is_ai) {
    throw new HttpError(400, "人間のプレイヤーを選んでください。");
  }
  let token = room._tokens[node.id];
  if (token && !timingSafeEqual(token, playerToken || "")) {
    throw new HttpError(
      409,
      "このプレイヤーは参加済みです。別の席を選んでください。",
    );
  }
  token = token || tokenFactory();
  room._tokens[node.id] = token;
  if (req.name && req.name.trim()) {
    node.name = req.name.trim();
    delete node.name_key;
  }
  room.revision += 1;
  room._last_activity_at = now;
  return { token, player_id: node.id, room: snapshot(room) };
}

function submissionsEqual(a, b) {
  if (a.round !== b.round || a.request_id !== b.request_id) return false;
  if (a.moves.length !== b.moves.length) return false;
  for (let i = 0; i < a.moves.length; i++) {
    if (
      a.moves[i].source !== b.moves[i].source ||
      a.moves[i].target !== b.moves[i].target ||
      a.moves[i].delta !== b.moves[i].delta
    ) {
      return false;
    }
  }
  return true;
}

export function submitMovesState(
  room,
  rawSubmission,
  playerToken,
  { now = Date.now() } = {},
) {
  const req = validateSubmission(rawSubmission);
  const playerEntry = Object.entries(room._tokens).find(([, token]) =>
    timingSafeEqual(token, playerToken || ""),
  );
  if (!playerEntry) {
    throw new HttpError(
      403,
      "参加情報がありません。ロビーから参加し直してください。",
    );
  }
  const [playerId] = playerEntry;
  const receiptKey = `${playerId}:${req.request_id}`;
  if (Object.hasOwn(room._receipts, receiptKey)) {
    if (!submissionsEqual(room._receipts[receiptKey], req)) {
      throw new HttpError(409, "同じ送信番号で異なる内容は送れません。");
    }
    return { room: snapshot(room), changed: false };
  }
  if (room.status === "finished" || req.round !== room.round) {
    throw new HttpError(
      409,
      "ラウンドが変わりました。最新の盤面を確認してください。",
    );
  }
  if (Object.hasOwn(room._pending, playerId)) {
    throw new HttpError(409, "このラウンドは提出済みです。");
  }
  const budget = room.settings.points_per_round_K;
  const spent = req.moves.reduce((acc, move) => acc + Math.abs(move.delta), 0);
  if (spent > budget) {
    throw new HttpError(400, "使えるポイントを超えています。");
  }

  const index = new Map(room.nodes.map((node, i) => [node.id, i]));
  const seen = new Set();
  for (const move of req.moves) {
    if (
      !index.has(move.source) ||
      !index.has(move.target) ||
      move.delta === 0
    ) {
      throw new HttpError(400, "辺または変更量が不正です。");
    }
    const edgeKey = `${move.source}\0${move.target}`;
    if (seen.has(edgeKey)) {
      throw new HttpError(400, "同じ辺への変更はまとめてください。");
    }
    seen.add(edgeKey);
    if (
      room.matrix[index.get(move.source)][index.get(move.target)] + move.delta <
      0
    ) {
      throw new HttpError(400, "辺の重みは0未満にできません。");
    }
  }

  room._pending[playerId] = req.moves.map((m) => ({ ...m }));
  room._receipts[receiptKey] = {
    round: req.round,
    request_id: req.request_id,
    moves: req.moves.map((m) => ({ ...m })),
  };

  const humans = room.nodes
    .filter((node) => node.kind === "player" && !node.is_ai)
    .map((node) => node.id);
  if (humans.every((pid) => Object.hasOwn(room._pending, pid))) {
    resolveRound(room);
  }

  room.revision += 1;
  room._last_activity_at = now;
  return { room: snapshot(room), changed: true };
}

export function verifyOwner(room, ownerToken) {
  if (!timingSafeEqual(room._owner_token, ownerToken || "")) {
    throw new HttpError(403, "ルームを削除できるのは作成者だけです。");
  }
}

export function touchActivity(room, { playerToken, ownerToken }, now = Date.now()) {
  const isOwner = timingSafeEqual(room._owner_token, ownerToken || "");
  const isPlayer = Object.values(room._tokens).some((token) =>
    timingSafeEqual(token, playerToken || ""),
  );
  if (!isOwner && !isPlayer) {
    throw new HttpError(
      403,
      "参加情報がありません。ロビーから参加し直してください。",
    );
  }
  room._last_activity_at = now;
}
