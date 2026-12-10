export const PRESETS = [
  {
    id: "solo",
    title: "1人で遊ぶ",
    tag: "vs AI",
    description: "あなたのお店 vs AI",
    n: 2,
    m: 2,
    k: 3,
    s: 5,
    ai: [2],
  },
  {
    id: "duo",
    title: "2人で対戦",
    tag: "通信対戦",
    description: "別々の端末で集客勝負",
    n: 2,
    m: 2,
    k: 3,
    s: 5,
    ai: [],
  },
  {
    id: "class",
    title: "3人で対戦",
    tag: "授業向け",
    description: "3店舗＋中立2施設で対戦",
    n: 3,
    m: 2,
    k: 3,
    s: 5,
    ai: [],
  },
];
export function presetPayload(preset, name = preset.title) {
  return {
    name,
    num_players_N: preset.n,
    num_non_player_nodes_M: preset.m,
    points_per_round_K: preset.k,
    max_turns_S: preset.s,
    ai_player_positions: preset.ai,
    idle_timeout_minutes: 60,
  };
}
export const LAB_NODES = [
  {
    id: "p1",
    name: "あなたの店",
    name_key: "あなたの店",
    kind: "player",
    is_ai: false,
  },
  {
    id: "p2",
    name: "となりの店",
    name_key: "となりの店",
    kind: "player",
    is_ai: true,
  },
  { id: "n1", name: "駅", name_key: "駅", kind: "neutral" },
  { id: "n2", name: "公園", name_key: "公園", kind: "neutral" },
];
