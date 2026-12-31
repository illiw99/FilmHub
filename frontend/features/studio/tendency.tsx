"use client";

import { useLocale } from "../../lib/locale";
import type { Film } from "../../lib/types";
import { useWorkspace } from "./workspaces";
import { useExportCheck } from "./access";
import { downloadCsv } from "./csv";
import { choices, tendency, classify } from "./scouting";
type Props = {
  selection?: string;
  choose: (id?: string) => void;
  api: string;
  game: string;
  films: Film[];
  replay: (ids: string[], label: string) => void;
};
export default function Tendency({ api, game, films, replay, selection, choose }: Props) {
  const { t, locale } = useLocale();
  const { tools } = useWorkspace();
  const authorize = useExportCheck(api);

  const options = choices(selection === undefined ? [] : films);
  const key = selection && options.has(selection) ? selection : (options.keys().next().value ?? "");
  const situation = options.get(key);
  const sample = situation ? tendency(films, situation) : null;
  const number = (value: number, signed = false) =>
    value.toLocaleString(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      signDisplay: signed ? "exceptZero" : "auto",
    });
  function rate(matching: Film[], plays: Film[]) {
    return (
      matching.length +
      " / " +
      plays.length +
      " · " +
      (plays.length ? number((matching.length * 100) / plays.length) + "%" : t("Unavailable"))
    );
  }
  function bar(passes: Film[], plays: Film[]) {
    if (!plays.length) return null;
    return (
      <span className="passRateBar" aria-hidden="true">
        <span style={{ width: (passes.length * 100) / plays.length + "%" }} />
      </span>
    );
  }
  function clips(plays: Film[], label: string) {
    return (
      <button
        type="button"
        className="secondary"
        disabled={!plays.length}
        onClick={() =>
          replay(
            plays.map((p) => p.id),
            label,
          )
        }
      >
        {label} · {plays.length}
      </button>
    );
  }
  function save() {
    if (!sample || !situation) return;
    const eligible = new Set(sample.all.map((p) => p.id));
    const subset = new Set(sample.formation.map((p) => p.id));
    const unknown = new Set(sample.unknown.map((p) => p.id));
    downloadCsv("predictability.csv", [
      [
        "id",
        "title",
        "formation",
        "down",
        "distance",
        "result",
        "observed",
        "in_baseline",
        "in_formation",
        "exclusion",
        "selected_formation",
        "selected_down",
        "selected_distance",
      ],
      ...films.map((f) => [
        f.id,
        f.title,
        f.formation,
        f.down ?? "",
        f.distance ?? "",
        f.result,
        classify(f),
        String(eligible.has(f.id)),
        String(subset.has(f.id)),
        unknown.has(f.id) ? "unknown_result" : eligible.has(f.id) ? "" : "other_situation_or_unit",
        situation.formation,
        situation.down,
        situation.distance,
      ]),
    ]);
  }
  return (
    <details
      className="customMetrics predictability"
      open={selection !== undefined}
      onToggle={(e) => {
        if (e.currentTarget.open && selection === undefined) choose(key);
        else if (!e.currentTarget.open && selection !== undefined) choose(undefined);
      }}
    >
      <summary>{t("How predictable are we?")}</summary>
      <p>
        {t(
          "Compare passes among logged passes and runs at the same down and distance. The baseline includes the selected formation. PAT and defensive plays are excluded.",
        )}
      </p>
      {sample && situation ? (
        <>
          <div className="metricLine">
            <label>
              {t("Formation and situation")}
              <select value={key} onChange={(event) => choose(event.target.value)}>
                {Array.from(options, ([id, group]) => (
                  <option key={id} value={id}>
                    {group.formation} · {t("Down")} {group.down} · {t("Distance")} {group.distance}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="metricResult">
            <p role="status">
              <strong>
                {t("Difference")} ·{" "}
                {sample.difference == null
                  ? t("Unavailable")
                  : number(sample.difference, true) + " " + t("percentage points")}
              </strong>
            </p>
            <div className="metricBreakdown">
              <strong>
                {situation.formation} · {rate(sample.formationPasses, sample.formation)}
              </strong>
              {bar(sample.formationPasses, sample.formation)}
              <div className="reportScopeLine">
                {clips(sample.formation, t("Formation sample"))}
                {clips(sample.formationPasses, t("Passes"))}
              </div>
            </div>
            <div className="metricBreakdown">
              <strong>
                {t("Baseline")} · {rate(sample.passes, sample.all)}
              </strong>
              {bar(sample.passes, sample.all)}
              <div className="reportScopeLine">
                {clips(sample.all, t("Baseline sample"))}
                {clips(sample.passes, t("Baseline passes"))}
              </div>
            </div>
          </div>
          {sample.formation.length < 10 && (
            <p role="status">
              {t("Small sample. Fewer than 10 classified plays in the selected formation.")}
            </p>
          )}
          <div className="reportScopeLine">
            {clips(sample.unknown, t("Unknown result"))}
            {clips(sample.other, t("Other unit or situation"))}
            {tools.includes("export") && (
              <button
                type="button"
                className="secondary"
                disabled={authorize.busy}
                onClick={() => void authorize.run(films, save, [game])}
              >
                {t("Pass rate CSV")}
              </button>
            )}
          </div>
          {authorize.error && <p role="alert">{authorize.error}</p>}
        </>
      ) : (
        <p>{t("Log offense, down, distance and formation on the same play to compare.")}</p>
      )}
    </details>
  );
}
