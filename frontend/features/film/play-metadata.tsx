"use client";
import { useConfirm } from "../../components/confirmation";
import PlayComments from "./play-comments";
import SegmentedChoice, {
  playChoices,
  type PlayChoiceField,
} from "../../components/segmented-choice";

import { useEffect, useRef, useState } from "react";
import { apiJson } from "../../lib/api-client";
import SearchableChoice from "../../components/searchable-choice";
import { offensivePass, passLabels, scoutLabels } from "../library/game-stats";
import {
  formatChoiceError,
  optionFields,
  usePlaybookOptions,
  type OptionField,
} from "../playbook/playbook-options";
import type { Film, ScoutData, PlayPreset } from "../../lib/types";
import { useLocale, type TranslationKey } from "../../lib/locale";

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
  compactPanel,
  commentDrafts,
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
  compactPanel?: "data" | "comments";
  commentDrafts: Map<string, string>;
}) {
  const { t, locale } = useLocale();
  const { options, add, remove, error: optionsError } = usePlaybookOptions(api);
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
  const [section, setTab] = useState<"General" | "Offense" | "Defense" | "Discussion" | "Details">(
    "General",
  );
  const tab =
    compactPanel === "comments"
      ? "Discussion"
      : compactPanel && section === "Discussion"
        ? "General"
        : section;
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
  function fixed(field: PlayChoiceField, label: TranslationKey, className?: string) {
    return (
      <SegmentedChoice
        label={t(label)}
        options={playChoices[field]}
        value={values[field] ?? ""}
        onChange={(next) => changeField(field, next)}
        className={className}
      />
    );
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

  const confirm = useConfirm(JSON.stringify([film.id, resetBlocked, saveState, remoteSaveFailed]));
  async function resetPlay() {
    if (
      disabled ||
      resetBlocked ||
      saving.current ||
      (draft && saveState !== "error" && !remoteSaveFailed)
    )
      return;
    if (
      !(await confirm(
        "Reset play statistics",
        locale === "de"
          ? `Alle Scouting-Statistiken für „${film.title}“ zurücksetzen?`
          : `Reset all scouting statistics for "${film.title}"?`,
      ))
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
    const suggestions = [...new Set([...defaults, ...existing, ...presetValues])].sort();
    return (
      <SearchableChoice
        key={key}
        label={t(label as TranslationKey)}
        name={key}
        value={value}
        options={suggestions}
        removableOptions={existing}
        onRemove={async (option) => {
          const item = options.find((entry) => entry.field === key && entry.value === option);
          if (
            item &&
            (await confirm(
              "Delete choice",
              locale === "de"
                ? `„${item.value}“ löschen? Bestehende Spielzugdaten bleiben unverändert.`
                : `Delete “${item.value}”? Existing play data will not change.`,
            ))
          )
            void remove(item.id);
        }}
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
      <>
        <section
          hidden={compactPanel === "comments"}
          className={`playMetadata${tab === "Discussion" ? " commentsSelected" : ""}`}
          aria-label={
            locale === "de"
              ? `Spielzuginformationen für ${film.title}`
              : `Play information for ${film.title}`
          }
        >
          {!focusedEntry && !compactPanel && (
            <div className="playLogTabs" role="tablist" aria-label={t("Play log sections")}>
              <button
                type="button"
                role="tab"
                aria-selected={tab !== "Discussion"}
                onClick={() => setTab("Details")}
              >
                {locale === "de" ? "Details" : "Details"}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "Discussion"}
                onClick={() => setTab("Discussion")}
              >
                {t("Discussion")}
              </button>
            </div>
          )}
          <div hidden={tab === "Discussion"}>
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
                          : film.scout[key] === "D"
                            ? "Defense"
                            : film.scout[key]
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
          </div>
        </section>
        {!focusedEntry && (
          <div className="playCommentsPanel" hidden={tab !== "Discussion"}>
            <PlayComments key={film.id} api={api} filmId={film.id} drafts={commentDrafts} />
          </div>
        )}
      </>
    );
  return (
    <>
      <form
        hidden={compactPanel === "comments"}
        className={`playMetadata${tab === "Discussion" ? " commentsSelected" : ""}`}
        onSubmit={(event) => event.preventDefault()}
        aria-label={
          locale === "de"
            ? `Spielzuginformationen für ${film.title}`
            : `Play information for ${film.title}`
        }
      >
        <div className="playLogHeader">
          <div className="playLogTabs" role="tablist" aria-label={t("Play log sections")}>
            {(
              [
                "General",
                "Offense",
                "Defense",
                ...(!focusedEntry && !compactPanel ? ["Discussion" as const] : []),
              ] as const
            ).map((name) => (
              <button
                type="button"
                role="tab"
                key={name}
                aria-selected={tab === name}
                aria-label={t(name)}
                title={t(name)}
                onClick={() => setTab(name)}
              >
                {name === "Offense" ? "O#" : name === "Defense" ? "D#" : t(name)}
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
        {tab !== "Discussion" && error && (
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
        {tab !== "Discussion" && optionsError && (
          <p role="alert">{formatChoiceError(optionsError, locale, t)}</p>
        )}
        <fieldset disabled={disabled} hidden={tab === "Discussion"}>
          <div className={`playLogSections${focusedEntry ? " detachedLogSections" : ""}`}>
            <section
              className={`playLogSection${tab === "General" ? " active" : ""}`}
              aria-label={t("General")}
            >
              <h3>{t("General")}</h3>
              <div className="playMetadataFields">
                {fixed("unit", "O/D", "unitToggle")}
                {fixed("down", "Down", "downToggle")}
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
                <label>
                  {t("Situation")}
                  <input
                    name="situation"
                    maxLength={120}
                    value={values.situation ?? ""}
                    onChange={(e) => changeField("situation", e.target.value)}
                  />
                </label>
                {fixed("line_to_gain", "Distance to", "distanceToggle")}
              </div>
            </section>
            <section
              className={`playLogSection${tab === "Offense" || (tab === "General" && values.unit === "O") ? " active" : ""}`}
              aria-label={t("Offense")}
            >
              <h3>{t("Offense")}</h3>
              <div className="playMetadataFields">
                {choice("formation")}
                {choice("motion")}
                {fixed("side", "Strong side")}
                {choice("offense_call")}
                {choice("modifier")}
                {choice("result")}
                {choice("quarterback")}
                {choice("receiver")}
                {choice("position")}
                {comment("comment")}
              </div>
              <p className="choiceHint">
                {t("Type a new choice and press Enter to add it to the playbook.")}
              </p>
            </section>
            <section
              className={`playLogSection${tab === "Defense" || (tab === "General" && values.unit === "D") ? " active" : ""}`}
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
      {!focusedEntry && (
        <div className="playCommentsPanel" hidden={tab !== "Discussion"}>
          <PlayComments key={film.id} api={api} filmId={film.id} drafts={commentDrafts} />
        </div>
      )}
    </>
  );
}
