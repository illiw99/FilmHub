import { useState } from "react";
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
  defense_note: "Defensive note",
} as const satisfies Record<keyof ScoutData, string>;

const reportFields = {
  unit: "Units",
  formation: "Formations / motions",
  side: "Sides",
  offense_call: "Play calls",
  result: "Results",
  pass_outcome: "Offensive passing",
  receiver: "Receivers",
  position: "Receiver positions",
  down: "Downs",
  distance: "Distance to gain",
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
  const [unit, setUnit] = useState<Unit>("");
  const [compareId, setCompareId] = useState("");
  const compare = games.find((item) => item.id === compareId);
  const columns = compare ? [game, compare] : [game];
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
      label: (reports[0].get(key) ?? reports[1]?.get(key))!.label,
      values: reports.map((report) => report.get(key)?.count ?? 0),
    }))
    .sort(
      (a, b) =>
        Number(!a.key) - Number(!b.key) ||
        b.values[0] - a.values[0] ||
        a.key.localeCompare(b.key, undefined, { numeric: true }),
    );
  const passing = counts(current, "pass_outcome", "");
  const complete = passing.get("complete")?.count ?? 0;
  const attempts =
    complete + (passing.get("incomplete")?.count ?? 0) + (passing.get("intercepted")?.count ?? 0);
  return (
    <section className="gameStats" aria-label="Game statistics">
      <div className="statHighlights">
        {(["O", "D"] as const).map((value) => (
          <button
            key={value}
            onClick={() => onSelect(game.id, { field: "unit", value, unit: "" })}
            disabled={!current.some((film) => film.scout?.unit === value)}
          >
            <span>{value === "O" ? "Offensive snaps" : "Defensive snaps"}</span>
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
          <span>Pass completions</span>
          <strong>
            {attempts
              ? `${complete}/${attempts} (${Math.round((complete / attempts) * 100)}%)`
              : "No recorded attempts"}
          </strong>
        </button>
      </div>
      <div className="reportControls">
        <label>
          Breakdown
          <select value={field} onChange={(e) => setField(e.target.value as Field)}>
            {Object.entries(reportFields).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Unit
          <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
            <option value="">All snaps</option>
            <option value="O">Offense</option>
            <option value="D">Defense</option>
          </select>
        </label>
        {games.length > 1 && (
          <label>
            Compare game
            <select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
              <option value="">This game only</option>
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
      </div>
      <table className="scoutReport">
        <caption className="srOnly">{reportFields[field]} by game</caption>
        <thead>
          <tr>
            <th scope="col">{reportFields[field]}</th>
            {columns.map((item) => (
              <th key={item.id} scope="col">
                {item.title}
                {compare && item.played_on && <small>{item.played_on}</small>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, values }) => (
            <tr key={key}>
              <th scope="row">{statLabel({ field, value: label })}</th>
              {values.map((count, index) => (
                <td key={columns[index].id}>
                  {count ? (
                    <button
                      aria-label={`${reportFields[field]}: ${statLabel({ field, value: label })}, ${count} clips in ${columns[index].title}`}
                      onClick={() => onSelect(columns[index].id, { field, value: label, unit })}
                    >
                      {count} <span aria-hidden="true">›</span>
                    </button>
                  ) : (
                    "0"
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="muted">No clips in this breakdown.</p>}
    </section>
  );
}
