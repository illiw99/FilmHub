"use client";
import { useState } from "react";
import type { Film } from "../../lib/types";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { useRoster } from "./roster";
import { eligible, fresh, hasScoring, type Sheet, type Entry } from "./possessions";
type Input = {
  key: "to_goal" | "gain" | "points";
  label: TranslationKey;
  min: number;
  max: number;
};
const numbers: Input[] = [
  { key: "to_goal", label: "Distance to goal", min: 0, max: 1000 },
  { key: "gain", label: "Gain", min: -1000, max: 1000 },
  { key: "points", label: "Final points", min: 0, max: 1000 },
];
type Draft = {
  zone: string;
  drive: string;
  to_goal: string;
  gain: string;
  points: string;
  outcome: string;
  target: string | null;
};
export type DriveDraft = {
  id: string;
  revision: number;
  scoring: boolean;
  values: Draft;
};
function initial(sheet: Sheet, entry: Entry): Draft {
  return {
    zone: String(sheet.red_zone ?? ""),
    drive: entry.drive,
    to_goal: String(entry.to_goal ?? ""),
    gain: String(entry.gain ?? ""),
    points: String(entry.points ?? ""),
    outcome: entry.outcome,
    target: entry.target_id,
  };
}
function number(raw: string, min: number, max: number) {
  if (!raw.trim()) return null;
  const n = Number(raw);
  return /^-?\d+$/.test(raw.trim()) && n >= min && n <= max ? n : undefined;
}
type Props = {
  sheet: Sheet;
  films: Film[];
  title: (f: Film) => string;
  save: (next: Sheet) => Promise<boolean>;
  draft?: DriveDraft;
  edit: (draft?: DriveDraft) => void;
  labels: Map<string, string>;
  stale: boolean;
  football: boolean;
};
export default function DriveEditor({
  sheet,
  films,
  title,
  save,
  draft,
  edit,
  labels,
  stale,
  football,
}: Props) {
  const { t } = useLocale();
  const roster = useRoster();
  const [chosen, select] = useState(draft?.id ?? films[0].id);
  const film = films.find((f) => f.id === (draft?.id ?? chosen)) ?? films[0];
  const index = films.indexOf(film);
  const entry = sheet.plays.find((row) => row.film_id === film.id) ?? fresh(film.id);
  const previous = sheet.plays.find((row) => row.film_id === films[index - 1]?.id);
  const state = draft?.values ?? initial(sheet, entry);
  const update = (patch: Partial<Draft>) => {
    if (stale) return;
    edit({
      id: film.id,
      revision: draft?.revision ?? sheet.revision,
      scoring,
      values: { ...state, ...patch },
    });
  };
  const reset = () => edit();
  const receiver = film.player_links?.receiver;
  const player = receiver ? roster.get(film, receiver) : undefined;
  const [more, setMore] = useState(draft?.scoring ?? false);
  const recorded = hasScoring(sheet);
  const scoring = football || more || recorded;
  const available = football && !!player && eligible(film);
  const zone = number(state.zone, 0, 1000);
  const to_goal = number(state.to_goal, 0, 1000);
  const points = number(state.points, 0, 1000);
  const gain = number(state.gain, -1000, 1000);
  const staleTarget = !!state.target && (!available || state.target !== receiver);
  const invalid =
    stale ||
    staleTarget ||
    zone === undefined ||
    to_goal === undefined ||
    points === undefined ||
    gain === undefined;
  async function commit(advance: boolean) {
    if (invalid) return;
    const row: Entry = {
      film_id: film.id,
      drive: state.drive.trim(),
      outcome: state.outcome.trim(),
      to_goal,
      gain,
      points,
      target_id: state.target,
    };
    if (
      await save({
        ...sheet,
        red_zone: zone,
        plays: [...sheet.plays.filter((r) => r.film_id !== row.film_id), row],
      })
    ) {
      reset();
      if (advance && films[index + 1]) select(films[index + 1].id);
    }
  }
  return (
    <fieldset className="metricRules driveEditor">
      <legend>{t("Log a possession")}</legend>
      {!football && (
        <label className="confirmTarget">
          <input
            type="checkbox"
            checked={scoring}
            disabled={recorded || !!draft}
            onChange={(e) => setMore(e.target.checked)}
          />
          {t("Record field position and scoring")}
        </label>
      )}
      {scoring && (
        <p>
          {t(
            "Use a new label for each drive. Enter the distance to the goal before each play and the gain. On the final play add the outcome and points, including zero.",
          )}
        </p>
      )}
      <div className="metricLine">
        <label>
          {t("Source clip")}
          <select value={film.id} disabled={!!draft} onChange={(e) => select(e.target.value)}>
            {films.map((f, i) => (
              <option key={f.id} value={f.id}>
                {i + 1} · {title(f)}
              </option>
            ))}
          </select>
        </label>
        {scoring && roster.coach && (
          <label>
            {t("Red zone distance")}
            <input
              type="text"
              inputMode="numeric"
              readOnly={stale}
              value={state.zone}
              aria-invalid={zone === undefined}
              onChange={(e) => update({ zone: e.target.value })}
            />
          </label>
        )}
        <label>
          {t(football ? "Drive label" : "Possession label")}
          <input
            type="text"
            maxLength={60}
            readOnly={stale}
            value={state.drive}
            onChange={(e) => update({ drive: e.target.value })}
          />
        </label>
        {!stale && previous?.drive && !previous.outcome && previous.points === null && (
          <button
            type="button"
            className="secondary"
            onClick={() => update({ drive: previous.drive })}
          >
            {t(football ? "Same drive" : "Same possession")} · {previous.drive}
          </button>
        )}
      </div>
      {scoring && (
        <div className="metricLine">
          {numbers.map(({ key, label, min, max }) => (
            <label key={key}>
              {t(label)}
              <input
                type="text"
                inputMode={min < 0 ? "text" : "numeric"}
                readOnly={stale}
                value={state[key]}
                aria-invalid={number(state[key], min, max) === undefined}
                onChange={(e) => update({ [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            {t("Drive outcome")}
            <input
              type="text"
              maxLength={120}
              readOnly={stale}
              value={state.outcome}
              onChange={(e) => update({ outcome: e.target.value })}
            />
          </label>
        </div>
      )}
      {!stale &&
        football &&
        eligible(film) &&
        (available ? (
          <label className="confirmTarget">
            <input
              type="checkbox"
              checked={state.target === receiver}
              onChange={(e) => update({ target: e.target.checked ? player.id : null })}
            />
            {t("Confirmed intended receiver")} · {labels.get(player.id)} · {film.result}
          </label>
        ) : (
          <p>{t("Link the receiver to the roster in Play data before confirming a target.")}</p>
        ))}
      {!stale &&
        (staleTarget ? (
          <p role="alert">{t("The session changed. Refresh and check your entries.")}</p>
        ) : (
          invalid && (
            <p role="alert">{t("Use whole numbers from 0 to 1,000. Gain may be negative.")}</p>
          )
        ))}
      <div className="reportScopeLine">
        <button
          className="primary"
          type="button"
          disabled={invalid || !draft}
          onClick={() => void commit(false)}
        >
          {t(football ? "Save play" : "Save")}
        </button>
        <button
          className="secondary"
          type="button"
          disabled={invalid || !draft || index === films.length - 1}
          onClick={() => void commit(true)}
        >
          {t("Save and next")}
        </button>
        <button className="secondary" type="button" disabled={!draft} onClick={reset}>
          {t("Cancel")}
        </button>
      </div>
    </fieldset>
  );
}
