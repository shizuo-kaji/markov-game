import { localizeNodes } from "../i18n/core.js";
import { useI18n } from "../i18n/useI18n.js";
import { useMemo, useState } from "react";
import FlowLab from "../components/FlowLab.jsx";
import EdgeEditor from "../components/EdgeEditor.jsx";
import Icon from "../components/Icon.jsx";
import { LAB_NODES } from "../utils/presets.js";
import {
  applyMoves,
  initialMatrix,
  buildTransitionMatrix,
  stationaryDistribution,
  percent,
} from "../utils/markov.js";

const challenges = [
  {
    title: "駅からの道を太くすると？",
    description:
      "駅 → あなたの店の重みを増やすと、お店に集まる割合がどう変わるか試します。",
  },
  {
    title: "全員が同じ場所から出発すると？",
    description:
      "初期分布を変えて再生し、同じ定常分布へ落ち着くことと固定点 πP = π を確かめます。",
  },
  {
    title: "PageRankとお店の引力",
    description:
      "お店から出る道を0にした状態にランダムジャンプ α を加えて、人の流れを比べます。",
  },
];

export default function Laboratory() {
  const { t } = useI18n();
  const nodes = useMemo(() => localizeNodes(LAB_NODES, t), [t]);
  const [matrix, setMatrix] = useState(initialMatrix);
  const [moves, setMoves] = useState([]);
  const [selection, setSelection] = useState({
    source: "n1",
    target: "p1",
  });
  const [alpha, setAlpha] = useState(1);
  const [challenge, setChallenge] = useState(0);
  const [prediction, setPrediction] = useState("");
  const [run, setRun] = useState(0);
  const [message, setMessage] = useState("");
  const proposed = useMemo(
    () => applyMoves(matrix, LAB_NODES, moves),
    [matrix, moves],
  );

  const change = (source, target, delta) => {
    if (!source) {
      setMoves([]);
      return;
    }
    setMoves((current) => [
      ...current.filter(
        (move) => move.source !== source || move.target !== target,
      ),
      ...(delta ? [{ source, target, delta }] : []),
    ]);
  };

  const applyExperiment = () => {
    const before = stationaryDistribution(
      buildTransitionMatrix(matrix, alpha),
    )[0];
    const after = stationaryDistribution(
      buildTransitionMatrix(proposed, alpha),
    )[0];
    setMatrix(proposed);
    setMoves([]);
    setRun((r) => r + 1);
    setMessage({ prediction, before: percent(before), after: percent(after) });
  };

  const loadChallenge = (index) => {
    setChallenge(index);
    setMoves([]);
    setPrediction("");
    setMessage("");
    setAlpha(1);
    setRun((r) => r + 1);
    const next = initialMatrix();
    if (index === 2) {
      next[0] = [8, 0, 0, 0];
      setSelection({ source: "p1", target: "p1" });
    } else {
      setSelection({ source: "n1", target: "p1" });
    }
    setMatrix(next);
  };

  return (
    <div className="page">
      <div className="lab-header">
        <div className="lab-title-group">
          <h1>{t("街の実験室")}</h1>
          <span className="pill">{t("オフライン動作")}</span>
        </div>
        <a className="button small" href="#new">
          {t("ゲームで試す")}
          <Icon name="arrow" size={16} />
        </a>
      </div>

      <div className="challenge-tabs" aria-label={t("実験課題")}>
        {challenges.map((item, i) => (
          <button
            className={i === challenge ? "active" : ""}
            key={t(item.title)}
            onClick={() => loadChallenge(i)}
          >
            <span>0{i + 1}</span>
            {t(item.title)}
          </button>
        ))}
      </div>
      <p className="challenge-desc">{t(challenges[challenge].description)}</p>

      <div className="game-layout">
        <FlowLab
          key={`${run}-${alpha}`}
          nodes={nodes}
          matrix={matrix}
          alpha={alpha}
          selection={selection}
          onSelect={setSelection}
          draftMoves={moves}
          autoPlay={run > 0}
          title={t("実験中の街")}
        />
        <aside className="editor-panel">
          <EdgeEditor
            nodes={nodes}
            matrix={matrix}
            selection={selection}
            onSelect={setSelection}
            moves={moves}
            onChange={change}
            alpha={alpha}
          />
          <label className="field prediction-question">
            {t("あなたの店の割合は？")}
            <select
              value={prediction}
              onChange={(event) => setPrediction(event.target.value)}
            >
              <option value="">{t("予想（任意）")}</option>
              <option value="増える">{t("増える")}</option>
              <option value="減る">{t("減る")}</option>
              <option value="ほぼ変わらない">{t("ほぼ変わらない")}</option>
            </select>
          </label>
          <button
            className="button primary full"
            disabled={!moves.length}
            onClick={applyExperiment}
          >
            {t("変更して観察")}
            <Icon name="play" size={16} />
          </button>
          {message && (
            <p className="inline-feedback" role="status">
              {typeof message === "string" ? (
                t(message)
              ) : (
                <>
                  {message.prediction &&
                    t("予想は「{0}」。", [t(message.prediction)])}
                  {t("あなたの店の定常分布：{0} → {1}", [
                    message.before,
                    message.after,
                  ])}
                </>
              )}
            </p>
          )}
          <div className="pagerank-control">
            <div className="section-heading">
              <h3>{t("PageRankモード")}</h3>
              <span className="pill">α = {alpha.toFixed(2)}</span>
            </div>
            <label className="field" htmlFor="alpha">
              {t("道をたどる確率")} {Math.round(alpha * 100)}%
              <input
                id="alpha"
                type="range"
                min="0"
                max="100"
                step="5"
                value={alpha * 100}
                onChange={(e) => {
                  setAlpha(Number(e.target.value) / 100);
                  setMessage(
                    "ジャンプの確率を変更しました。分布を均等から再スタートします。",
                  );
                }}
              />
            </label>
            <div className="segmented">
              <button
                className={alpha === 1 ? "active" : ""}
                onClick={() => setAlpha(1)}
              >
                {t("通常のゲーム")}
              </button>
              <button
                className={alpha === 0.85 ? "active" : ""}
                onClick={() => setAlpha(0.85)}
              >
                PageRank 85%
              </button>
            </div>
            <div className="formula small-formula">Pα = αP + (1 − α)U</div>
            <small>
              {t(
                "U：どの点へも同じ確率で移動。ゲームの ε による平滑化とは別の仕組みです。",
              )}
            </small>
          </div>
          <button
            className="button full"
            onClick={() => loadChallenge(challenge)}
          >
            <Icon name="reset" size={16} />
            {t("最初からやり直す")}
          </button>
        </aside>
      </div>
    </div>
  );
}
