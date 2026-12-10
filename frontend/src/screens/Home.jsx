import { useI18n } from "../i18n/useI18n.js";
import { useState } from "react";
import Icon from "../components/Icon.jsx";
import DeleteRoom from "../components/DeleteRoom.jsx";
import { PRESETS } from "../utils/presets.js";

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
  const status = {
    connecting: "Waking up server...",
    online: "Server online",
    offline: "Server offline",
  };
  const filteredRooms = rooms.filter((room) =>
    room.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div className="page home-page">
      <section className="home-bar panel">
        <div className="home-bar-main">
          <div className="home-bar-title">
            <h1>{t("マルコフ連鎖ゲーム")}</h1>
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
          <p className="home-bar-summary">
            {t("辺の重みを変えて、定常分布の得点を競います。")}
          </p>
        </div>
        <div className="home-bar-actions">
          <button
            className="button primary"
            disabled={busy || serverStatus !== "online"}
            onClick={onQuickStart}
          >
            {busy ? t("作成中…") : t("1人で始める")}
            <Icon name="arrow" size={18} />
          </button>
          <a className="button" href="#new">
            <Icon name="plus" size={17} />
            {t("カスタム作成")}
          </a>
        </div>
      </section>

      <div className="home-grid">
        <section className="rooms-section panel">
          <div className="section-heading">
            <h2>{t("ルーム一覧")}</h2>
            <button
              className="button small"
              onClick={refresh}
              disabled={serverStatus === "connecting"}
            >
              <Icon name="reset" size={15} />
              {t("更新")}
            </button>
          </div>
          <div className="room-search">
            <input
              aria-label={t("ルーム名で検索")}
              placeholder={t("ルーム名で探す…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <a className="button small" href="#new">
              <Icon name="plus" size={15} />
              {t("新規作成")}
            </a>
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
                      : t("公開中のルームはありません。")}
                </p>
              </div>
            )}
          </div>
        </section>

        <aside className="quick-section panel">
          <div className="section-heading">
            <h2>{t("プリセットから作成")}</h2>
          </div>
          <div className="preset-list">
            {PRESETS.map((preset, i) => (
              <button
                className="preset-row"
                key={preset.id}
                onClick={() => onPreset(preset.id)}
              >
                <span className={`feature-icon feature-${i}`}>
                  <Icon name={["play", "people", "book"][i]} size={18} />
                </span>
                <span className="preset-row-body">
                  <strong>
                    {t(preset.title)}
                    <span className="pill">{t(preset.tag)}</span>
                  </strong>
                  <span>{t(preset.description)}</span>
                  <small className="mono">
                    {t("{0}人 · 中立{1} · {2}pt · {3}R", [
                      preset.n,
                      preset.m,
                      preset.k,
                      preset.s,
                    ])}
                  </small>
                </span>
                <Icon name="arrow" size={16} />
              </button>
            ))}
          </div>
          <div className="quick-links">
            <a className="button full" href="#lab">
              <Icon name="lab" size={17} />
              {t("実験室（オフライン可）")}
            </a>
            <a className="button full" href="#guide">
              <Icon name="book" size={17} />
              {t("ルール・数理モデル")}
            </a>
          </div>
        </aside>
      </div>
    </div>
  );
}
