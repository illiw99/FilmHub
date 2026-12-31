"use client";
import { useEffect, useRef, useState } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Film } from "../../lib/types";
import { useClipNames } from "../library/session-labels";
import { useFields, TeamFieldControl } from "./fields";
import { dataFields, type Target } from "./breakdown-fields";
import { useRoster } from "./roster";
import { useExportCheck } from "./access";
import { useWorkspace } from "./workspaces";
import { downloadCsv } from "./csv";
import { AddToPlaylist } from "./teaching";
import {
  operators,
  toDraft,
  draftRule,
  needsValue,
  numeric,
  compiled,
  prepareSample,
  evaluate,
  saveMetric,
  removeMetric,
  type Operator,
  type RuleDraft,
  type Metric,
  type Result,
  type Draft,
} from "./metrics";

export type MetricMemory = { calculation?: Metric; remember: (metric?: Metric) => void };
type Props = MetricMemory & {
  api: string;
  films: Film[];
  whole: Film[];
  game: string;
  replay: (ids: string[], label: string) => void;
};
function Conditions({
  rules,
  fields,
  label,
  change,
}: {
  rules: RuleDraft[];
  fields: Target[];
  label: TranslationKey;
  change: (rows: RuleDraft[]) => void;
}) {
  const { t } = useLocale();
  return (
    <fieldset className="metricRules">
      <legend>{t(label)}</legend>
      {!rules.length && label === "Qualifying plays" && <p>{t("All plays in scope qualify.")}</p>}
      {rules.map((rule, i) => {
        const target = fields.find((item) => item.id === rule.field);
        const set = (patch: Partial<RuleDraft>) =>
          change(rules.map((row) => (row === rule ? { ...row, ...patch } : row)));
        const value = (raw: string) => set({ raw });
        const valueLabel = t("Condition value") + " " + (i + 1);
        return (
          <div key={rule.key} className="metricLine">
            <label>
              {t("Field")} {i + 1}
              <select
                value={rule.field}
                onChange={(event) => set({ field: event.target.value, op: "eq", raw: "" })}
              >
                <option value="">{t("Select")}</option>
                {rule.field && !target && (
                  <option value={rule.field} disabled>
                    {t("Unavailable field")}
                  </option>
                )}
                {fields.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Operation")} {i + 1}
              <select value={rule.op} onChange={(e) => set({ op: e.target.value as Operator })}>
                {Object.entries(operators)
                  .filter(([id]) => numeric(target) || !["gt", "lt"].includes(id))
                  .map(([id, title]) => (
                    <option key={id} value={id}>
                      {t(title)}
                    </option>
                  ))}
              </select>
            </label>
            {needsValue(rule.op) &&
              (target?.field?.kind === "checkbox" ? (
                <label>
                  {valueLabel}
                  <select value={rule.raw} onChange={(e) => value(e.target.value)}>
                    <option value="">{t("Select")}</option>
                    <option value="true">{t("Yes")}</option>
                    <option value="false">{t("No")}</option>
                  </select>
                </label>
              ) : target?.id === "unit" || target?.id === "side" ? (
                <label>
                  {valueLabel}
                  <select value={rule.raw} onChange={(e) => value(e.target.value)}>
                    <option value="">{t("Select")}</option>
                    {target.id === "unit" ? (
                      <>
                        <option value="O">{t("Offense")}</option>
                        <option value="D">{t("Defense")}</option>
                      </>
                    ) : (
                      <>
                        <option value="Left">{t("Left")}</option>
                        <option value="Right">{t("Right")}</option>
                      </>
                    )}
                  </select>
                </label>
              ) : target?.field ? (
                <label>
                  {valueLabel}
                  <TeamFieldControl
                    field={target.field}
                    label={valueLabel}
                    value={rule.raw}
                    onChange={value}
                  />
                </label>
              ) : (
                <label>
                  {valueLabel}
                  <input
                    type="text"
                    value={rule.raw}
                    inputMode={numeric(target) ? "numeric" : undefined}
                    maxLength={
                      target?.id === "comment" || target?.id === "defense_note" ? 4000 : 120
                    }
                    onChange={(e) => value(e.target.value)}
                  />
                </label>
              ))}
            <button
              type="button"
              className="secondary"
              aria-label={t("Remove condition") + " " + (i + 1)}
              onClick={() => change(rules.filter((row) => row !== rule))}
            >
              {t("Remove")}
            </button>
          </div>
        );
      })}
      <button
        className="secondary"
        type="button"
        disabled={rules.length >= 6}
        onClick={() => change([...rules, draftRule()])}
      >
        {t("Add condition")}
      </button>
    </fieldset>
  );
}

export default function MetricsPanel(props: Props) {
  const { t } = useLocale();
  const [open, show] = useState(!!props.calculation);
  const { owner } = useRoster();
  return (
    <details
      className="customMetrics"
      open={open}
      onToggle={(event) => {
        show(event.currentTarget.open);
        if (!event.currentTarget.open) props.remember();
      }}
    >
      <summary>{t("Custom statistics")}</summary>
      {open && owner && <Editor {...props} key={owner + props.game} />}
    </details>
  );
}
const sampleChanged = "The sample changed. Refresh clips and calculate again.";
const reloadFailed = "Could not refresh the library. Please try again.";
function calculationProblem(error: unknown): TranslationKey {
  if (error instanceof ApiResponseError) {
    if (error.status === 404 || (error.status === 409 && error.message === sampleChanged))
      return sampleChanged;
    if (error.status === 413) return "Narrow the sample or use fewer fields.";
  }
  return "Could not confirm the statistic. Check the fields and try again.";
}
function Editor({ api, game, films, whole, replay, calculation, remember }: Props) {
  const { t } = useLocale();
  const { coach, reload } = useRoster();
  const { profileFor } = useFields();
  const fields = dataFields(profileFor(game), t);
  const [items, set] = useState<Metric[]>([]);
  const [draft, edit] = useState<Draft>(() => toDraft(calculation));
  const [busy, mark] = useState(true);
  const [confirm, ask] = useState(false);
  const [problem, warn] = useState<TranslationKey>();
  const [done, report] = useState<TranslationKey>();
  const [generation, refresh] = useState(0);
  const [outcome, show] = useState<{ sample: string; values: Result }>();
  const request = useRef<AbortController | null>(null);
  const refreshClips = problem === sampleChanged || problem === reloadFailed;
  const qualify = compiled(draft.qualify, fields),
    count = compiled(draft.count, fields);
  const metric =
    qualify && count?.length
      ? { id: draft.id, name: draft.name.trim(), revision: draft.revision, qualify, count }
      : undefined;
  const sample = metric && prepareSample(films, metric, fields);
  const result = outcome && outcome.sample === sample?.body ? outcome.values : undefined;
  const saved = items.find((item) => item.id === draft.id);
  function change(patch: Partial<Draft>) {
    if (calculation) remember();
    edit((old) => ({ ...old, ...patch }));
    show(undefined);
    warn(undefined);
    report(undefined);
    ask(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    mark(true);
    apiJson<Metric[]>(api + "/api/metrics", { signal })
      .then((rows) => {
        if (signal.aborted) return;
        if (!Array.isArray(rows)) throw new Error();
        set(rows);
        warn(undefined);
        if (calculation) {
          edit(toDraft(calculation));
          // Recheck the authorized sample on return, even after browser history navigation.
          if (
            calculation.revision &&
            rows.find((row) => row.id === calculation.id)?.revision !== calculation.revision
          ) {
            warn("Statistic changed. Refresh to reload the latest version.");
            remember();
            return;
          }
          if (!sample) return;
          return evaluate(api, game, sample, signal)
            .then((values) => {
              if (!signal.aborted) show({ sample: sample.body, values });
            })
            .catch((error) => {
              if (!signal.aborted) {
                show(undefined);
                warn(calculationProblem(error));
              }
            });
        }
        if (rows.length) edit(toDraft(rows.find((row) => row.id === draft.id) ?? rows[0]));
        else edit(toDraft());
        show(undefined);
      })
      .catch(() => {
        if (!signal.aborted) warn("Could not load statistics.");
      })
      .finally(() => {
        if (!signal.aborted) mark(false);
      });
    return () => controller.abort();
  }, [api, generation]);
  async function reloadSample() {
    const signal = request.current?.signal;
    if (!signal || signal.aborted || busy) return;
    mark(true);
    try {
      await reload();
      if (signal.aborted) return;
      warn(undefined);
      report("The sample changed. Calculate again.");
    } catch {
      if (!signal.aborted) warn(reloadFailed);
    } finally {
      if (!signal.aborted) mark(false);
    }
  }
  async function run(action: "calculate" | "save" | "delete") {
    const signal = request.current?.signal;
    if (!signal || signal.aborted || busy || (!metric && action !== "delete")) return;
    mark(true);
    warn(undefined);
    report(undefined);
    ask(false);
    try {
      if (action === "delete") {
        await removeMetric(api, draft, signal);
        if (signal.aborted) return;
        remember();
        set((old) => old.filter((row) => row.id !== draft.id));
        edit(toDraft());
        show(undefined);
        report("Statistic removed.");
      } else if (metric && action === "save") {
        const row = await saveMetric(api, metric, signal);
        if (signal.aborted) return;
        set((old) => [...old.filter((r) => r.id !== row.id), row]);
        if (result) remember(row);
        edit(toDraft(row));
        report("Changes saved.");
      } else if (metric && sample) {
        const values = await evaluate(api, game, sample, signal);
        if (!signal.aborted) {
          remember(metric);
          show({ sample: sample.body, values });
        }
      }
    } catch (e) {
      if (!signal.aborted) {
        show(undefined);
        warn(
          action === "calculate"
            ? calculationProblem(e)
            : e instanceof ApiResponseError && e.status === 409
              ? e.message === "Choose a different metric name."
                ? "Choose a different statistic name."
                : "Statistic changed. Refresh to reload the latest version."
              : "Could not confirm the statistic. Check the fields and try again.",
        );
      }
    } finally {
      if (!signal.aborted) mark(false);
    }
  }
  return (
    <fieldset disabled={busy}>
      <p>
        {t(
          "Every condition in a group must match. Text is exact. Missing comparisons are excluded and listed separately.",
        )}
      </p>
      <div className="metricLine">
        <label>
          {t("Saved statistic")}
          <select
            value={saved?.id ?? ""}
            onChange={(event) =>
              change(toDraft(items.find((item) => item.id === event.target.value)))
            }
          >
            <option value="">{t("New statistic")}</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {coach && (
          <label>
            {t("Statistic name")}
            <input
              type="text"
              maxLength={120}
              value={draft.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          </label>
        )}
      </div>
      <Conditions
        rules={draft.qualify}
        fields={fields}
        label="Qualifying plays"
        change={(qualify) => change({ qualify })}
      />
      <Conditions
        rules={draft.count}
        fields={fields}
        label="Counted plays"
        change={(count) => change({ count })}
      />
      {films.length > 5000 ? (
        <p role="status">{t("Narrow the selection to 5,000 clips or fewer to calculate.")}</p>
      ) : sample === null ? (
        <p role="status">{t("Narrow the sample or use fewer fields.")}</p>
      ) : null}
      <div className="reportScopeLine">
        <button
          className="primary"
          type="button"
          disabled={!sample}
          onClick={() => void run("calculate")}
        >
          {t("Calculate")}
        </button>
        {coach && (
          <>
            <button
              className="secondary"
              type="button"
              disabled={!metric?.name}
              onClick={() => void run("save")}
            >
              {t("Save statistic")}
            </button>
            {saved && (
              <button
                className="secondary"
                type="button"
                onClick={() => (confirm ? void run("delete") : ask(true))}
              >
                {t(confirm ? "Confirm deletion" : "Delete statistic")}
              </button>
            )}
            {confirm && (
              <button className="secondary" type="button" onClick={() => ask(false)}>
                {t("Cancel")}
              </button>
            )}
          </>
        )}
      </div>
      {busy && <p role="status">{t("Loading…")}</p>}
      {problem && (
        <p role="alert">
          {t(problem)}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              if (refreshClips) return void reloadSample();
              mark(true);
              refresh((g) => g + 1);
            }}
          >
            {t(refreshClips ? "Refresh clips" : "Refresh")}
          </button>
        </p>
      )}
      {done && <p role="status">{t(done)}</p>}
      {outcome && !result && <p role="status">{t("The sample changed. Calculate again.")}</p>}
      {result && (
        <MetricResult
          api={api}
          films={films}
          whole={whole}
          game={game}
          replay={replay}
          result={result}
          name={draft.name || t("Custom statistics")}
        />
      )}
    </fieldset>
  );
}
function MetricResult({
  api,
  game,
  films,
  whole,
  replay,
  result,
  name,
}: Omit<Props, keyof MetricMemory> & { result: Result; name: string }) {
  const { t, locale } = useLocale();
  const authorize = useExportCheck(api);
  const { tools } = useWorkspace();
  const { terms } = useFields();
  const title = useClipNames(whole, terms.singular);
  const sets = {
    numerator: new Set(result.numerator),
    denominator: new Set(result.denominator),
    missing: new Set(result.missing),
  };
  const labels = {
    numerator: t("Counted plays"),
    denominator: t("Qualifying plays"),
    missing: t("Missing data"),
  };
  const keys = Object.keys(labels) as (keyof Result)[];
  const rate = result.denominator.length
    ? (result.numerator.length / result.denominator.length).toLocaleString(locale, {
        style: "percent",
        maximumFractionDigits: 1,
      })
    : t("Unavailable");
  function exportResult() {
    downloadCsv("statistic.csv", [
      ["statistic", "id", "title", "counted", "qualified", "missing"],
      ...films.map((f) => [name, f.id, f.title, ...keys.map((key) => String(sets[key].has(f.id)))]),
    ]);
  }
  return (
    <div className="metricResult">
      <p role="status">
        <strong>
          {name} · {result.numerator.length} / {result.denominator.length} · {rate}
        </strong>
      </p>
      {keys.map((key) => {
        const rows = films.filter((f) => sets[key].has(f.id));
        return (
          <div className="metricBreakdown" key={key}>
            <div className="reportScopeLine">
              <button
                type="button"
                className="secondary"
                disabled={!rows.length}
                onClick={() => replay(result[key], name + " · " + labels[key])}
              >
                {labels[key]} · {rows.length}
              </button>
              {!!rows.length && (
                <AddToPlaylist films={() => rows} title={name + " · " + labels[key]} />
              )}
            </div>
            {!!rows.length && (
              <details>
                <summary>
                  {t("Supporting clips")} · {labels[key]}
                </summary>
                <ol>
                  {rows.map((f) => (
                    <li key={f.id}>
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => replay([f.id], name)}
                      >
                        {title(f)}
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        );
      })}
      {tools.includes("export") && (
        <button
          className="secondary"
          type="button"
          disabled={authorize.busy || !films.length}
          onClick={() => void authorize.run(films, exportResult, [game])}
        >
          {t("Statistic CSV")}
        </button>
      )}
      {authorize.error && <p role="alert">{authorize.error}</p>}
    </div>
  );
}
