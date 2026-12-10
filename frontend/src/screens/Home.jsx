import { localizeNodes } from "../i18n/core.js";
import { useI18n } from "../i18n/useI18n.js";
import { useEffect, useMemo, useState } from "react";
import NetworkBoard from "../components/NetworkBoard.jsx";
import Icon from "../components/Icon.jsx";
import DeleteRoom from "../components/DeleteRoom.jsx";
import { LAB_NODES, PRESETS } from "../utils/presets.js";
import {
  buildTransitionMatrix,
  initialMatrix,
  percent,
  sampleDestination,
  signed,
  stationaryDistribution,
} from "../utils/markov.js";

export default function Home({
  rooms,
  serverStatus,
  refresh,
  onPreset,
  onQuickStart,
  busy,
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [boosted, setBoosted] = useState(true);
  const nodes = useMemo(() => localizeNodes(LAB_NODES, t), [t]);

  const baseMatrix = useMemo(() => initialMatrix(), []);
  const baseDistribution = useMemo(
    () => stationaryDistribution(buildTransitionMatrix(baseMatrix)),
    [baseMatrix],
  );
  const matrix = useMemo(() => {
    const next = initialMatrix();
    if (boosted) next[2][0] += 3;
    return next;
  }, [boosted]);
  const transition = useMemo(() => buildTransitionMatrix(matrix), [matrix]);
  const distribution = useMemo(
    () => stationaryDistribution(transition),
    [transition],
  );

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [sim, setSim] = useState(() => ({
    step: 0,
    walkers: Array.from({ length: 28 }, (_, i) => i % 4),
    particles: [],
  }));

  useEffect(() => {
    if (reduced) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setSim((prev) => {
        const walkers = prev.walkers.map((from) =>
          sampleDestination(transition[from]),
        );
        return {
          step: prev.step + 1,
          walkers,
          particles: prev.walkers.map((from, i) => ({
            from,
            to: walkers[i],
          })),
        };
      });
    }, 1100);
    return () => clearInterval(timer);
  }, [transition, reduced]);

  const status = {
    connecting: "Waking up server...",
    online: "Server online",
    offline: "Server offline",
  };
  const filteredRooms = rooms.filter((room) =>
    room.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const deltaPt = (distribution[0] - baseDistribution[0]) * 100;

  return (
    <div className="page home-page">
      <section className="home-showcase panel">
        <div className="home-intro">
          <div className="home-intro-head">
            <h1>{t("お店に人を集めよう")}</h1>
            <div className="server-state pill" role="status">
              <span className={`status-dot ${serverStatus}`} />
              <span>{status[serverStatus]}</span>
              {serverStatus === "offline" && (
                <button onClick={refresh} className="text-link">
                  {t("再接続")}
                </button>
              )}
            </div>
          </div>
          <p className="home-subtitle">
            {t(
              "道の重みを変えて、自分のお店に集まる人の割合を競うマルコフ連鎖ゲーム。",
            )}
          </p>
          <div className="home-actions">
            <button
              className="button primary"
              disabled={busy || serverStatus !== "online"}
              onClick={onQuickStart}
            >
              {busy ? t("作成中…") : t("1人で遊んでみる")}
              <Icon name="arrow" size={17} />
            </button>
            <a className="button" href="#new">
              <Icon name="plus" size={16} />
              {t("カスタム作成")}
            </a>
            <a className="button" href="#lab">
              <Icon name="lab" size={16} />
              {t("実験室")}
            </a>
          </div>
          <div className="home-presets">
            {PRESETS.map((preset, i) => (
              <button
                className="home-preset-btn"
                key={preset.id}
                onClick={() => onPreset(preset.id)}
              >
                <span className={`feature-icon feature-${i}`}>
                  <Icon name={["play", "people", "book"][i]} size={16} />
                </span>
                <span>
                  <strong>
                    {t(preset.title)}
                    <small className="pill">{t(preset.tag)}</small>
                  </strong>
                  <small className="mono">
                    {t("{0}人 · {1}pt · {2}R", [preset.n, preset.k, preset.s])}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="home-visual">
          <div className="home-visual-bar">
            <span className="home-visual-score">
              <span className="player-dot" style={{ "--player-color": "#ea7952" }} />
              {t("あなたのお店")}{" "}
              <strong className="mono">{percent(distribution[0])}</strong>
              {boosted && (
                <b className="positive mono">
                  {signed(Number(deltaPt.toFixed(1)))} %pt
                </b>
              )}
            </span>
            <button
              type="button"
              className={`button small ${boosted ? "" : "primary"}`}
              onClick={() => setBoosted((prev) => !prev)}
            >
              {boosted ? t("元に戻す") : t("駅 → お店 +3 を試す")}
            </button>
          </div>
          <NetworkBoard
            compact
            nodes={nodes}
            matrix={matrix}
            transition={transition}
            distribution={distribution}
            myNodeId="p1"
            selection={{ source: "n1", target: "p1" }}
            changes={boosted ? [{ source: "n1", target: "p1", delta: 3 }] : []}
            particles={sim.particles}
            motionKey={sim.step}
            duration={900}
          />
        </div>
      </section>

      <section className="rooms-section panel">
        <div className="rooms-toolbar">
          <h2>{t("ルームに参加する")}</h2>
          <div className="room-search">
            <input
              aria-label={t("ルーム名で検索")}
              placeholder={t("ルーム名で探す…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              className="button small"
              onClick={refresh}
              disabled={serverStatus === "connecting"}
            >
              <Icon name="reset" size={15} />
              {t("更新")}
            </button>
            <a className="button small" href="#new">
              <Icon name="plus" size={15} />
              {t("新規作成")}
            </a>
          </div>
        </div>
        <div className="room-list">
          {filteredRooms.map((room) => (
            <div className="room-list-item" key={room.id}>
              <a className="room-row" href={`#room/${room.id}`}>
                <span className="room-symbol">
                  <Icon name="people" size={18} />
                </span>
                <div>
                  <strong>{room.name}</strong>
                  <span>
                    {t("{0}人 · 中立{1} · {2}pt / ラウンド", [
                      room.settings.num_players_N,
                      room.settings.num_non_player_nodes_M,
                      room.settings.points_per_round_K,
                    ])}
                  </span>
                </div>
                <span className="pill">
                  {room.status === "finished"
                    ? t("結果を見る")
                    : t("ラウンド {0} / {1}", [
                        room.round,
                        room.settings.max_turns_S,
                      ])}
                </span>
                <Icon name="arrow" size={16} />
              </a>
              <DeleteRoom room={room} onDeleted={refresh} />
            </div>
          ))}
          {!filteredRooms.length && (
            <div className="empty-state">
              <Icon name="people" size={22} />
              <p>
                {search
                  ? t("一致するルームがありません。")
                  : serverStatus === "connecting"
                    ? t("サーバーに接続しています…")
                    : t("まだルームがありません。新しい街を作ってみましょう。")}
              </p>
            </div>
          )}
        </div>
        <div className="home-guide-link">
          <a className="text-link" href="#guide">
            {t("遊び方・数学の解説")}
            <Icon name="arrow" size={15} />
          </a>
        </div>
      </section>
    </div>
  );
}
