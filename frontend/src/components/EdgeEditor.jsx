import { useI18n } from "../i18n/useI18n.js";
import { useMemo } from "react";
import {
  applyMoves,
  buildTransitionMatrix,
  stationaryDistribution,
  percent,
  signed,
  COLORS,
} from "../utils/markov.js";
import Icon from "./Icon.jsx";

export default function EdgeEditor({
  nodes,
  matrix,
  selection,
  onSelect,
  moves = [],
  onChange,
  budget,
  alpha = 1,
  disabled = false,
}) {
  const { t } = useI18n();
  const source = Math.max(
    0,
    nodes.findIndex((node) => node.id === selection?.source),
  );
  const target = Math.max(
    0,
    nodes.findIndex((node) => node.id === selection?.target),
  );
  const selectedMove = moves.find(
    (move) =>
      move.source === nodes[source].id && move.target === nodes[target].id,
  );
  const delta = selectedMove?.delta || 0;
  const projected = useMemo(
    () => applyMoves(matrix, nodes, moves),
    [matrix, nodes, moves],
  );
  const transition = useMemo(
    () => buildTransitionMatrix(matrix, alpha),
    [matrix, alpha],
  );
  const nextTransition = useMemo(
    () => buildTransitionMatrix(projected, alpha),
    [projected, alpha],
  );
  const baseline = useMemo(
    () => stationaryDistribution(transition),
    [transition],
  );
  const predicted = useMemo(
    () => stationaryDistribution(nextTransition),
    [nextTransition],
  );
  const spent = moves.reduce((sum, move) => sum + Math.abs(move.delta), 0);
  const canChange = (next) =>
    !disabled &&
    matrix[source][target] + next >= 0 &&
    (!Number.isFinite(budget) ||
      spent - Math.abs(delta) + Math.abs(next) <= budget);

  return (
    <>
      <div className="edge-selects">
        <label className="field">
          {t("出発点")}
          <select
            value={nodes[source].id}
            disabled={disabled}
            onChange={(e) =>
              onSelect({
                source: e.target.value,
                target: nodes[target].id,
              })
            }
          >
            {nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="icon-button edge-swap-btn"
          title={t("出発点と行き先を入れ替える")}
          aria-label={t("出発点と行き先を入れ替える")}
          disabled={disabled || source === target}
          onClick={() =>
            onSelect({
              source: nodes[target].id,
              target: nodes[source].id,
            })
          }
        >
          <Icon name="swap" size={16} />
        </button>
        <label className="field">
          {t("行き先")}
          <select
            value={nodes[target].id}
            disabled={disabled}
            onChange={(e) =>
              onSelect({
                source: nodes[source].id,
                target: e.target.value,
              })
            }
          >
            {nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="weight-control">
        <div className="weight-control-head">
          <span className="muted">{t("この辺の重み")}</span>
          {delta !== 0 && (
            <span
              className={`weight-delta-pill ${delta > 0 ? "positive" : "negative"}`}
            >
              {signed(delta)}
            </span>
          )}
        </div>
        <div className="weight-stepper">
          <button
            className="button"
            aria-label={t("辺の重みを1減らす")}
            disabled={!canChange(delta - 1)}
            onClick={() =>
              onChange(nodes[source].id, nodes[target].id, delta - 1)
            }
          >
            −
          </button>
          <strong>
            {matrix[source][target]}
            <span>→</span>
            {projected[source][target]}
          </strong>
          <button
            className="button"
            aria-label={t("辺の重みを1増やす")}
            disabled={!canChange(delta + 1)}
            onClick={() =>
              onChange(nodes[source].id, nodes[target].id, delta + 1)
            }
          >
            +
          </button>
        </div>
        <span className="pill">
          {t("移動確率")} {percent(transition[source][target])} →{" "}
          {percent(nextTransition[source][target])}
        </span>
      </div>

      {!!moves.length && (
        <div className="draft-list">
          <div className="section-heading">
            <h3>{t("予定している変更")}</h3>
            <button
              className="text-link"
              disabled={disabled}
              onClick={() => onChange(null, null, 0)}
            >
              {t("全取消")}
            </button>
          </div>
          <div className="draft-chips">
            {moves.map((move) => {
              const fromName = nodes.find((n) => n.id === move.source)?.name;
              const toName = nodes.find((n) => n.id === move.target)?.name;
              return (
                <div
                  className="draft-chip"
                  key={`${move.source}-${move.target}`}
                >
                  <button
                    type="button"
                    className="draft-chip-select"
                    disabled={disabled}
                    onClick={() =>
                      onSelect({ source: move.source, target: move.target })
                    }
                  >
                    <span>
                      {fromName} → {toName}
                    </span>
                    <b className={move.delta > 0 ? "positive" : "negative"}>
                      {signed(move.delta)}
                    </b>
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={disabled}
                    aria-label={t("{0}から{1}への変更を取り消す", [
                      fromName,
                      toName,
                    ])}
                    onClick={() => onChange(move.source, move.target, 0)}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <details className="probability-details">
        <summary>{t("出発点からの確率一覧")}</summary>
        <p className="fine-print">
          {t("出発点からの重みに ε = 0.01 を加えて正規化した確率です。")}
        </p>
        <div className="probability-list">
          {nodes.map((node, i) => (
            <button
              key={node.id}
              onClick={() =>
                onSelect({
                  source: nodes[source].id,
                  target: node.id,
                })
              }
              disabled={disabled}
              className={i === target ? "selected-probability" : ""}
            >
              <span>
                <i style={{ background: COLORS[i] }} />
                {node.name}
              </span>
              <span>
                {percent(transition[source][i])} →{" "}
                <b>{percent(nextTransition[source][i])}</b>
              </span>
            </button>
          ))}
        </div>
      </details>

      <details className="prediction-details">
        <summary>{t("仮の得点（自分の変更のみ）")}</summary>
        <p className="fine-print">
          {t("相手の手は含まない仮の計算結果です。")}
        </p>
        {nodes
          .filter((n) => n.kind === "player")
          .map((node) => {
            const i = nodes.indexOf(node);
            return (
              <div className="prediction-row" key={node.id}>
                <span>{node.name}</span>
                <b>{percent(predicted[i])}</b>
                <small
                  className={
                    predicted[i] >= baseline[i] ? "positive" : "negative"
                  }
                >
                  {signed(
                    Number(((predicted[i] - baseline[i]) * 100).toFixed(1)),
                  )}{" "}
                  %pt
                </small>
              </div>
            );
          })}
      </details>
    </>
  );
}
