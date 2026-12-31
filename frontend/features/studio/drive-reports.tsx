"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Film } from "../../lib/types";
import { useClipNames, gameOrder } from "../library/session-labels";
import { useFields } from "./fields";
import { useRoster } from "./roster";
import { useWorkspace } from "./workspaces";
import { useExportCheck } from "./access";
import { downloadCsv } from "./csv";
import { dataFields, rawValue, displayValue, missing } from "./breakdown-fields";
import {
  hasScoring,
  driveChart,
  receivers,
  receiverLabels,
  sameSource,
  successors,
  possessions,
  type Sheet,
} from "./possessions";
import DriveEditor, { type DriveDraft } from "./drive-editor";
import { ApiResponseError } from "../../lib/api-client";
const CHANGED = "The session changed. Refresh and check your entries.";
export type DriveView = {
  // Report settings live only in this account/team's in-memory visit history.
  draft?: DriveDraft & { owner: string; game: string };
  closed?: boolean;
  tab: "chart" | "sequence" | "players" | "log";
  field?: string;
  value?: string;
  empty?: boolean;
};
type Props = {
  api: string;
  game: string;
  whole: Film[];
  films: Film[];
  edit: boolean;
  view?: DriveView;
  change: (view?: DriveView) => void;
  replay: (ids: string[], label: string) => void;
};
export default function DriveReports(props: Props) {
  const { t } = useLocale();
  const { owner } = useRoster();
  const { profileFor } = useFields();
  const football = profileFor(props.game).football;
  if (!owner) return null;
  // A changed source order or target attribution invalidates the editable snapshot.
  const sourceKey =
    props.view &&
    JSON.stringify([
      owner,
      props.game,
      football,
      props.edit,
      props.whole.map((f) => [
        f.id,
        f.position,
        f.result,
        f.pass_outcome,
        f.scout.unit,
        f.scout.receiver,
        f.player_links?.receiver,
      ]),
    ]);
  return (
    <details
      className="customMetrics driveReports"
      open={!!props.view && !props.view.closed}
      onToggle={(e) => {
        if (e.currentTarget.open && (!props.view || props.view.closed))
          props.change({
            ...props.view,
            tab: props.view?.tab ?? (football ? "chart" : "sequence"),
            closed: false,
          });
        else if (!e.currentTarget.open && props.view && !props.view.closed)
          props.change({ ...props.view, closed: true });
      }}
    >
      <summary>
        {t(football ? "Drives, sequences and receivers" : "Possessions and sequences")}
      </summary>
      {props.view && <Reports key={sourceKey} {...props} view={props.view} />}
    </details>
  );
}
function Reports({
  api,
  game,
  whole,
  films,
  edit,
  view,
  change,
  replay,
}: Props & { view: DriveView }) {
  const { t, locale } = useLocale();
  const roster = useRoster();
  const { profileFor, terms, retry: refreshSetup } = useFields();
  const profile = profileFor(game);
  const { football } = profile;
  const { tools } = useWorkspace();
  const authorize = useExportCheck(api);
  const [sheet, assign] = useState<Sheet>();
  const [busy, mark] = useState(true);
  const [version, refresh] = useState(0);
  const draft =
    edit && view.draft?.owner === roster.owner && view.draft.game === game ? view.draft : undefined;
  const dirty = !!draft;

  const [problem, warn] = useState<TranslationKey>();
  const [done, report] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const source = [...whole].sort(gameOrder);
  const title = useClipNames(whole, terms.singular);
  const season = source.length ? roster.season(source[0]) : "";
  const labels = useMemo(() => receiverLabels(roster.entries, season), [roster.entries, season]);
  const scope = new Set(films.map((f) => f.id));
  const entries = new Map(sheet?.plays.map((row) => [row.film_id, row]));

  const wasClosed = useRef(view.closed);
  const stale =
    problem === CHANGED ||
    (!!sheet &&
      (!sameSource(sheet, source, football) || (!!draft && draft.revision !== sheet.revision)));
  const canRecover =
    draft && sheet?.film_ids.includes(draft.id) && source.some((film) => film.id === draft.id);
  function editDraft(next?: DriveDraft) {
    if (!roster.owner) return;
    if (stale) warn(CHANGED);
    if (next) report(false);
    change({ ...view, draft: next && { ...next, owner: roster.owner, game } });
  }
  useEffect(() => {
    if (!view.closed && wasClosed.current && !dirty && !busy) refresh((v) => v + 1);
    wasClosed.current = view.closed;
  }, [view.closed, dirty, busy]);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    mark(true);
    warn(undefined);
    report(false);
    assign(undefined);
    possessions(api, game, signal)
      .then((data) => {
        if (!signal.aborted) {
          assign(data);
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          assign(undefined);
          warn("Could not load possessions.");
        }
      })
      .finally(() => {
        if (!signal.aborted) mark(false);
      });
    return () => controller.abort();
  }, [api, game, version]);
  async function save(next: Sheet) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || busy || stale) return false;
    mark(true);
    warn(undefined);
    report(false);
    try {
      const data = await possessions(api, game, signal, next);
      if (signal.aborted) return false;
      assign(data);
      report(true);
      return true;
    } catch (error) {
      if (!signal.aborted)
        warn(
          error instanceof ApiResponseError && error.status === 409
            ? CHANGED
            : "Could not confirm changes. Check for updated rows or retry.",
        );
      return false;
    } finally {
      if (!signal.aborted) mark(false);
    }
  }
  async function reload() {
    assign(undefined);
    mark(true);
    warn(undefined);
    try {
      await roster.reload();
      if (lifetime.current?.signal.aborted) return;
      roster.retry();
      if (sheet && sheet.football !== football) refreshSetup();
      refresh((v) => v + 1);
    } catch {
      warn("Could not load possessions.");
      mark(false);
    }
  }
  const chart = driveChart(source, entries, scope, sheet?.red_zone ?? null);
  const emptyOnly = !!view.empty && sheet?.red_zone != null;
  const matching = chart.filter((d) => !emptyOnly || d.empty);
  const rows = receivers(films, entries);
  const fields = dataFields(profile, t);
  const field = fields.find(
    (item) => item.id === (view.field ?? (football ? "result" : fields[0]?.id)),
  );
  const values = new Map<string, string>();
  if (field)
    for (const play of films) {
      const raw = rawValue(play, field);
      if (!missing(raw)) values.set(JSON.stringify(raw), displayValue(field, raw, locale));
    }
  const query =
    view.value === undefined
      ? values.keys().next().value
      : values.has(view.value)
        ? view.value
        : undefined;
  const pairs = successors(
    source,
    entries,
    scope,
    (film) => !!field && !!query && JSON.stringify(rawValue(film, field)) === query,
  );
  function clips(list: Film[], label: string) {
    return (
      <button
        className="secondary"
        type="button"
        disabled={!list.length}
        onClick={() =>
          replay(
            list.map((f) => f.id),
            label,
          )
        }
      >
        {label} · {list.length}
      </button>
    );
  }
  const chartConfigured = football || hasScoring(sheet);
  const tabs: { id: DriveView["tab"]; label: TranslationKey }[] = [
    { id: "sequence", label: "Next play report" },
  ];
  if (chartConfigured) tabs.unshift({ id: "chart", label: "Drive chart" });
  if (football) tabs.push({ id: "players", label: "Targets and catches" });
  if (edit) tabs.push({ id: "log", label: "Log a possession" });
  const active = tabs.some(({ id }) => id === view.tab) ? view.tab : "sequence";
  const canExport =
    active === "sequence"
      ? !!query && !!pairs.hits.length
      : active === "chart"
        ? !!matching.length
        : !!films.length;
  function exportData() {
    if (active === "sequence" && field) {
      downloadCsv("sequences.csv", [
        ["source_id", "next_id", "drive", "field", "value"],
        ...pairs.hits.map(({ before, after }) => [
          before.id,
          after.id,
          entries.get(before.id)?.drive ?? "",
          field.id,
          values.get(query ?? "") ?? "",
        ]),
      ]);
    } else if (active === "players") {
      const targets = new Set(rows.players.flatMap((p) => p.targets.map((f) => f.id)));
      const caught = new Set(
        [...rows.players.flatMap((p) => p.catches), ...rows.unlinkedCatches].map((f) => f.id),
      );
      const drops = new Set(rows.players.flatMap((p) => p.drops.map((f) => f.id)));
      const excluded = new Set(rows.excluded.map((f) => f.id));
      downloadCsv("receivers.csv", [
        ["id", "receiver", "player_id", "catch", "documented_target", "drop", "excluded"],
        ...films.map((f) => [
          f.id,
          f.scout.receiver ?? "",
          f.player_links?.receiver ?? "",
          String(caught.has(f.id)),
          String(targets.has(f.id)),
          String(drops.has(f.id)),
          String(excluded.has(f.id)),
        ]),
      ]);
    } else {
      downloadCsv("drives.csv", [
        [
          "id",
          "drive",
          "to_goal",
          "gain",
          "final_points",
          "outcome",
          "complete",
          "red_zone_distance",
          "empty_red_zone",
        ],
        ...matching.flatMap((d) =>
          d.plays.map((f) => {
            const line = entries.get(f.id);
            return [
              f.id,
              d.id,
              line?.to_goal ?? "",
              line?.gain ?? "",
              line?.points ?? "",
              line?.outcome ?? "",
              String(d.complete),
              sheet?.red_zone ?? "",
              sheet?.red_zone == null || !d.complete ? "" : String(d.empty),
            ];
          }),
        ),
      ]);
    }
  }
  return (
    <fieldset disabled={busy}>
      <div className="reportScopeLine">
        {tabs.map(({ id, label }) => (
          <button
            type="button"
            key={id}
            disabled={dirty}
            className="secondary"
            aria-pressed={active === id}
            onClick={() => {
              change({ ...view, tab: id });
              report(false);
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {busy && <p role="status">{t("Loading…")}</p>}
      {done && <p role="status">{t("Changes saved.")}</p>}
      {(problem || stale) && (
        <p role="alert">
          {t(problem ?? CHANGED)}{" "}
          {stale &&
            canRecover &&
            t("Copy any edits you need, then select Cancel to enable Refresh.")}{" "}
          {stale && dirty && !canRecover && (
            <button type="button" className="secondary" onClick={() => editDraft()}>
              {t("Discard draft")}
            </button>
          )}
          <button
            type="button"
            className="secondary"
            disabled={dirty && !!sheet}
            onClick={() => void reload()}
          >
            {t("Refresh")}
          </button>
        </p>
      )}
      {sheet && (!stale || (active === "log" && canRecover)) && (
        <>
          {active === "log" && edit && !!source.length && (
            <DriveEditor
              sheet={sheet}
              films={source}
              title={title}
              save={save}
              draft={draft}
              labels={labels}
              stale={stale}
              edit={editDraft}
              football={football}
            />
          )}
          {active === "chart" && (
            <>
              <p>
                {t(
                  "A complete drive needs a label, field position and gain on every play, plus final points and an outcome.",
                )}
              </p>
              <div className="reportScopeLine">
                <button
                  className="secondary"
                  type="button"
                  aria-pressed={emptyOnly}
                  disabled={sheet.red_zone == null}
                  onClick={() => change({ ...view, empty: !emptyOnly })}
                >
                  {t("Empty red zone drives")} · {sheet.red_zone ?? t("Unavailable")}
                </button>
              </div>
              {!matching.length && <p>{t("No matching drives.")}</p>}
              {matching.map((d) => (
                <div key={d.plays[0].id} className="metricBreakdown">
                  <strong>
                    {d.id || t("Unmapped")} ·{" "}
                    {d.partial ? t("Partial selection") : !d.complete ? t("Incomplete") : d.outcome}
                  </strong>
                  {!d.partial && !d.invalid && (
                    <p>
                      {t("Distance to goal")} {d.start ?? "—"} · {t("Gain")} {d.gain ?? "—"} ·{" "}
                      {t("Final points")} {d.points ?? "—"}
                    </p>
                  )}
                  {d.empty && <p>{t("Reached the red zone without scoring.")}</p>}
                  {clips(d.plays, t("Review sample"))}
                </div>
              ))}
            </>
          )}
          {active === "sequence" && (
            <>
              <p>
                {t(
                  "Only immediate neighbors in the same recorded possession count. Hidden clips and missing drive labels never create a pair.",
                )}
              </p>
              <div className="metricLine">
                <label>
                  {t("Event field")}
                  <select
                    value={field?.id ?? ""}
                    onChange={(e) => change({ ...view, field: e.target.value, value: undefined })}
                  >
                    {!field && (
                      <option value="" disabled>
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
                  {t("Event value")}
                  <select
                    value={query ?? ""}
                    disabled={!values.size}
                    onChange={(e) => change({ ...view, value: e.target.value })}
                  >
                    {!query && (
                      <option value="" disabled>
                        {t("Unavailable")}
                      </option>
                    )}
                    {Array.from(values, ([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="reportScopeLine">
                {clips(
                  pairs.hits.map((row) => row.after),
                  t("Immediate successors"),
                )}
                {clips(pairs.hidden, t("Next clip hidden"))}
                {clips(pairs.boundaries, t("Boundary or missing possession"))}
              </div>
              {pairs.hits.map(({ before, after }) => (
                <div className="metricBreakdown" key={before.id}>
                  <strong>
                    {title(before)} → {title(after)}
                  </strong>
                  <p>
                    {field && !missing(rawValue(after, field))
                      ? displayValue(field, rawValue(after, field), locale)
                      : "—"}
                    {field?.id !== "result" && after.result && football ? " · " + after.result : ""}
                  </p>
                  {clips([before, after], t("Review pair"))}
                </div>
              ))}
            </>
          )}
          {active === "players" && football && (
            <>
              <p>
                {t(
                  "Catches include every completion with a linked receiver. Rates use only confirmed targets. Unlinked and unconfirmed attempts are separate.",
                )}
              </p>
              <div className="reportScopeLine">
                {clips(rows.unknown, t("Unknown receiver"))}
                {clips(rows.unlinkedCatches, t("Unassigned catches"))}
                {clips(rows.undocumented, t("Target not confirmed"))}
                {clips(rows.excluded, t("Ineligible plays"))}
              </div>
              {!rows.players.length && <p>{t("No linked receivers in this sample.")}</p>}
              {rows.players.map((row) => {
                const rate = row.targets.length
                  ? (row.complete.length / row.targets.length).toLocaleString(locale, {
                      style: "percent",
                      maximumFractionDigits: 1,
                    })
                  : t("Unavailable");
                return (
                  <div key={row.id} className="metricBreakdown">
                    <strong>
                      {labels.get(row.id) ??
                        [row.example.scout.receiver, row.id.slice(0, 8)].join(" · ")}{" "}
                      · {row.complete.length} / {row.targets.length} · {rate}
                    </strong>
                    <div className="reportScopeLine">
                      {clips(row.catches, t("Catches"))}
                      {clips(row.targets, t("Documented targets"))}
                      {clips(row.drops, t("Drops"))}
                      {clips(row.unconfirmed, t("Target not confirmed"))}
                    </div>
                  </div>
                );
              })}
            </>
          )}
          {active !== "log" && tools.includes("export") && (
            <button
              className="secondary"
              type="button"
              disabled={!canExport || authorize.busy}
              onClick={() => void authorize.run(films, exportData, [game])}
            >
              {t("Report CSV")}
            </button>
          )}
          {authorize.error && <p role="alert">{authorize.error}</p>}
        </>
      )}
    </fieldset>
  );
}
