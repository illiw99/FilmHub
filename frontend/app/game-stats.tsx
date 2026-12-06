import { useState } from "react";
import { useLocale, type TranslationKey } from "./locale";
import type { Film, Game, PassOutcome, ScoutData } from "./types";

export const passLabels: Record<PassOutcome, string> = {
  complete: "Complete",
  incomplete: "Incomplete",
  intercepted: "Intercepted",
  non_attempt: "No pass attempt",
};
export const scoutLabels = {
  unit: "Unit",
  situation: "Situation",
  distance_band: "Distance category",
  line_to_gain: "Line to gain",
  side: "Side",
  modifier: "Play modifier",
  receiver: "Receiver",
  position: "Receiver position",
  alignment: "Defensive alignment",
  coverage: "Coverage",
  blitz: "Blitz",
  defense_note: "Defensive comment",
  motion: "Motion",
  assignment: "Assignment",
} as const satisfies Record<keyof ScoutData, string>;

const reportFields = {
  unit: "Units",
  formation: "Formations / motions",
  motion: "Motions",
  assignment: "Assignments",
  side: "Sides",
  offense_call: "Play calls",
  result: "Results",
  pass_outcome: "Offensive passing",
  receiver: "Receivers",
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
type Field = keyof typeof reportFields;
type Unit = "" | "O" | "D";
export type StatSelection = { field: Field; value: string; unit: Unit };
const passingResults: Record<string, PassOutcome> = {
  catch: "complete",
  "catch fd": "complete",
  complete: "complete",
  completion: "complete",
  incomplete: "incomplete",
  inc: "incomplete",
  drop: "incomplete",
  pick: "intercepted",
  interception: "intercepted",
  run: "non_attempt",
  sack: "non_attempt",
};
export function offensivePass(film: Film): PassOutcome | null {
  if (film.scout?.unit === "D") return null;
  if (film.pass_outcome) return film.pass_outcome;
  return film.scout?.unit === "O"
    ? (passingResults[film.result.trim().toLowerCase()] ?? null)
    : null;
}
function fieldValue(film: Film, field: Field) {
  switch (field) {
    case "pass_outcome":
      return offensivePass(film) || "";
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
function inReport(film: Film, field: Field, unit: Unit) {
  return (
    film.status !== "deleting" &&
    (!unit || film.scout?.unit === unit) &&
    (field !== "pass_outcome" || film.scout?.unit !== "D")
  );
}
export function matchesStat(film: Film, selection: StatSelection) {
  return (
    inReport(film, selection.field, selection.unit) &&
    fieldValue(film, selection.field).toLowerCase() === selection.value.toLowerCase()
  );
}
export function statLabel({ field, value }: Pick<StatSelection, "field" | "value">) {
  if (!value) return "Unlogged";
  if (field === "pass_outcome") return passLabels[value as PassOutcome];
  if (field === "unit") return value === "O" ? "Offense" : "Defense";
  if (field === "down") return value === "0" ? "PAT" : `Down ${value}`;
  return value;
}
function counts(films: Film[], field: Field, unit: Unit) {
  const result = new Map<string, { label: string; count: number }>();
  for (const film of films) {
    if (!inReport(film, field, unit)) continue;
    const label = fieldValue(film, field);
    const key = label.toLowerCase();
    const prior = result.get(key);
    result.set(key, { label: prior?.label ?? label, count: (prior?.count ?? 0) + 1 });
  }
  return result;
}

export default function GameStats({
  films,
  game,
  games,
  onSelect,
}: {
  films: Film[];
  game: Game;
  games: Game[];
  onSelect: (gameId: string, selection: StatSelection) => void;
}) {
  const [field, setField] = useState<Field>("formation");
  const { t, locale } = useLocale();
  const displayStat = (selection: Pick<StatSelection, "field" | "value">) => {
    const label = statLabel(selection);
    if (!selection.value || selection.field === "pass_outcome" || selection.field === "unit")
      return t(label as TranslationKey);
    return label;
  };
  const [unit, setUnit] = useState<Unit>("");
  const [compareId, setCompareId] = useState("");
  const [allGames, setAllGames] = useState(false);
  const [percent, setPercent] = useState(false);
  const compare = games.find((item) => item.id === compareId);
  const columns = allGames
    ? [game, ...games.filter((other) => other.id !== game.id)]
    : compare
      ? [game, compare]
      : [game];
  const current = films.filter((film) => film.game_id === game.id && film.status !== "deleting");
  const reports = columns.map((item) =>
    counts(
      item.id === game.id ? current : films.filter((film) => film.game_id === item.id),
      field,
      unit,
    ),
  );
  const rows = [...new Set(reports.flatMap((report) => [...report.keys()]))]
    .map((key) => ({
      key,
      label: reports.find((report) => report.has(key))!.get(key)!.label,
      values: reports.map((report) => report.get(key)?.count ?? 0),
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
  function exportReport() {
    const escape = (value: string) => {
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const cells = (values: number[]) => [
      ...values.map((n, i) => display(n, totals[i])),
      display(sum(values), sum(totals)),
    ];
    const csv = [
      [
        reportFields[field],
        ...columns.map((item) => [item.title, item.played_on].filter(Boolean).join(" · ")),
        "Total",
      ],
      ...rows.map(({ label, values }) => [statLabel({ field, value: label }), ...cells(values)]),
      ["Total", ...cells(totals)],
    ]
      .map((row) => row.map(escape).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `scout-${game.id}-${field}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const passing = counts(current, "pass_outcome", "");
  const complete = passing.get("complete")?.count ?? 0;
  const attempts =
    complete + (passing.get("incomplete")?.count ?? 0) + (passing.get("intercepted")?.count ?? 0);
  return (
    <section className="gameStats" aria-label={t("Game statistics")}>
      <div className="statHighlights">
        {(["O", "D"] as const).map((value) => (
          <button
            key={value}
            onClick={() => onSelect(game.id, { field: "unit", value, unit: "" })}
            disabled={!current.some((film) => film.scout?.unit === value)}
          >
            <span>{t(value === "O" ? "Offensive snaps" : "Defensive snaps")}</span>
            <strong>{current.filter((film) => film.scout?.unit === value).length}</strong>
          </button>
        ))}
        <button
          disabled={!attempts}
          onClick={() => {
            setUnit("");
            setField("pass_outcome");
          }}
        >
          <span>{t("Pass completions")}</span>
          <strong>
            {attempts
              ? `${complete}/${attempts} (${Math.round((complete / attempts) * 100)}%)`
              : t("No recorded attempts")}
          </strong>
        </button>
      </div>
      <div className="reportControls">
        <label>
          {t("Breakdown")}
          <select value={field} onChange={(e) => setField(e.target.value as Field)}>
            {Object.entries(reportFields).map(([key, name]) => (
              <option key={key} value={key}>
                {t(name as TranslationKey)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Unit")}
          <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
            <option value="">{t("All snaps")}</option>
            <option value="O">{t("Offense")}</option>
            <option value="D">{t("Defense")}</option>
          </select>
        </label>
        {games.length > 1 && (
          <label>
            {t("Compare game")}
            <select
              value={allGames ? "*" : compareId}
              onChange={(e) => {
                setAllGames(e.target.value === "*");
                setCompareId(e.target.value === "*" ? "" : e.target.value);
              }}
            >
              <option value="">{t("This game only")}</option>
              <option value="*">{t("All games")}</option>
              {games
                .filter((item) => item.id !== game.id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                    {item.played_on ? ` · ${item.played_on}` : ""}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          {t("Show")}
          <select
            value={percent ? "share" : "count"}
            onChange={(e) => setPercent(e.target.value === "share")}
          >
            <option value="count">{t("Clip count")}</option>
            <option value="share">{t("Count and % of column")}</option>
          </select>
        </label>
        <button className="secondary" onClick={exportReport}>
          {t("Export CSV")}
        </button>
      </div>
      <div className="reportScroll">
        <table className="scoutReport">
          <caption className="srOnly">
            {t(reportFields[field] as TranslationKey)} {locale === "de" ? "nach Spiel" : "by game"}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t(reportFields[field] as TranslationKey)}</th>
              {columns.map((item) => (
                <th key={item.id} scope="col">
                  {item.title}
                  {columns.length > 1 && item.played_on && <small>{item.played_on}</small>}
                </th>
              ))}
              {columns.length > 1 && <th scope="col">{t("Total")}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, label, values }) => (
              <tr key={key}>
                <th scope="row">{displayStat({ field, value: label })}</th>
                {values.map((count, index) => (
                  <td key={columns[index].id}>
                    {count ? (
                      <button
                        aria-label={`${t(reportFields[field] as TranslationKey)}: ${displayStat({ field, value: label })}, ${count} ${locale === "de" ? (count === 1 ? "Clip in" : "Clips in") : count === 1 ? "clip in" : "clips in"} ${columns[index].title}`}
                        onClick={() => onSelect(columns[index].id, { field, value: label, unit })}
                      >
                        {display(count, totals[index])} <span aria-hidden="true">›</span>
                      </button>
                    ) : (
                      "0"
                    )}
                  </td>
                ))}
                {columns.length > 1 && <td>{display(sum(values), sum(totals))}</td>}
              </tr>
            ))}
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
      {!rows.length && <p className="muted">{t("No clips in this breakdown.")}</p>}
    </section>
  );
}
