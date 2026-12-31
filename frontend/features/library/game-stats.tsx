import DriveReports, { type DriveView } from "../studio/drive-reports";
import Tendency from "../studio/tendency";
import ScoutingPanel from "../studio/scouting-panel";
import ReportScope from "../studio/report-scope";
import { AddToPlaylist } from "../studio/teaching";
import { gameOrder } from "./session-labels";
import { useWorkspace } from "../studio/workspaces";
import { useExportCheck } from "../studio/access";
import type { Profile } from "../studio/templates";
import { downloadCsv } from "../studio/csv";
import {
  useFields,
  choiceLabel,
  customKey,
  fieldKey,
  fieldId,
  type CustomKey,
} from "../studio/fields";
import ActionIcon from "../../components/action-icon";
import { EmptyState } from "../../components/content-state";
import { ReportHelp, revealReportControl } from "./report-tools";
import "./game-stats.css";
import { Button } from "../../components/ui";
import SegmentedChoice, { playChoices } from "../../components/segmented-choice";

import { type CSSProperties, type Dispatch, type SetStateAction, useRef } from "react";
import { useSessionLabels } from "./session-labels";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Film, Game, PassOutcome } from "../../lib/types";

import { offensivePass, highlights, passLabels } from "./play-result";

const reportFields = {
  unit: "Units",
  formation: "Formations / motions",
  motion: "Motions",
  assignment: "Assignments",
  side: "Sides",
  offense_call: "Play calls",
  result: "Results",
  pass_outcome: "Offensive passing",
  catches: "Catches by receiver",
  receiver: "Receivers",
  quarterback: "Quarterbacks",
  position: "Receiver positions",
  down: "Downs",
  distance: "Distance to gain",
  distance_band: "Distance category",
  line_to_gain: "Line to gain",
  situation: "Situations",
  modifier: "Play modifiers",
  defense_call: "Defensive calls",
  alignment: "Defensive alignments",
  coverage: "Coverages",
  blitz: "Blitzes",
};
type Field = keyof typeof reportFields | CustomKey;
type Unit = "" | "O" | "D";
export type StatSelection = (
  | { field: "subset"; value: string; unit: ""; ids: ReadonlySet<string> }
  | { field: Field; value: string; unit: Unit }
  | { field: "highlight"; value: keyof typeof highlights; unit: "O" | "D" }
) & { ids?: ReadonlySet<string> };

function offenseOnly(field: Field) {
  return field === "pass_outcome" || field === "catches";
}
function fieldValue(film: Film, field: Field) {
  if (customKey(field)) return String(film.custom_fields?.[fieldId(field)] ?? "");
  switch (field) {
    case "pass_outcome":
      return offensivePass(film) || "";
    case "catches":
      return film.scout?.receiver?.trim() || "";
    case "distance":
      return String(film.distance ?? film.scout?.distance_band ?? "");
    case "down":
      return String(film.down ?? "");
    case "formation":
    case "result":
    case "offense_call":
    case "defense_call":
      return film[field].trim();
    default:
      return film.scout?.[field]?.trim() || "";
  }
}
function canonicalCall(field: Field, value: string, profile?: Profile) {
  return field === "offense_call" || field === "defense_call"
    ? profile?.call(field, value)
    : undefined;
}
function groupKey(field: Field, value: string, profile?: Profile) {
  if (field === "offense_call" || field === "defense_call") {
    if (!value) return "";
    const call = canonicalCall(field, value, profile);
    return call ? "call:" + call.id : "text:" + value.toLowerCase();
  }
  return customKey(field) ? value : value.toLowerCase();
}
function inReport(film: Film, field: Field, unit: Unit) {
  return (
    film.status !== "deleting" &&
    (!unit || film.scout?.unit === unit) &&
    (!offenseOnly(field) || film.scout?.unit === "O") &&
    (field !== "catches" || offensivePass(film) === "complete")
  );
}
export function matchesStat(film: Film, selection: StatSelection, profile: Profile) {
  if (selection.ids && !selection.ids.has(film.id)) return false;
  if (selection.field === "subset") return film.status !== "deleting";
  if (selection.field === "highlight") {
    return (
      film.status !== "deleting" &&
      film.scout?.unit === selection.unit &&
      highlights[selection.value](film)
    );
  }
  return (
    inReport(film, selection.field, selection.unit) &&
    groupKey(selection.field, fieldValue(film, selection.field), profile) ===
      groupKey(selection.field, selection.value, profile)
  );
}
export function statLabel({ field, value }: Pick<StatSelection, "field" | "value">) {
  if (!value) return "Unlogged";
  if (field === "pass_outcome") return passLabels[value as PassOutcome];
  if (field === "unit") return value === "O" ? "Offense" : "Defense";
  if (field === "down") return value === "0" ? "PAT" : `Down ${value}`;
  return value;
}
function counts(films: Film[], field: Field, unit: Unit, profile?: Profile) {
  const result = new Map<string, { label: string; count: number }>();
  for (const film of films) {
    if (!inReport(film, field, unit)) continue;
    const label = fieldValue(film, field);
    const key = groupKey(field, label, profile);
    const prior = result.get(key);
    result.set(key, {
      label: prior?.label ?? canonicalCall(field, label, profile)?.value ?? label,
      count: (prior?.count ?? 0) + 1,
    });
  }
  return result;
}
type StatTrend = {
  down: { value: string; support: number; total: number } | null;
  situation: { value: string; support: number; total: number } | null;
  sequence: { third: 1 | 2 | 3; support: number; total: number } | null;
};
function modal(entries: Iterable<{ label: string; count: number }>) {
  let best: { label: string; count: number } | null = null;
  let runnerUp = 0;
  for (const entry of entries) {
    if (!best || entry.count > best.count) {
      runnerUp = best?.count ?? 0;
      best = entry;
    } else if (entry.count > runnerUp) {
      runnerUp = entry.count;
    }
  }
  return best && best.count > runnerUp ? best : null;
}
function rowTrend(
  films: Film[],
  rankOf: Map<string, number>,
  eligibleTotal: number,
): StatTrend | null {
  if (!films.length || !eligibleTotal) return null;
  const downs = new Map<string, { label: string; count: number }>();
  const situations = new Map<string, { label: string; count: number }>();
  const thirds = new Map<number, { label: string; count: number }>();
  for (const film of films) {
    if (film.down !== null) {
      const value = String(film.down);
      const prior = downs.get(value);
      downs.set(value, { label: value, count: (prior?.count ?? 0) + 1 });
    }
    const situation = film.scout?.situation?.trim() ?? "";
    if (situation) {
      const key = situation.toLowerCase();
      const prior = situations.get(key);
      situations.set(key, { label: prior?.label ?? situation, count: (prior?.count ?? 0) + 1 });
    }
    const third = Math.min(
      3,
      1 + Math.floor(((Math.max(1, rankOf.get(film.id) ?? 1) - 1) * 3) / eligibleTotal),
    );
    const prior = thirds.get(third);
    thirds.set(third, { label: String(third), count: (prior?.count ?? 0) + 1 });
  }
  const down = modal(downs.values());
  const situation = modal(situations.values());
  const sequence = modal(thirds.values());
  if (!down && !situation && !sequence) return null;
  return {
    down: down ? { value: down.label, support: down.count, total: films.length } : null,
    situation: situation
      ? { value: situation.label, support: situation.count, total: films.length }
      : null,
    sequence: sequence
      ? { third: Number(sequence.label) as 1 | 2 | 3, support: sequence.count, total: films.length }
      : null,
  };
}

type SummaryProps = {
  unit: "O" | "D";
  plays: Film[];
  replay: (selection: StatSelection) => void;
  breakdown: (field: Field) => void;
};

function UnitSummary({ unit, plays, replay, breakdown }: SummaryProps) {
  const { t } = useLocale();
  const offense = unit === "O";
  const logged = plays.filter((film) => film.result.trim()).length;
  const passing = offense ? counts(plays, "pass_outcome", unit) : null;
  const complete = passing?.get("complete")?.count ?? 0;
  const incomplete = passing?.get("incomplete")?.count ?? 0;
  const attempts = complete + incomplete + (passing?.get("intercepted")?.count ?? 0);
  const detail = offense ? "catches" : "down";
  const entries = [...counts(plays, detail, unit).values()].sort(
    (a, b) =>
      Number(!a.label) - Number(!b.label) ||
      (offense ? b.count - a.count : Number(a.label === "0") - Number(b.label === "0")) ||
      a.label.localeCompare(b.label, undefined, { numeric: true }),
  );
  const previewSize = offense ? 3 : 4;
  const preview = entries
    .slice(0, previewSize)
    .map(
      ({ label, count }) =>
        `${label ? statLabel({ field: detail, value: label }) : t("Unlogged")}: ${count}`,
    )
    .join(" · ");
  function highlight(value: keyof typeof highlights, label: TranslationKey) {
    const total = plays.filter(highlights[value]).length;
    return (
      <button
        type="button"
        disabled={!total}
        onClick={() => replay({ field: "highlight", unit, value })}
      >
        <span>{t(label)}</span>
        <strong>{logged ? total : "—"}</strong>
      </button>
    );
  }
  return (
    <section className="unitSummary" aria-label={t(offense ? "Offense" : "Defense")}>
      <div className="unitHeading">
        <button
          type="button"
          disabled={!plays.length}
          onClick={() => replay({ field: "unit", value: unit, unit: "" })}
        >
          <ActionIcon name={offense ? "route" : "shield"} />
          {t(offense ? "Offensive snaps" : "Defensive snaps")} <strong>{plays.length}</strong>
        </button>
        <span>
          {t("Results logged")}: {logged}/{plays.length}
        </span>
      </div>
      <div className="unitMetrics">
        {offense ? (
          <button type="button" disabled={!attempts} onClick={() => breakdown("pass_outcome")}>
            <span>{t("Pass completions")}</span>
            <strong className={!attempts ? "noAttempts" : undefined}>
              {attempts
                ? `${complete}/${attempts} (${Math.round((complete / attempts) * 100)}%)`
                : t("No recorded attempts")}
            </strong>
          </button>
        ) : (
          highlight("Interceptions", "Interceptions")
        )}
        {incomplete > 0 && (
          <button
            type="button"
            className="incompletePasses"
            title={t("Replay incomplete passes")}
            onClick={() => replay({ field: "pass_outcome", value: "incomplete", unit: "O" })}
          >
            <span>{t("Incomplete passes")}</span>
            <strong>
              {incomplete} <ActionIcon name="play" />
            </strong>
          </button>
        )}
        {highlight("Touchdowns", offense ? "Touchdowns" : "TDs allowed")}
        {highlight("First downs", offense ? "First downs" : "First downs allowed")}
      </div>
      <button
        className="unitDetail"
        type="button"
        disabled={!entries.length}
        onClick={() => breakdown(detail)}
      >
        <span>
          {t(offense ? "Catches by receiver" : "Snaps by down")} <span aria-hidden="true">›</span>
        </span>
        <span>
          {preview || "—"}
          {entries.length > previewSize && " …"}
        </span>
      </button>
    </section>
  );
}

export type ReportSettings = {
  drives?: DriveView;
  study?: string;
  situation?: string;
  scope?: "selection" | "all";
  calculation?: import("../studio/metrics").Metric;
  field: Field;
  unit: Unit;
  compareId: string;
  percent: boolean;
};
export const defaultReport: ReportSettings = {
  field: "formation",
  unit: "",
  compareId: "",
  percent: false,
};

export default function GameStats({
  api,
  settings,
  selected,
  edit,
  onSettings,
  films,
  game,
  games,
  onSelect,
}: {
  api: string;
  selected: string[];
  edit: boolean;
  settings: ReportSettings;
  onSettings: Dispatch<SetStateAction<ReportSettings>>;
  films: Film[];
  game: Game;
  games: Game[];
  onSelect: (gameId: string, selection: StatSelection) => void;
}) {
  const authorize = useExportCheck(api);
  const { tools } = useWorkspace();
  const scoped = settings.scope === "selection";
  const compareId = scoped ? "" : settings.compareId;
  const { percent } = settings;
  const { fields, profile, profileFor, loading, failed } = useFields();
  const { football } = profile;
  const unit = football ? settings.unit : "";
  const field =
    football || customKey(settings.field) ? settings.field : fieldKey(fields[0]?.id ?? "");
  const definition = customKey(field)
    ? fields.find((item) => fieldKey(item.id) === field)
    : undefined;
  const allGames = compareId === "*";
  const reportField = useRef<HTMLSelectElement>(null);
  const { t, locale } = useLocale();
  const reportName = customKey(field)
    ? (definition?.label ?? t("Unavailable field"))
    : reportFields[field];
  const localizedReport = customKey(field) ? reportName : t(reportName as TranslationKey);
  const displayStat = (selection: Pick<StatSelection, "field" | "value">) => {
    if (customKey(selection.field) && selection.value)
      return choiceLabel(definition, selection.value, locale);
    const label = statLabel(selection);
    if (!selection.value || selection.field === "pass_outcome" || selection.field === "unit")
      return t(label as TranslationKey);
    return label;
  };
  function selectReport(next: Field, nextUnit = unit) {
    onSettings({ ...settings, field: next, unit: offenseOnly(next) ? "O" : nextUnit });
  }
  const { names: sessionNames, hints: sessionHints } = useSessionLabels(games);
  const columnName = (item: Game) =>
    [sessionHints.get(item.id), item.title].filter(Boolean).join(" · ");
  const compare = games.find((item) => item.id === compareId);
  const columns = allGames
    ? [game, ...games.filter((other) => other.id !== game.id)]
    : compare
      ? [game, compare]
      : [game];
  // The room already shows the catalog error and Retry action. No report,
  // including a built-in football report, is valid until the setup is known.
  if (failed) return null;
  if (loading) return <EmptyState title={t("Loading fields…")} />;
  const selectedIds = new Set(selected);
  const available = Array.from(
    new Map(films.filter((f) => f.status !== "deleting").map((f) => [f.id, f])).values(),
  );
  const whole = available.filter((f) => f.game_id === game.id);
  const subset = whole.filter((f) => selectedIds.has(f.id));
  const current = scoped ? subset : whole;
  const columnIds = new Set(columns.map((item) => item.id));
  const sample = scoped ? subset : available.filter((f) => f.game_id && columnIds.has(f.game_id));
  function replay(session: string, selection: StatSelection) {
    const ids = new Set(
      sample
        .filter((f) => f.game_id === session && matchesStat(f, selection, profileFor(session)))
        .map((f) => f.id),
    );
    if (ids.size) onSelect(session, { ...selection, ids });
  }
  function replaySubset(target: string, ids: string[], label: string) {
    if (ids.length)
      onSelect(target, { field: "subset", unit: "", value: label, ids: new Set(ids) });
  }
  function replayCurrent(ids: string[], label: string) {
    replaySubset(game.id, ids, label);
  }
  const scopeControls = (
    <ReportScope
      api={api}
      films={current}
      game={game.id}
      scoped={scoped}
      whole={whole}
      selected={subset.length}
      calculation={settings.calculation}
      remember={(calculation) =>
        onSettings((previous) =>
          previous.scope === settings.scope ? { ...previous, calculation } : previous,
        )
      }
      onScope={(scope) => {
        if (scoped !== (scope === "selection"))
          onSettings({ ...settings, scope, calculation: undefined });
      }}
      replay={replayCurrent}
    >
      {football && (
        <Tendency
          api={api}
          films={current}
          game={game.id}
          replay={replayCurrent}
          selection={settings.situation}
          choose={(situation) => onSettings((previous) => ({ ...previous, situation }))}
        />
      )}
      <ScoutingPanel
        api={api}
        game={game}
        games={games}
        films={scoped ? subset : available}
        scoped={scoped}
        study={settings.study}
        select={(study) => onSettings((previous) => ({ ...previous, study }))}
        replay={replaySubset}
      />
      <DriveReports
        api={api}
        edit={edit}
        game={game.id}
        films={current}
        whole={whole}
        replay={replayCurrent}
        view={settings.drives}
        change={(drives) => onSettings((previous) => ({ ...previous, drives }))}
      />
    </ReportScope>
  );
  if (customKey(field) && !definition)
    return (
      <section className="gameStats" aria-label={t("Game statistics")}>
        {scopeControls}
        <EmptyState title={t("Add a team field in Clips to start a report.")} />
      </section>
    );
  const reports = columns.map((item) =>
    counts(
      item.id === game.id ? current : sample.filter((film) => film.game_id === item.id),
      field,
      unit,
      profileFor(item.id),
    ),
  );
  const ranked = current
    .filter((film) => inReport(film, field, unit))
    .sort(
      (a, b) =>
        a.position - b.position ||
        a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id),
    );
  const rankOf = new Map(ranked.map((film, index) => [film.id, index + 1]));
  const trendFor = (key: string) =>
    rowTrend(
      ranked.filter((film) => groupKey(field, fieldValue(film, field), profile) === key),
      rankOf,
      ranked.length,
    );
  const rows = [...new Set(reports.flatMap((report) => [...report.keys()]))]
    .map((key) => ({
      key,
      label: reports.find((report) => report.has(key))!.get(key)!.label,
      values: reports.map((report) => report.get(key)?.count ?? 0),
      trend: football ? trendFor(key) : null,
    }))
    .sort(
      (a, b) =>
        Number(!a.key) - Number(!b.key) ||
        b.values[0] - a.values[0] ||
        a.key.localeCompare(b.key, undefined, { numeric: true }),
    );
  const totals = reports.map((report) =>
    Array.from(report.values()).reduce((sum, item) => sum + item.count, 0),
  );
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const display = (count: number, total: number) =>
    percent && total ? `${count} (${Math.round((count / total) * 100)}%)` : String(count);
  const cellText = (count: number, total: number) =>
    percent && total
      ? `${count} (${Math.round((count / total) * 100)}% ${locale === "de" ? "von" : "of"} ${total})`
      : String(count);
  const ofClips = (total: number) =>
    locale === "de"
      ? total === 1
        ? "1 Clip"
        : `${total} Clips`
      : total === 1
        ? "1 clip"
        : `${total} clips`;
  const shareLabel = (support: number, total: number) =>
    `${support} ${locale === "de" ? "von" : "of"} ${ofClips(total)}`;
  const cellAria = (label: string, count: number, total: number, title: string) =>
    `${localizedReport}: ${label}, ` +
    (percent && total
      ? locale === "de"
        ? `${count} von ${ofClips(total)} in ${title}`
        : `${count} of ${ofClips(total)} in ${title}`
      : locale === "de"
        ? `${count} ${count === 1 ? "Clip in" : "Clips in"} ${title}`
        : `${count} ${count === 1 ? "clip in" : "clips in"} ${title}`);
  function exportReport() {
    const cells = (values: number[]) => [
      ...values.map((n, i) => display(n, totals[i])),
      display(sum(values), sum(totals)),
    ];
    const csv = [
      [
        reportName,
        ...columns.map((item) => [columnName(item), item.played_on].filter(Boolean).join(" · ")),
        "Total",
      ],
      ...rows.map(({ label, values }) => [
        customKey(field) && label
          ? definition?.kind === "number"
            ? Number(label)
            : choiceLabel(definition, label)
          : statLabel({ field, value: label }),
        ...cells(values),
      ]),
      ["Total", ...cells(totals)],
    ];
    downloadCsv(`scout-${game.id}-${field}.csv`, csv);
  }
  const metric = (count: number, total: number) => (
    <span className="statBar" aria-hidden="true">
      <span style={{ width: total ? `${(count / total) * 100}%` : "0%" }} />
    </span>
  );
  return (
    <section className="gameStats" aria-label={t("Game statistics")}>
      {scopeControls}
      {football && (
        <div className="statHighlights">
          {(["O", "D"] as const).map((side) => (
            <UnitSummary
              key={side}
              unit={side}
              plays={current.filter((film) => film.scout?.unit === side)}
              replay={(selection) => replay(game.id, selection)}
              breakdown={(next) => {
                selectReport(next, side);
                reportField.current?.focus({ preventScroll: true });
                reportField.current?.scrollIntoView({ block: "nearest" });
              }}
            />
          ))}
        </div>
      )}
      <div className="reportControls" data-compare={!scoped && games.length > 1}>
        <label className="reportField">
          {t("Breakdown")}
          <select
            ref={reportField}
            value={field}
            onChange={(e) => selectReport(e.target.value as Field)}
          >
            {fields.map((item) => (
              <option key={item.id} value={fieldKey(item.id)}>
                {item.label}
              </option>
            ))}
            {football &&
              Object.entries(reportFields).map(([key, name]) => (
                <option key={key} value={key}>
                  {t(name as TranslationKey)}
                </option>
              ))}
          </select>
        </label>
        {football && (
          <SegmentedChoice
            label={t("Unit")}
            value={unit}
            options={[{ value: "", label: "All snaps" }, ...playChoices.unit]}
            onChange={(next) =>
              selectReport(offenseOnly(field) && next !== "O" ? "formation" : field, next as Unit)
            }
          />
        )}
        {!scoped && games.length > 1 && (
          <label className="reportCompare">
            {t("Compare game")}
            <select
              value={allGames ? "*" : compareId}
              onChange={(e) => {
                onSettings({ ...settings, compareId: e.target.value });
              }}
            >
              <option value="">{t("This game")}</option>
              <option value="*">{t("All games")}</option>
              {games
                .filter((item) => item.id !== game.id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {sessionNames.get(item.id)}
                    {item.played_on && sessionNames.get(item.id) === item.title
                      ? ` · ${item.played_on}`
                      : ""}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="reportFormat">
          {t("Show")}
          <select
            title={t(percent ? "Count and % of column" : "Clip count")}
            value={percent ? "share" : "count"}
            onChange={(e) => onSettings({ ...settings, percent: e.target.value === "share" })}
          >
            <option value="count">{t("Clip count")}</option>
            <option value="share">{t("Count + %")}</option>
          </select>
        </label>
        <div className="reportActions">
          {tools.includes("export") && (
            <Button
              variant="secondary"
              aria-label={t("Export CSV")}
              title={t("Export CSV")}
              type="button"
              disabled={authorize.busy}
              onClick={() =>
                void authorize.run(
                  sample.filter((film) => inReport(film, field, unit)),
                  exportReport,
                  columns.map((item) => item.id),
                )
              }
            >
              <ActionIcon name="download" />
              <span>{t("Export CSV")}</span>
            </Button>
          )}
          {tools.includes("export") && authorize.error && <p role="alert">{authorize.error}</p>}
          <ReportHelp label={t("Reading the report")}>
            {football && (
              <>
                <p>
                  {t(
                    "Cards use this session’s logged units. Select a snap, incomplete pass, touchdown, first down or interception count to replay clips. Select completions, catches by receiver or snaps by down to change the report.",
                  )}
                </p>
                <p>
                  {t(
                    "Catch FD and Run FD count as first downs. Catch TD and Run TD identify the play type; TD alone does not. PAT passes count for passing, not touchdowns or first downs.",
                  )}
                </p>
              </>
            )}
            <p>
              {t(
                "Bars show each value’s share of its column. Select a count to watch those clips.",
              )}
            </p>
            {football && (
              <p>
                {t(
                  "Markers show the most frequent down, situation and game phase in this session.",
                )}
              </p>
            )}
          </ReportHelp>
        </div>
      </div>
      {!rows.length ? (
        <EmptyState title={t("No clips in this breakdown.")}>
          {(unit || offenseOnly(field)) && sample.length > 0 && (
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                selectReport(offenseOnly(field) ? "formation" : field, "");
              }}
            >
              <ActionIcon name="reset" />
              {t("Clear filters")}
            </Button>
          )}
        </EmptyState>
      ) : (
        <div
          className="reportScroll"
          key={JSON.stringify([field, unit, compareId, allGames])}
          onFocus={revealReportControl}
        >
          <table
            className="scoutReport"
            data-comparison={columns.length > 1}
            data-percent={percent}
            style={
              { "--report-columns": columns.length + (columns.length > 1 ? 1 : 0) } as CSSProperties
            }
          >
            <caption className="srOnly">
              {localizedReport} {locale === "de" ? "nach Spiel" : "by game"}
            </caption>
            <thead>
              <tr>
                <th scope="col">{localizedReport}</th>
                {columns.map((item, index) => (
                  <th key={item.id} scope="col">
                    <span className="reportName" title={columnName(item)}>
                      {columnName(item)}
                    </span>
                    {columns.length > 1 && item.played_on && <small>{item.played_on}</small>}
                    {columns.length > 1 && (
                      <small className="statColumnCount">{ofClips(totals[index])}</small>
                    )}
                  </th>
                ))}
                {columns.length > 1 && (
                  <th scope="col">
                    {t("Total")}
                    <small className="statColumnCount">{ofClips(sum(totals))}</small>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, label, values, trend }) => {
                const rowLabel = displayStat({ field, value: label });
                const phase = (third: 1 | 2 | 3) => {
                  const key =
                    third === 1
                      ? "early in the game"
                      : third === 2
                        ? "mid-game"
                        : "late in the game";
                  const label = t(key);
                  return label.charAt(0).toUpperCase() + label.slice(1);
                };
                const trendText = {
                  down: trend?.down
                    ? `${statLabel({ field: "down", value: trend.down.value })} · ${shareLabel(trend.down.support, trend.down.total)}`
                    : null,
                  situation: trend?.situation
                    ? `${t("Situation")}: ${trend.situation.value} · ${shareLabel(trend.situation.support, trend.situation.total)}`
                    : null,
                  sequence: trend?.sequence
                    ? `${phase(trend.sequence.third)} · ${shareLabel(trend.sequence.support, trend.sequence.total)}`
                    : null,
                };
                return (
                  <tr key={key}>
                    <th scope="row">
                      <span className="reportName" title={rowLabel}>
                        {rowLabel}
                      </span>
                      {trend && (trendText.down || trendText.situation || trendText.sequence) && (
                        <span className="statTrends" role="group" aria-label={t("Trend markers")}>
                          {trend.down && (
                            <span
                              role="img"
                              aria-label={trendText.down ?? undefined}
                              title={trendText.down ?? undefined}
                            >
                              <span aria-hidden="true">
                                <ActionIcon name="down" />
                                {trend.down.value === "0" ? "P" : trend.down.value}
                              </span>
                            </span>
                          )}
                          {trend.situation && (
                            <span
                              role="img"
                              aria-label={trendText.situation ?? undefined}
                              title={trendText.situation ?? undefined}
                            >
                              <span aria-hidden="true">
                                <ActionIcon name="flag" />
                                {trend.situation.value.length > 14
                                  ? trend.situation.value.slice(0, 13) + "…"
                                  : trend.situation.value}
                              </span>
                            </span>
                          )}
                          {trend.sequence && (
                            <span
                              role="img"
                              aria-label={trendText.sequence ?? undefined}
                              title={trendText.sequence ?? undefined}
                            >
                              <span className="statThirds" aria-hidden="true">
                                <i className={trend.sequence.third >= 1 ? "on" : ""} />
                                <i className={trend.sequence.third >= 2 ? "on" : ""} />
                                <i className={trend.sequence.third >= 3 ? "on" : ""} />
                              </span>
                            </span>
                          )}
                        </span>
                      )}
                    </th>
                    {values.map((count, index) => (
                      <td key={columns[index].id}>
                        {count ? (
                          <>
                            <button
                              aria-label={cellAria(
                                rowLabel,
                                count,
                                totals[index],
                                sessionNames.get(columns[index].id) ?? columns[index].title,
                              )}
                              onClick={() =>
                                replay(columns[index].id, { field, value: label, unit })
                              }
                            >
                              {metric(count, totals[index])}
                              <span>
                                {cellText(count, totals[index])} <span aria-hidden="true">›</span>
                              </span>
                            </button>
                            <AddToPlaylist
                              title={
                                columns.length > 1
                                  ? rowLabel + " · " + columnName(columns[index])
                                  : rowLabel
                              }
                              films={() =>
                                sample
                                  .filter(
                                    (f) =>
                                      f.game_id === columns[index].id &&
                                      matchesStat(
                                        f,
                                        { field, value: label, unit },
                                        profileFor(f.game_id),
                                      ),
                                  )
                                  .sort(gameOrder)
                              }
                            />
                          </>
                        ) : (
                          "0"
                        )}
                      </td>
                    ))}
                    {columns.length > 1 && <td>{cellText(sum(values), sum(totals))}</td>}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t("Total")}</th>
                {totals.map((n, i) => (
                  <td key={columns[i].id}>{n}</td>
                ))}
                {columns.length > 1 && <td>{sum(totals)}</td>}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
