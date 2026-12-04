"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiJson } from "./api-client";
import { offensivePass, passLabels, scoutLabels } from "./game-stats";
import Playbook from "./playbook";
import type { Film, ScoutData } from "./types";

const callFields = [
  ["formation", "Formation"],
  ["offense_call", "O# Call"],
  ["defense_call", "D# Call"],
  ["result", "Result"],
] as const;

type LoggedFields = Record<
  | "down"
  | "pass_outcome"
  | "distance"
  | "formation"
  | "offense_call"
  | "defense_call"
  | "result"
  | "tags"
  | "comment",
  string
> &
  ScoutData;
export type PlayDraft = Partial<LoggedFields>;
function playDraft(film: Film): LoggedFields {
  return {
    ...film.scout,
    down: String(film.down ?? ""),
    pass_outcome: film.pass_outcome ?? "",
    distance: String(film.distance ?? ""),
    formation: film.formation,
    offense_call: film.offense_call,
    defense_call: film.defense_call,
    result: film.result,
    tags: film.tags.filter((tag) => tag.toLowerCase() !== "review").join(", "),
    comment: film.comment,
  };
}

export default function PlayMetadata({
  api,
  film,
  films,
  canEdit = false,
  disabled,
  draft,
  onDraftChange,
  onBusyChange,
  onSaved,
  onOpenEntry,
  beginSave,
  currentDraft,
  hasNext,
  autosaveEnabled = true,
}: {
  api: string;
  film: Film;
  films: Film[];
  canEdit?: boolean;
  disabled: boolean;
  draft?: PlayDraft;
  onDraftChange: (draft: PlayDraft | undefined) => void;
  onBusyChange: (busy: boolean) => void;
  onSaved: (film: Film, advance: boolean) => void;
  beginSave: () => () => boolean;
  currentDraft: () => PlayDraft | undefined;
  onOpenEntry?: () => void;
  hasNext: boolean;
  autosaveEnabled?: boolean;
}) {
  const saved = playDraft(film);
  const values = { ...saved, ...draft };
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [retryCount, setRetryCount] = useState(0);
  const [tab, setTab] = useState<"General" | "Offense" | "Defense">("General");
  const latestDraft = useRef(draft);
  const saving = useRef(false);
  const pendingAdvance = useRef(false);
  const abortPending = useRef<AbortController | null>(null);
  const persistRef = useRef<((snapshot: PlayDraft) => void) | null>(null);
  const autosaveEnabledRef = useRef(autosaveEnabled);
  autosaveEnabledRef.current = autosaveEnabled;
  latestDraft.current = draft;
  function changeField(key: keyof PlayDraft, value: string) {
    const next = { ...draft };
    if (value === (saved[key] ?? "") && !saving.current) delete next[key];
    else next[key] = value;
    latestDraft.current = Object.keys(next).length ? next : undefined;
    onDraftChange(latestDraft.current);
    setSaveState(latestDraft.current || saving.current ? "saving" : "saved");
  }
  function changeFields(fields: Record<string, string>) {
    const next = { ...draft };
    for (const [rawKey, value] of Object.entries(fields)) {
      const key = rawKey as keyof PlayDraft;
      if (value === (saved[key] ?? "") && !saving.current) delete next[key];
      else next[key] = value;
    }
    latestDraft.current = Object.keys(next).length ? next : undefined;
    onDraftChange(latestDraft.current);
    setSaveState(latestDraft.current || saving.current ? "saving" : "saved");
  }
  function toFields(snapshot: PlayDraft) {
    const fields: Record<string, unknown> = {};
    const scout: ScoutData = {};
    for (const [key, raw] of Object.entries(snapshot)) {
      const value = raw.trim();
      if (key in scoutLabels) scout[key as keyof ScoutData] = value;
      else if (key === "down" || key === "distance") fields[key] = value ? Number(value) : null;
      else if (key === "pass_outcome") fields[key] = value || null;
      else if (key === "tags")
        fields.tags = [
          ...value
            .split(",")
            .map((tag) => tag.trim())
            .filter((tag) => tag && tag.toLowerCase() !== "review"),
          ...film.tags.filter((tag) => tag.toLowerCase() === "review"),
        ];
      else fields[key] = value;
    }
    if (Object.keys(scout).length) fields.scout = scout;
    return fields;
  }
  async function persist(snapshot: PlayDraft, advance: boolean, explicit = false) {
    if (saving.current) {
      pendingAdvance.current = pendingAdvance.current || advance;
      return;
    }
    const isCurrentWrite = beginSave();
    saving.current = true;
    setSaveState("saving");
    const controller = new AbortController();
    abortPending.current = controller;
    let succeeded = false;
    if (explicit) onBusyChange(true);
    setError("");
    try {
      const updated = await apiJson<Film>(`${api}/api/films/${film.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toFields(snapshot)),
        signal: controller.signal,
      });
      if (!isCurrentWrite()) return;
      succeeded = true;
      const stillCurrent = JSON.stringify(currentDraft()) === JSON.stringify(snapshot);
      onSaved(updated, stillCurrent && advance);
      if (stillCurrent) {
        latestDraft.current = undefined;
        onDraftChange(undefined);
      }
      setSaveState("saved");
    } catch (e) {
      if (controller.signal.aborted || !isCurrentWrite()) return;
      setSaveState("error");
      setError(e instanceof Error ? e.message : "Could not save play information.");
    } finally {
      saving.current = false;
      if (abortPending.current === controller) abortPending.current = null;
      if (explicit) onBusyChange(false);
      if (!succeeded) pendingAdvance.current = false;
      if (
        pendingAdvance.current &&
        succeeded &&
        JSON.stringify(latestDraft.current) === JSON.stringify(snapshot)
      ) {
        pendingAdvance.current = false;
        onSaved(film, true);
      }
      if (
        isCurrentWrite() &&
        !controller.signal.aborted &&
        JSON.stringify(latestDraft.current) !== JSON.stringify(snapshot) &&
        latestDraft.current
      )
        persistRef.current?.({ ...latestDraft.current });
    }
  }
  persistRef.current = (snapshot) => {
    void persist(snapshot, false);
  };
  useEffect(
    () => () => {
      const snapshot = latestDraft.current;
      if (autosaveEnabledRef.current && snapshot && Object.keys(snapshot).length)
        persistRef.current?.({ ...snapshot });
    },
    [],
  );
  useEffect(() => {
    if (!canEdit || !autosaveEnabled || !draft || !Object.keys(draft).length) return;
    const snapshot = { ...draft };
    const timer = window.setTimeout(() => {
      persistRef.current?.(snapshot);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [api, autosaveEnabled, canEdit, draft, film.id, retryCount]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || disabled) return;
    const advance =
      ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "next";
    if (saving.current) {
      pendingAdvance.current = pendingAdvance.current || advance;
      return;
    }
    if (!draft) {
      onSaved(film, advance);
      return;
    }
    await persist({ ...draft }, advance, true);
  }
  function callInput([key, label]: (typeof callFields)[number]) {
    return (
      <label key={key}>
        {label}
        <input
          name={key}
          maxLength={120}
          onChange={(event) => changeField(key, event.target.value)}
          value={values[key]}
          list={`play-${key}-suggestions`}
        />
        <datalist id={`play-${key}-suggestions`}>
          {[...new Set(films.map((item) => item[key]).filter(Boolean))].sort().map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
      </label>
    );
  }
  function scoutInput(key: keyof ScoutData) {
    const options =
      key === "unit"
        ? [
            ["O", "Offense"],
            ["D", "Defense"],
          ]
        : key === "side"
          ? [
              ["Left", "Left"],
              ["Right", "Right"],
            ]
          : undefined;
    const props = {
      name: key,
      value: values[key] ?? "",
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
      ) => changeField(key, e.target.value),
    };
    const suggestions = [...new Set(films.map((item) => item.scout?.[key]).filter(Boolean))].sort();
    return (
      <label key={key}>
        {scoutLabels[key]}
        {options ? (
          <select {...props}>
            <option value="">Unlogged</option>
            {options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : key === "defense_note" ? (
          <textarea {...props} maxLength={4000} rows={1} />
        ) : (
          <>
            <input {...props} maxLength={120} list={`scout-${key}-suggestions`} />
            <datalist id={`scout-${key}-suggestions`}>
              {suggestions.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </>
        )}
      </label>
    );
  }
  const effectivePass = offensivePass(film);
  if (!canEdit)
    return (
      <section className="playMetadata" aria-label={`Play information for ${film.title}`}>
        <h3>Play information · {film.title}</h3>
        <dl className="playMetadataFields">
          <div>
            <dt>Down &amp; Distance</dt>
            <dd>
              {film.down === 0 ? "PAT" : (film.down ?? "—")} &amp; {film.distance ?? "—"}
            </dd>
          </div>
          <div>
            <dt>Offensive pass</dt>
            <dd>{effectivePass ? passLabels[effectivePass] : "Unlogged"}</dd>
          </div>
          {(Object.keys(scoutLabels) as (keyof ScoutData)[])
            .filter((key) => film.scout?.[key])
            .map((key) => (
              <div key={key}>
                <dt>{scoutLabels[key]}</dt>
                <dd>
                  {key === "unit"
                    ? film.scout[key] === "O"
                      ? "Offense"
                      : "Defense"
                    : film.scout[key]}
                </dd>
              </div>
            ))}
          {callFields.map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{film[key] || "—"}</dd>
            </div>
          ))}
          <div>
            <dt>Tags</dt>
            <dd>{film.tags.join(", ") || "—"}</dd>
          </div>
          <div className="playCommentField">
            <dt>Comment</dt>
            <dd>{film.comment || "—"}</dd>
          </div>
        </dl>
      </section>
    );
  return (
    <form
      className="playMetadata"
      onSubmit={save}
      onReset={(event) => {
        event.preventDefault();
        abortPending.current?.abort();
        setError("");
        latestDraft.current = undefined;
        onDraftChange(undefined);
      }}
      aria-label={`Play information for ${film.title}`}
    >
      <div className="playLogHeader">
        <div className="playLogTabs" role="tablist" aria-label="Play log sections">
          {(["General", "Offense", "Defense"] as const).map((name) => (
            <button
              type="button"
              role="tab"
              key={name}
              aria-selected={tab === name}
              onClick={() => setTab(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {onOpenEntry && (
          <button
            type="button"
            className="playEntryButton"
            onClick={onOpenEntry}
            aria-label="Open entry window"
            title="Open entry window"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M13 5h6v6M19 5l-9 9" />
              <path d="M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
            </svg>
          </button>
        )}
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
          <button
            type="button"
            className="secondary"
            onClick={() => setRetryCount((count) => count + 1)}
          >
            Retry
          </button>
        </p>
      )}
      <fieldset disabled={disabled}>
        {tab === "General" && (
          <div className="playMetadataFields">
            {scoutInput("unit")}
            <label>
              Down
              <select
                name="down"
                onChange={(event) => changeField("down", event.target.value)}
                value={values.down}
              >
                <option value="">—</option>
                {[1, 2, 3, 4].map((down) => (
                  <option key={down} value={down}>
                    {down}
                  </option>
                ))}
                <option value={0}>PAT</option>
              </select>
            </label>
            {callFields.filter(([key]) => key === "result").map(callInput)}
            <label>
              Distance (yards)
              <input
                name="distance"
                type="number"
                min="0"
                max="2147483647"
                step="1"
                onChange={(event) => changeField("distance", event.target.value)}
                value={values.distance}
              />
            </label>
            <label>
              Offensive pass
              <select
                name="pass_outcome"
                value={values.pass_outcome}
                onChange={(e) => changeField("pass_outcome", e.target.value)}
              >
                <option value="">Use logged result</option>
                {Object.entries(passLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {(["situation", "distance_band", "line_to_gain", "side"] as const).map(scoutInput)}
            <label>
              Tags
              <input
                name="tags"
                title="Comma-separated; up to 20 tags, 40 characters each. Use the star to manage the Review tag."
                placeholder="Comma-separated"
                onChange={(event) => changeField("tags", event.target.value)}
                value={values.tags}
              />
            </label>
            <label className="playCommentField">
              Comment
              <textarea
                name="comment"
                rows={1}
                maxLength={4000}
                onChange={(event) => changeField("comment", event.target.value)}
                value={values.comment}
              />
            </label>
          </div>
        )}
        {tab === "Offense" && (
          <>
            <Playbook
              api={api}
              film={film}
              canEdit={canEdit}
              values={values}
              onApply={changeFields}
              unit="O"
            />
            <div className="playMetadataFields">
              {(["modifier", "receiver", "position"] as const).map(scoutInput)}
            </div>
          </>
        )}
        {tab === "Defense" && (
          <>
            <Playbook
              api={api}
              film={film}
              canEdit={canEdit}
              values={values}
              onApply={changeFields}
              unit="D"
            />
            <div className="playMetadataFields">
              {scoutInput("blitz")}
              {scoutInput("defense_note")}
            </div>
          </>
        )}
        <div className="playMetadataActions">
          <span className="draftLabel" role="status">
            {saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved" : "Saved"}
          </span>
          <button className="primary" type="submit" value="next" disabled={!hasNext}>
            Save and next
          </button>
          <button className="secondary" type="reset">
            Reset changes
          </button>
        </div>
      </fieldset>
    </form>
  );
}
