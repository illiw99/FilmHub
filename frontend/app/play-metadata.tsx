"use client";
import { useEffect, useRef, useState } from "react";
import { apiJson } from "./api-client";
import SearchableChoice from "./searchable-choice";
import { offensivePass, passLabels, scoutLabels } from "./game-stats";
import {
  formatChoiceError,
  optionFields,
  usePlaybookOptions,
  type OptionField,
} from "./playbook-options";
import type { Film, ScoutData, PlayPreset } from "./types";
import { useLocale, type TranslationKey } from "./locale";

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
  onResetPendingChange,
  onSavingChange,
  resetBlocked,
  remoteSaveFailed,
  autosaveEnabled = true,
  focusedEntry = false,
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
  onResetPendingChange: (active: boolean) => void;
  onSavingChange: (active: boolean, failed?: boolean) => void;
  resetBlocked: boolean;
  remoteSaveFailed: boolean;
  autosaveEnabled?: boolean;
  focusedEntry?: boolean;
}) {
  const { t, locale } = useLocale();
  const { options, add, error: optionsError } = usePlaybookOptions(api);
  const [presets, setPresets] = useState<PlayPreset[]>([]);
  useEffect(() => {
    let active = true;
    apiJson<PlayPreset[]>(`${api}/api/playbook`)
      .then((items) => {
        if (active) setPresets(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [api]);
  const saved = playDraft(film);
  const values = { ...saved, ...draft };
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [retryCount, setRetryCount] = useState(0);
  const [resetFailed, setResetFailed] = useState(false);
  const displaySaveState =
    resetBlocked || (!autosaveEnabled && draft && !remoteSaveFailed)
      ? "saving"
      : !autosaveEnabled && remoteSaveFailed && draft
        ? "error"
        : saveState;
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
    onSavingChange(true);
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
      setError(e instanceof Error ? e.message : t("Could not save play information."));
    } finally {
      saving.current = false;
      onSavingChange(false, !succeeded && !controller.signal.aborted);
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

  async function resetPlay() {
    if (
      disabled ||
      resetBlocked ||
      saving.current ||
      (draft && saveState !== "error" && !remoteSaveFailed)
    )
      return;
    if (
      !window.confirm(
        locale === "de"
          ? `Alle Scouting-Statistiken für „${film.title}“ zurücksetzen?`
          : `Reset all scouting statistics for "${film.title}"?`,
      )
    )
      return;
    saving.current = true;
    setSaveState("saving");
    setError("");
    setResetFailed(false);
    onBusyChange(true);
    onResetPendingChange(true);
    const isCurrentWrite = beginSave();
    try {
      const updated = await apiJson<Film>(`${api}/api/films/${film.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          down: null,
          distance: null,
          pass_outcome: null,
          formation: "",
          offense_call: "",
          defense_call: "",
          result: "",
          comment: "",
          scout: Object.fromEntries(Object.keys(scoutLabels).map((field) => [field, ""])),
        }),
      });
      if (!isCurrentWrite()) return;
      latestDraft.current = undefined;
      onDraftChange(undefined);
      onSaved(updated, false);
      setSaveState("saved");
    } catch (e) {
      if (!isCurrentWrite()) return;
      setSaveState("error");
      setResetFailed(true);
      setError(e instanceof Error ? e.message : t("Could not reset play statistics."));
    } finally {
      saving.current = false;
      onBusyChange(false);
      onResetPendingChange(false);
    }
  }
  function choice(key: OptionField) {
    const label = optionFields.find(([field]) => field === key)![1];
    const value = values[key] ?? "";
    const existing = options.filter((option) => option.field === key).map((option) => option.value);
    const presetValues = presets
      .filter((preset) => {
        if (key === "offense_call" && values.formation)
          return preset.fields.formation === values.formation;
        if (key === "blitz" && values.alignment)
          return preset.fields.alignment === values.alignment;
        if (key === "assignment" && values.alignment)
          return (
            preset.fields.alignment === values.alignment &&
            (!values.blitz || preset.fields.blitz === values.blitz)
          );
        return true;
      })
      .map((preset) => preset.fields[key])
      .filter(Boolean);
    const defaults =
      key === "result"
        ? ["Catch", "Catch FD", "TD", "Good", "Run", "Inc", "Drop", "Spike", "Sack", "Foul", "Pick"]
        : [];
    const suggestions = [
      ...new Set([
        ...defaults,
        ...existing,
        ...presetValues,
        ...films
          .filter(
            (item) =>
              item.id !== film.id &&
              (key !== "offense_call" || !values.formation || item.formation === values.formation),
          )
          .map((item) =>
            key === "formation" || key === "offense_call" || key === "result"
              ? item[key]
              : item.scout?.[key],
          )
          .filter((item): item is string => Boolean(item)),
      ]),
    ].sort();
    return (
      <SearchableChoice
        key={key}
        label={t(label as TranslationKey)}
        name={key}
        value={value}
        options={suggestions}
        onChange={(next) => changeField(key, next)}
        onCreate={(next) => void add(key, next)}
        onSelect={(next, viaEnter) => {
          changeField(key, next);
          if (
            viaEnter &&
            next.toLowerCase() === value.trim().toLowerCase() &&
            !existing.some((item) => item.toLowerCase() === next.toLowerCase())
          )
            void add(key, next);
        }}
      />
    );
  }
  function comment(key: "comment" | "defense_note") {
    return (
      <label className="playCommentField">
        {t("Comment")}
        <textarea
          name={key}
          rows={1}
          maxLength={4000}
          value={values[key] ?? ""}
          onChange={(event) => changeField(key, event.target.value)}
        />
      </label>
    );
  }
  const effectivePass = offensivePass(film);
  if (!canEdit)
    return (
      <section
        className="playMetadata"
        aria-label={
          locale === "de"
            ? `Spielzuginformationen für ${film.title}`
            : `Play information for ${film.title}`
        }
      >
        <h3>
          {locale === "de" ? "Spielzuginformationen" : "Play information"} · {film.title}
        </h3>
        <dl className="playMetadataFields">
          <div>
            <dt>{t("Down & Distance")}</dt>
            <dd>
              {film.down === 0 ? "PAT" : (film.down ?? "—")} &amp; {film.distance ?? "—"}
            </dd>
          </div>
          <div>
            <dt>{t("Offensive pass")}</dt>
            <dd>
              {effectivePass ? t(passLabels[effectivePass] as TranslationKey) : t("Unlogged")}
            </dd>
          </div>
          {(Object.keys(scoutLabels) as (keyof ScoutData)[])
            .filter((key) => film.scout?.[key])
            .map((key) => (
              <div key={key}>
                <dt>{t(scoutLabels[key] as TranslationKey)}</dt>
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
              <dt>{t(label)}</dt>
              <dd>{film[key] || "—"}</dd>
            </div>
          ))}
          <div>
            <dt>{t("Tags")}</dt>
            <dd>{film.tags.join(", ") || "—"}</dd>
          </div>
          <div className="playCommentField">
            <dt>{t("Comment")}</dt>
            <dd>{film.comment || "—"}</dd>
          </div>
        </dl>
      </section>
    );
  return (
    <form
      className="playMetadata"
      onSubmit={(event) => event.preventDefault()}
      aria-label={
        locale === "de"
          ? `Spielzuginformationen für ${film.title}`
          : `Play information for ${film.title}`
      }
    >
      <div className="playLogHeader">
        <div className="playLogTabs" role="tablist" aria-label={t("Play log sections")}>
          {(["General", "Offense", "Defense"] as const).map((name) => (
            <button
              type="button"
              role="tab"
              key={name}
              aria-selected={tab === name}
              onClick={() => setTab(name)}
            >
              {t(name)}
            </button>
          ))}
        </div>
        {onOpenEntry && (
          <button
            type="button"
            className="playEntryButton"
            onClick={onOpenEntry}
            aria-label={t("Open entry window")}
            title={t("Open entry window")}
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
            onClick={() => (resetFailed ? void resetPlay() : setRetryCount((count) => count + 1))}
          >
            {t("Retry")}
          </button>
        </p>
      )}
      {optionsError && <p role="alert">{formatChoiceError(optionsError, locale, t)}</p>}
      <fieldset disabled={disabled}>
        <div className={`playLogSections${focusedEntry ? " detachedLogSections" : ""}`}>
          <section
            className={`playLogSection${tab === "General" ? " active" : ""}`}
            aria-label={t("General")}
          >
            <h3>{t("General")}</h3>
            <div className="playMetadataFields">
              <label>
                {t("Situation")}
                <input
                  name="situation"
                  maxLength={120}
                  value={values.situation ?? ""}
                  onChange={(e) => changeField("situation", e.target.value)}
                />
              </label>
              <div className="playToggleField unitToggle">
                <span>O/D</span>
                <div role="group" aria-label="O/D" className="playToggle">
                  {[
                    ["O", "Offense"],
                    ["D", "Defense"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={values.unit === value}
                      onClick={() => changeField("unit", values.unit === value ? "" : value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="playToggleField downToggle">
                <span>{t("Down")}</span>
                <div role="group" aria-label={t("Down")} className="playToggle">
                  {(["1st", "2nd", "3rd", "4th", "PAT"] as const).map((label, index) => {
                    const value = index === 4 ? "0" : String(index + 1);
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={values.down === value}
                        onClick={() => changeField("down", values.down === value ? "" : value)}
                      >
                        {label === "PAT" ? label : t(label)}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label>
                {t("Distance")}
                <input
                  name="distance"
                  type="number"
                  min="0"
                  max="2147483647"
                  step="1"
                  value={values.distance}
                  onChange={(e) => changeField("distance", e.target.value)}
                />
              </label>
              <div className="playToggleField distanceToggle">
                <span>{t("Distance to")}</span>
                <div role="group" aria-label={t("Distance to")} className="playToggle">
                  {[
                    ["FD", "First down"],
                    ["GL", "Goal"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={values.line_to_gain === value}
                      onClick={() =>
                        changeField("line_to_gain", values.line_to_gain === value ? "" : value)
                      }
                    >
                      {t(label as TranslationKey)}
                    </button>
                  ))}
                </div>
                {values.line_to_gain && !["GL", "FD"].includes(values.line_to_gain) && (
                  <span>
                    {t("Current value")}: {values.line_to_gain}
                  </span>
                )}
              </div>
            </div>
          </section>
          <section
            className={`playLogSection${tab === "Offense" ? " active" : ""}`}
            aria-label={t("Offense")}
          >
            <h3>{t("Offense")}</h3>
            <div className="playMetadataFields">
              {choice("formation")}
              {choice("motion")}
              <div className="playToggleField">
                <span>{t("Strong side")}</span>
                <div role="group" aria-label={t("Strong side")} className="playToggle">
                  {["Left", "Right"].map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={values.side === value}
                      onClick={() => changeField("side", values.side === value ? "" : value)}
                    >
                      {t(value as "Left" | "Right")}
                    </button>
                  ))}
                </div>
              </div>
              {choice("offense_call")}
              {choice("modifier")}
              {choice("result")}
              {choice("receiver")}
              {choice("position")}
              {comment("comment")}
            </div>
            <p className="choiceHint">
              {t("Type a new choice and press Enter to add it to the playbook.")}
            </p>
          </section>
          <section
            className={`playLogSection${tab === "Defense" ? " active" : ""}`}
            aria-label={t("Defense")}
          >
            <h3>{t("Defense")}</h3>
            <div className="playMetadataFields">
              {choice("alignment")}
              {choice("blitz")}
              {choice("assignment")}
              {comment("defense_note")}
            </div>
            <p className="choiceHint">
              {t("Type a new choice and press Enter to add it to the playbook.")}
            </p>
          </section>
        </div>
        <div className="playMetadataActions">
          <span
            className={`draftLabel saveIndicator ${displaySaveState}`}
            role="status"
            title={t(
              displaySaveState === "saving"
                ? "Saving…"
                : displaySaveState === "error"
                  ? "Not saved"
                  : "Saved",
            )}
          >
            <span className="srOnly">
              {t(
                displaySaveState === "saving"
                  ? "Saving…"
                  : displaySaveState === "error"
                    ? "Not saved"
                    : "Saved",
              )}
            </span>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {displaySaveState === "saved" ? (
                <path d="m5 12 4 4L19 6" />
              ) : displaySaveState === "error" ? (
                <>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v6m0 4h.01" />
                </>
              ) : (
                <path d="M20 12a8 8 0 1 1-3-6.25" />
              )}
            </svg>
          </span>
          <button
            className="resetPlayButton"
            type="button"
            aria-label={t("Reset play statistics")}
            title={t("Reset play statistics")}
            disabled={
              disabled ||
              resetBlocked ||
              saveState === "saving" ||
              Boolean(draft && saveState !== "error" && !remoteSaveFailed)
            }
            onClick={() => void resetPlay()}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 4v5h5" />
              <path d="M5 9a8 8 0 1 1-1 5" />
            </svg>
          </button>
        </div>
      </fieldset>
    </form>
  );
}
