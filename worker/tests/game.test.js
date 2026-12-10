import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildTransitionMatrix,
  stationaryDistribution as frontendStationary,
} from "../../frontend/src/utils/markov.js";
import {
  HttpError,
  createRoomState,
  expiresAt,
  isExpired,
  joinRoomState,
  snapshot,
  stationaryDistribution,
  submitMovesState,
  touchActivity,
  transitionMatrix,
  validateRoomCreate,
  verifyOwner,
} from "../src/game.js";

const cases = JSON.parse(
  readFileSync(new URL("../../tests/markov-cases.json", import.meta.url)),
);

function assertCloseArray(actual, expected, atol = 1e-12) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i++) {
    assert.ok(
      Math.abs(actual[i] - expected[i]) <= atol,
      `Index ${i}: expected ${expected[i]}, got ${actual[i]}`,
    );
  }
}

test("worker math matches shared markov-cases.json and frontend model", () => {
  for (const scenario of cases) {
    const workerP = transitionMatrix(scenario.weights, scenario.alpha);
    const workerPi = stationaryDistribution(workerP);
    const frontendP = buildTransitionMatrix(scenario.weights, scenario.alpha);
    const frontendPi = frontendStationary(frontendP);

    assert.equal(workerP.length, frontendP.length);
    for (let i = 0; i < workerP.length; i++) {
      assertCloseArray(workerP[i], frontendP[i]);
      assert.ok(
        Math.abs(workerP[i].reduce((a, b) => a + b, 0) - 1) <= 1e-12,
      );
    }
    assertCloseArray(workerPi, frontendPi);
    assert.ok(Math.abs(workerPi.reduce((a, b) => a + b, 0) - 1) <= 1e-12);
  }
});

test("recommended defaults are symmetric and scored", () => {
  const room = createRoomState({ name: "test" }, { id: "room-1", now: 1000 });
  const pub = snapshot(room);
  assert.deepEqual(
    [
      pub.settings.num_players_N,
      pub.settings.num_non_player_nodes_M,
      pub.settings.points_per_round_K,
      pub.settings.max_turns_S,
    ],
    [2, 2, 3, 5],
  );
  assertCloseArray(pub.scores, [0.25, 0.25, 0.25, 0.25]);
  for (let i = 0; i < pub.matrix.length; i++) {
    for (let j = 0; j < pub.matrix.length; j++) {
      assert.equal(pub.matrix[i][j], pub.matrix[j][i]);
    }
  }
  assert.equal(pub.history[0].round, 0);
});

test("default names have localization keys but custom names do not", () => {
  const room = createRoomState({ name: "test" }, { id: "room-1", now: 1000 });
  const initial = snapshot(room);
  assert.equal(initial.players[0].name_key, "player");
  assert.equal(initial.nodes[2].name_key, "駅");

  const joined = joinRoomState(
    room,
    { player_id: "p1", name: "駅" },
    null,
    { now: 2000 },
  ).room;
  assert.equal(joined.players[0].name, "駅");
  assert.equal("name_key" in joined.players[0], false);
  assert.equal(joined.nodes[2].name_key, "駅");
  assert.deepEqual(joined.matrix, initial.matrix);
  assert.deepEqual(joined.scores, initial.scores);
});

test("invalid settings are rejected with 422", () => {
  const invalidPayloads = [
    { num_players_N: 0 },
    { num_players_N: 1, num_non_player_nodes_M: 0 },
    { points_per_round_K: 0 },
    { num_players_N: 6, num_non_player_nodes_M: 6 },
    { ai_player_positions: [1, 2] },
    { name: "  " },
    { max_turns_S: 1.5 },
    { idle_timeout_minutes: -1 },
    { idle_timeout_minutes: 1441 },
    { idle_timeout_minutes: 2.5 },
    { idle_timeout_minutes: true },
    { unknown_field: 123 },
  ];
  for (const payload of invalidPayloads) {
    assert.throws(
      () => validateRoomCreate({ name: "test", ...payload }),
      (err) => err instanceof HttpError && err.status === 422,
    );
  }
});

test("claims cannot be stolen or used for other players", () => {
  const room = createRoomState({ name: "test" }, { id: "room-1", now: 1000 });
  const { token } = joinRoomState(room, { player_id: "p1" }, null, {
    now: 1000,
  });

  assert.throws(
    () => joinRoomState(room, { player_id: "p1" }, null, { now: 1100 }),
    (err) => err instanceof HttpError && err.status === 409,
  );

  const rejoined = joinRoomState(
    room,
    { player_id: "p1", name: "new name" },
    token,
    { now: 1200 },
  );
  assert.equal(rejoined.token, token);
  assert.equal(rejoined.room.players[0].name, "new name");

  assert.throws(
    () =>
      submitMovesState(
        room,
        { round: 1, request_id: "request-0001", moves: [] },
        "wrong-token",
      ),
    (err) => err instanceof HttpError && err.status === 403,
  );
});

test("submissions remain private until simultaneous resolution", () => {
  const room = createRoomState({ name: "test" }, { id: "room-1", now: 1000 });
  const initialMatrix = snapshot(room).matrix;
  const first = joinRoomState(room, { player_id: "p1" }, null).token;
  const second = joinRoomState(room, { player_id: "p2" }, null).token;

  const afterFirst = submitMovesState(
    room,
    {
      round: 1,
      request_id: "request-0001",
      moves: [{ source: "n1", target: "p1", delta: 3 }],
    },
    first,
  ).room;

  assert.equal(afterFirst.round, 1);
  assert.deepEqual(afterFirst.matrix, initialMatrix);
  assert.deepEqual(afterFirst.submitted, ["p1"]);
  assert.equal(afterFirst.history.length, 1);
  assert.equal(JSON.stringify(afterFirst).includes(first), false);
  assert.equal(
    Object.keys(afterFirst).some((k) => k.startsWith("_")),
    false,
  );

  const finished = submitMovesState(
    room,
    { round: 1, request_id: "request-0002", moves: [] },
    second,
  ).room;
  assert.equal(finished.round, 2);
  assert.equal(finished.matrix[2][0], 5);
  assert.ok(finished.scores[0] > 0.25);
  assert.equal(finished.history.at(-1).changes[0].delta, 3);
});

test("duplicate retries are idempotent even after round advance", () => {
  const room = createRoomState(
    { name: "test", ai_player_positions: [2] },
    { id: "room-1", now: 1000 },
  );
  const token = joinRoomState(room, { player_id: "p1" }, null).token;

  const first = submitMovesState(
    room,
    { round: 1, request_id: "request-0001", moves: [] },
    token,
  );
  const again = submitMovesState(
    room,
    { round: 1, request_id: "request-0001", moves: [] },
    token,
  );
  assert.equal(first.changed, true);
  assert.equal(again.changed, false);
  assert.deepEqual(first.room, again.room);
  assert.equal(again.room.round, 2);

  assert.throws(
    () =>
      submitMovesState(
        room,
        {
          round: 1,
          request_id: "request-0001",
          moves: [{ source: "n1", target: "p1", delta: 1 }],
        },
        token,
      ),
    (err) => err instanceof HttpError && err.status === 409,
  );
  assert.throws(
    () =>
      submitMovesState(
        room,
        { round: 1, request_id: "another-id", moves: [] },
        token,
      ),
    (err) => err instanceof HttpError && err.status === 409,
  );
});

test("invalid moves do not commit any part of a submission", () => {
  const room = createRoomState({ name: "test" }, { id: "room-1", now: 1000 });
  const initialMatrix = snapshot(room).matrix;
  const token = joinRoomState(room, { player_id: "p1" }, null).token;

  const invalidMoveLists = [
    [{ source: "nope", target: "p1", delta: 1 }],
    [{ source: "p1", target: "p1", delta: -1 }],
    [{ source: "n1", target: "p1", delta: 4 }],
    [{ source: "n1", target: "p1", delta: 0 }],
    [
      { source: "n1", target: "p1", delta: 1 },
      { source: "n1", target: "p1", delta: 1 },
    ],
  ];

  for (const moves of invalidMoveLists) {
    assert.throws(
      () =>
        submitMovesState(
          room,
          { round: 1, request_id: "request-0001", moves },
          token,
        ),
      (err) => err instanceof HttpError && err.status === 400,
    );
    const pub = snapshot(room);
    assert.deepEqual(pub.submitted, []);
    assert.deepEqual(pub.matrix, initialMatrix);
  }
});

test("simultaneous negative moves clip at zero after summing", () => {
  const room = createRoomState({ name: "test" }, { id: "room-1", now: 1000 });
  const t1 = joinRoomState(room, { player_id: "p1" }, null).token;
  const t2 = joinRoomState(room, { player_id: "p2" }, null).token;

  const move = [{ source: "n1", target: "p1", delta: -2 }];
  submitMovesState(
    room,
    { round: 1, request_id: "request-0001", moves: move },
    t1,
  );
  const resolved = submitMovesState(
    room,
    { round: 1, request_id: "request-0002", moves: move },
    t2,
  ).room;

  assert.equal(resolved.round, 2);
  assert.equal(resolved.history.length, 2);
  assert.equal(resolved.matrix[2][0], 0);
  const change = resolved.history.at(-1).changes[0];
  assert.equal(change.delta, -2);
  assert.equal(change.requested_delta, -4);
});

test("game over passes and history matches scores", () => {
  const room = createRoomState(
    { name: "test", ai_player_positions: [2], max_turns_S: 2 },
    { id: "room-1", now: 1000 },
  );
  const token = joinRoomState(room, { player_id: "p1" }, null).token;

  submitMovesState(
    room,
    { round: 1, request_id: "request-0001", moves: [] },
    token,
  );
  const final = submitMovesState(
    room,
    { round: 2, request_id: "request-0002", moves: [] },
    token,
  ).room;

  assert.equal(final.status, "finished");
  assert.equal(final.history.length, 3);
  assert.deepEqual(final.history.at(-1).scores, final.scores);

  assert.throws(
    () =>
      submitMovesState(
        room,
        { round: 3, request_id: "request-0003", moves: [] },
        token,
      ),
    (err) => err instanceof HttpError && err.status === 409,
  );
});

test("owner verification, activity renewal, and expiry rules", () => {
  const room = createRoomState(
    { name: "test", idle_timeout_minutes: 15 },
    { id: "room-1", ownerToken: "owner-secret", now: 1_000_000 },
  );
  const playerToken = joinRoomState(room, { player_id: "p1" }, null, {
    now: 1_000_000,
  }).token;

  assert.throws(
    () => verifyOwner(room, playerToken),
    (err) => err instanceof HttpError && err.status === 403,
  );
  assert.doesNotThrow(() => verifyOwner(room, "owner-secret"));

  assert.equal(isExpired(room, 1_000_000 + 14 * 60_000), false);
  assert.equal(isExpired(room, 1_000_000 + 15 * 60_000), true);

  assert.throws(
    () => touchActivity(room, {}, 1_000_000 + 14 * 60_000),
    (err) => err instanceof HttpError && err.status === 403,
  );

  touchActivity(room, { playerToken }, 1_000_000 + 14 * 60_000);
  assert.equal(isExpired(room, 1_000_000 + 15 * 60_000), false);
  assert.equal(isExpired(room, 1_000_000 + 29 * 60_000), true);

  const immortal = createRoomState(
    { name: "immortal", idle_timeout_minutes: 0 },
    { id: "room-2", now: 1000 },
  );
  assert.equal(expiresAt(immortal), null);
  assert.equal(isExpired(immortal, 999_999_999_999), false);

  const warmup = createRoomState(
    { name: "__warmup__", idle_timeout_minutes: 1 },
    { id: "room-3", now: 1000 },
  );
  assert.equal(expiresAt(warmup), null);
  assert.equal(isExpired(warmup, 999_999_999_999), false);
});
