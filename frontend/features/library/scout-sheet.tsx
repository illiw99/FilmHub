"use client";

import {
  TeamFieldControl,
  customKey,
  fieldKey,
  fieldId,
  patchCustom,
  useFields,
  type CustomKey,
} from "../studio/fields";
import BreakdownTools from "../studio/breakdown-tools";
import "../studio/breakdown-tools.css";
import { LinkedName } from "../studio/roster";
import { AddToPlaylist, useTeaching } from "../studio/teaching";
import ActionIcon from "../../components/action-icon";
import { EmptyState } from "../../components/content-state";
import { ReportHelp, revealReportControl } from "./report-tools";
import SegmentedChoice, { playChoices, isPlayChoice } from "../../components/segmented-choice";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiJson, ApiResponseError, ApiResponseFallbackError } from "../../lib/api-client";
import { resultChoices, resultPatch } from "./play-result";
import type { WorkbookGroup } from "./film-navigation";
import { scoutLabels } from "./scout-labels";
import { useClipNames, useSessionLabels } from "./session-labels";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Film, Game, ScoutData } from "../../lib/types";
import "../../app/scout-sheet.css";

type EditableField =
  | "down"
  | "distance"
  | "formation"
  | "offense_call"
  | "defense_call"
  | "result"
  | "tags"
  | "comment"
  | keyof ScoutData;
type RowError =
  | string
  | ApiResponseFallbackError
  | { kind: "number"; field: EditableField }
  | { kind: "length"; field: EditableField; limit: number };
type DraftField = EditableField | CustomKey;
export type ScoutRowDrafts = Record<string, Partial<Record<DraftField, string>>>;
export type ScoutDraftStore = {
  drafts: Record<string, ScoutRowDrafts>;
  pending: ReadonlySet<string>;
  start: (id: string) => boolean;
  finish: (id: string) => void;
  update: (gameId: string, change: (rows: ScoutRowDrafts) => ScoutRowDrafts) => void;
};

export function useScoutDraftStore(identityKey: string): ScoutDraftStore {
  const [state, setState] = useState({ identityKey, drafts: {} as Record<string, ScoutRowDrafts> });
  const locks = useMemo(() => new Set<string>(), [identityKey]);
  const [, refreshLocks] = useState(0);
  const drafts = state.identityKey === identityKey ? state.drafts : {};
  useEffect(() => {
    if (state.identityKey !== identityKey) setState({ identityKey, drafts: {} });
  }, [identityKey, state.identityKey]);
  useEffect(() => {
    if (!Object.values(drafts).some((gameDrafts) => Object.keys(gameDrafts).length)) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [drafts]);
  return {
    drafts,
    pending: locks,
    start: (id) => {
      if (locks.has(id)) return false;
      locks.add(id);
      refreshLocks((n) => n + 1);
      return true;
    },
    finish: (id) => {
      locks.delete(id);
      refreshLocks((n) => n + 1);
    },
    update: (gameId, change) =>
      setState((current) => {
        if (current.identityKey !== identityKey) return current;
        const next = { ...current.drafts };
        const rows = change(next[gameId] ?? {});
        if (Object.keys(rows).length) next[gameId] = rows;
        else delete next[gameId];
        return { ...current, drafts: next };
      }),
  };
}

type Props = {
  workbookGroup: WorkbookGroup;
  onGroup: (group: WorkbookGroup) => void;
  films: Film[];
  api: string;
  onUpdated: (films: Film[]) => void;
  onSelect: (id: string, resolveDraft?: boolean) => void;
  canEdit: boolean;
  canUpload: boolean;
  draftStore: ScoutDraftStore;
} & (
  | { gameId: string; pendingPlayIds: ReadonlySet<string>; games?: never; allFilms?: never }
  | { gameId?: never; pendingPlayIds?: never; games: Game[]; allFilms: Film[] }
);
const footballColumns: { label: WorkbookGroup; fields: EditableField[] }[] = [
  { label: "Overview", fields: ["unit", "down", "formation", "offense_call", "result"] },
  {
    label: "Situation",
    fields: [
      "down",
      "distance",
      "situation",
      "distance_band",
      "line_to_gain",
      "defense_call",
      "coverage",
    ],
  },
  {
    label: "Offense",
    fields: [
      "unit",
      "formation",
      "motion",
      "offense_call",
      "side",
      "modifier",
      "quarterback",
      "receiver",
      "position",
      "result",
    ],
  },
  {
    label: "Defense",
    fields: ["alignment", "blitz", "assignment", "result", "defense_note"],
  },
  { label: "Outcome", fields: ["result", "tags", "comment"] },
];
const genericColumns: typeof footballColumns = [{ label: "Overview", fields: ["tags", "comment"] }];
const labels: Record<EditableField, string> = {
  down: "Down",
  distance: "Distance",
  formation: "Formation",
  offense_call: "O# Call",
  defense_call: "D# Call",
  result: "Result",
  tags: "Tags",
  comment: "Comment",
  ...scoutLabels,
  alignment: "Alignment",
  defense_note: "Comment",
};
function read(film: Film, field: DraftField): string {
  if (customKey(field)) return String(film.custom_fields?.[fieldId(field)] ?? "");
  if (field in scoutLabels) return film.scout?.[field as keyof ScoutData] ?? "";
  if (field === "down" || field === "distance")
    return film[field] === null ? "" : String(film[field]);
  if (field === "tags") return film.tags.join(", ");
  if (field === "comment") return film.comment;
  if (
    field === "formation" ||
    field === "offense_call" ||
    field === "defense_call" ||
    field === "result"
  )
    return film[field];
  return "";
}
function patchValue(film: Film, field: EditableField, raw: string): Record<string, unknown> {
  if (field === "down" || field === "distance")
    return { [field]: raw.trim() === "" ? null : Number(raw) };
  if (field === "result") return resultPatch(film, raw);
  if (field === "tags")
    return {
      tags: raw
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    };
  return { [field]: raw.trim() };
}
export default function ScoutSheet({
  workbookGroup,
  onGroup,
  films,
  api,
  onUpdated,
  onSelect,
  gameId,
  pendingPlayIds,
  draftStore,
  canEdit,
  canUpload,
  games,
  allFilms,
}: Props) {
  const { t, locale } = useLocale();
  const canTeach = useTeaching()?.edit;
  const canPick = canTeach || (canEdit && !!gameId);
  const pickLabel = t(canTeach ? "Select for playlist" : "Select for review");
  const [picked, setPicked] = useState<string[]>([]);
  const marked = films.filter((f) => picked.includes(f.id));
  // Cross-session rows share the session workbook's draft and save lock. A
  // filter can hide a row while its debounce is still pending.
  const { fields, profile, profileFor, terms } = useFields();
  const columns = profile.football ? footballColumns : genericColumns;
  const teamFields = !profile.football || workbookGroup === "Overview" ? fields : [];
  const source = allFilms ?? films;
  const clipTitle = useClipNames(source, terms.singular);
  const byId = useMemo(() => new Map(source.map((film) => [film.id, film])), [source]);
  const latestFilms = useRef(byId);
  latestFilms.current = byId;
  const { names: sessionNames } = useSessionLabels(games);
  const drafts = useMemo(() => {
    if (!canEdit) return {};
    if (gameId !== undefined) return draftStore.drafts[gameId] ?? {};
    const rows: ScoutRowDrafts = {};
    for (const session of Object.values(draftStore.drafts)) Object.assign(rows, session);
    return rows;
  }, [gameId, draftStore.drafts, canEdit]);
  const latestGridDrafts = useRef(drafts);
  latestGridDrafts.current = drafts;
  const saveRef = useRef<(film: Film) => void>(() => {});
  const blockedRows = useRef(new Set<string>());
  const requests = useRef(new Map<string, AbortController>());
  const [errors, setErrors] = useState<Record<string, RowError>>({});
  const [failedRows, setFailedRows] = useState<ReadonlySet<string>>(() => new Set());
  const [saveRevision, setSaveRevision] = useState(0);
  const saving = draftStore.pending;
  const tableView = useRef<HTMLDivElement>(null);
  const group = columns.find((column) => column.label === workbookGroup) ?? columns[0];
  useEffect(() => {
    if (tableView.current) tableView.current.scrollLeft = 0;
  }, [group]);
  const suggestions = useMemo(() => {
    const result: Partial<Record<EditableField, string[]>> = {};
    for (const column of columns)
      for (const field of column.fields) {
        if (result[field]) continue;
        const existing = films.map((film) => read(film, field).trim()).filter(Boolean);
        result[field] = [
          ...new Set(field === "result" ? [...resultChoices, ...existing] : existing),
        ].sort();
      }
    return result;
  }, [films, columns]);
  const dirtyCount = Object.values(drafts).reduce(
    (sum, draft) => sum + Object.keys(draft).length,
    0,
  );
  const saveLabel = dirtyCount
    ? locale === "de"
      ? `${dirtyCount} ungespeicherte${dirtyCount === 1 ? "s Feld" : " Felder"}`
      : `${dirtyCount} unsaved field${dirtyCount === 1 ? "" : "s"}`
    : t("All changes saved");
  const saveFailed = Object.values(errors).some(Boolean);
  const retryable = source.filter(
    (film) => failedRows.has(film.id) && drafts[film.id] && !saving.has(film.id),
  );
  function clearFailure(id: string) {
    setFailedRows((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }
  function formatError(message: RowError) {
    if (message instanceof ApiResponseFallbackError)
      return locale === "de"
        ? `Anfrage fehlgeschlagen (${message.status}). Bitte versuche es erneut.`
        : message.message;
    if (typeof message !== "string") {
      const { field } = message;
      const label = t(labels[field] as TranslationKey);
      if (message.kind === "number") {
        const maximum = field === "down" ? 4 : 2147483647;
        return locale === "de"
          ? `${label} muss eine ganze Zahl zwischen 0 und ${maximum.toLocaleString("de-DE")} sein.`
          : `${label} must be a whole number from ${field === "down" ? "0 to 4" : "0 to 2,147,483,647"}.`;
      }
      return locale === "de"
        ? `${label} darf höchstens ${message.limit} Zeichen enthalten.`
        : `${label} must be ${message.limit} characters or fewer.`;
    }
    if (message === "At most 20 tags are allowed." || message === "Could not save this clip.")
      return t(message);
    return message;
  }
  function value(film: Film, field: DraftField) {
    return drafts[film.id]?.[field] ?? read(film, field);
  }
  function change(film: Film, field: DraftField, raw: string) {
    if (!canEdit) return;
    blockedRows.current.delete(film.id);
    clearFailure(film.id);
    draftStore.update(film.game_id ?? "", (rows) => {
      const row = { ...rows[film.id] };
      if (raw === read(film, field)) delete row[field];
      else row[field] = raw;
      const next = { ...rows, [film.id]: row };
      if (!Object.keys(row).length) delete next[film.id];
      return next;
    });
    setErrors((all) => ({ ...all, [film.id]: "" }));
  }
  async function save(film: Film) {
    const draft = drafts[film.id];
    if (
      !canEdit ||
      film.status === "deleting" ||
      !draft ||
      saving.has(film.id) ||
      blockedRows.current.has(film.id)
    )
      return;
    const patch: Record<string, unknown> = {};
    for (const [field, raw] of Object.entries(draft) as [DraftField, string][]) {
      if (customKey(field)) {
        if (!patchCustom(patch, field, raw, fields)) {
          setErrors((all) => ({
            ...all,
            [film.id]: t("Enter a valid number or clear the field."),
          }));
          blockedRows.current.add(film.id);
          return;
        }
        continue;
      }
      if (
        (field === "down" || field === "distance") &&
        raw.trim() &&
        (!/^\d+$/.test(raw.trim()) || Number(raw) > (field === "down" ? 4 : 2147483647))
      ) {
        setErrors((all) => ({
          ...all,
          [film.id]: { kind: "number", field },
        }));
        blockedRows.current.add(film.id);
        return;
      }
      const limit =
        field === "comment" || field === "defense_note"
          ? 4000
          : field in scoutLabels ||
              field === "formation" ||
              field === "offense_call" ||
              field === "defense_call" ||
              field === "result"
            ? 120
            : field === "tags"
              ? 40
              : undefined;
      if (field === "tags" && raw.split(",").filter((tag) => tag.trim()).length > 20) {
        setErrors((all) => ({ ...all, [film.id]: "At most 20 tags are allowed." }));
        blockedRows.current.add(film.id);
        return;
      }
      if (limit !== undefined && raw.split(",").some((tag) => tag.trim().length > limit)) {
        setErrors((all) => ({
          ...all,
          [film.id]: { kind: "length", field, limit },
        }));
        blockedRows.current.add(film.id);
        return;
      }
      if (field in scoutLabels) {
        const scout = (patch.scout ??= {}) as Record<string, string>;
        scout[field] = raw.trim();
      } else Object.assign(patch, patchValue(film, field, raw));
    }
    if (!draftStore.start(film.id)) return;
    blockedRows.current.delete(film.id);
    clearFailure(film.id);
    setErrors((all) => ({ ...all, [film.id]: "" }));
    const controller = new AbortController();
    requests.current.set(film.id, controller);
    try {
      const updated = await apiJson<Film>(`${api}/api/films/${film.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
        signal: controller.signal,
      });
      onUpdated([updated]);
      draftStore.update(film.game_id ?? "", (rows) => {
        const row = { ...rows[film.id] };
        for (const [field, saved] of Object.entries(draft) as [DraftField, string][]) {
          if (row[field] === saved) delete row[field];
        }
        const next = { ...rows, [film.id]: row };
        if (!Object.keys(row).length) delete next[film.id];
        return next;
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      blockedRows.current.add(film.id);
      if (
        !(error instanceof ApiResponseError) ||
        error.status === 408 ||
        error.status === 429 ||
        error.status >= 500
      )
        setFailedRows((current) => new Set(current).add(film.id));
      setErrors((all) => ({
        ...all,
        [film.id]:
          error instanceof ApiResponseFallbackError
            ? error
            : error instanceof Error
              ? error.message
              : "Could not save this clip.",
      }));
    } finally {
      if (requests.current.get(film.id) === controller) requests.current.delete(film.id);
      draftStore.finish(film.id);
      const currentDraft = latestGridDrafts.current[film.id];
      if (currentDraft && JSON.stringify(currentDraft) !== JSON.stringify(draft))
        blockedRows.current.delete(film.id);
      setSaveRevision((revision) => revision + 1);
    }
  }
  saveRef.current = (film) => {
    void save(film);
  };
  useEffect(() => {
    const timers = Object.keys(drafts).map((id) => {
      const film = byId.get(id);
      if (blockedRows.current.has(id)) return 0;
      return film
        ? window.setTimeout(() => {
            void save(film);
          }, 700)
        : 0;
    });
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [drafts, byId, saveRevision]);
  useEffect(
    () => () => {
      for (const id of Object.keys(latestGridDrafts.current)) {
        const film = latestFilms.current.get(id);
        if (film) saveRef.current(film);
      }
    },
    [],
  );
  function discard(film: Film) {
    return (
      <button
        className="secondary scoutDiscard"
        type="button"
        title={t("Discard")}
        aria-label={t("Discard")}
        disabled={!drafts[film.id]}
        onClick={() => {
          requests.current.get(film.id)?.abort();
          blockedRows.current.delete(film.id);
          clearFailure(film.id);
          setErrors((all) => ({ ...all, [film.id]: "" }));
          draftStore.update(film.game_id ?? "", (rows) => {
            const next = { ...rows };
            delete next[film.id];
            return next;
          });
        }}
      >
        <ActionIcon name="reset" />
      </button>
    );
  }
  function cell(film: Film, field: EditableField, clipName: string) {
    const id = `scout-${film.id}-${field}`;
    const listId = `scout-${gameId ?? "library"}-${field}-suggestions`;
    const val = value(film, field);
    if (isPlayChoice(field))
      return (
        <SegmentedChoice
          label={`${t(labels[field] as TranslationKey)} ${locale === "de" ? "für" : "for"} ${clipName}`}
          showLabel={false}
          disabled={!canEdit}
          options={playChoices[field]}
          value={val}
          onChange={(next) => change(film, field, next)}
        />
      );
    return (
      <input
        id={id}
        disabled={!canEdit || saving.has(film.id)}
        aria-label={`${t(labels[field] as TranslationKey)} ${locale === "de" ? "für" : "for"} ${clipName}`}
        value={val}
        list={listId}
        maxLength={field === "comment" || field === "defense_note" || field === "tags" ? 4000 : 120}
        onChange={(event) => change(film, field, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void save(film);
          }
        }}
      />
    );
  }
  return (
    <section
      className="scoutSheet"
      aria-label={t("Scouting workbook")}
      data-read-only={!canEdit}
      onKeyDown={(event) => {
        if (!event.altKey || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
        const control = event.target;
        if (
          !(
            control instanceof HTMLInputElement ||
            control instanceof HTMLTextAreaElement ||
            control instanceof HTMLSelectElement ||
            (control instanceof HTMLButtonElement && control.closest(".segments"))
          )
        )
          return;
        const row = control.closest("tr");
        const next =
          event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
        const index = control.closest("td")?.cellIndex;
        if (next instanceof HTMLTableRowElement && index !== undefined) {
          const input = next.cells[index]?.querySelector<
            HTMLInputElement | HTMLButtonElement | HTMLSelectElement
          >("input, select, textarea, .segments button[aria-pressed=true], .segments button");
          if (input && !input.disabled) {
            event.preventDefault();
            input.focus();
          }
        }
      }}
    >
      <header className="scoutSheetHeader">
        <h2>
          <ActionIcon name="breakdown" />
          {t("Scouting workbook")}
        </h2>
        {!canEdit ? (
          <small
            className="statsReadOnly"
            title={t("Statistics are read-only for your role on this team.")}
          >
            <ActionIcon name="eye" />
            {t("View only")}
          </small>
        ) : (
          <div className="scoutSaveTools">
            <span
              className="scoutSaveSummary"
              aria-live="polite"
              title={saveLabel}
              data-failed={saveFailed}
            >
              <ActionIcon name={saveFailed ? "unavailable" : dirtyCount ? "history" : "check"} />
              <span>{saveLabel}</span>
              {dirtyCount > 0 && <b aria-hidden="true">{dirtyCount > 99 ? "99+" : dirtyCount}</b>}
            </span>
            <button
              type="button"
              className="secondary scoutRetryAll"
              aria-label={t("Retry all")}
              title={t("Retry all")}
              aria-disabled={retryable.length === 0}
              onClick={() => {
                for (const film of retryable) {
                  blockedRows.current.delete(film.id);
                  void save(film);
                }
              }}
            >
              <ActionIcon name="refresh" />
              <span>{t("Retry all")}</span>
            </button>
            <ReportHelp label={t("Workbook shortcuts")}>
              <p>{t("Edits save automatically. Select a clip name to replay it.")}</p>
              <dl>
                <div>
                  <dt>
                    <kbd>Tab</kbd>
                  </dt>
                  <dd>{t("Next field")}</dd>
                </div>
                <div>
                  <dt>
                    <kbd>Alt</kbd> + <kbd>↑ / ↓</kbd>
                  </dt>
                  <dd>{t("Previous or next clip")}</dd>
                </div>
                <div>
                  <dt>
                    <kbd>Enter</kbd>
                  </dt>
                  <dd>{t("Save text entry")}</dd>
                </div>
              </dl>
            </ReportHelp>
          </div>
        )}
      </header>
      {canEdit && gameId && (
        <BreakdownTools
          game={gameId}
          films={films}
          api={api}
          selected={marked}
          dirty={dirtyCount > 0 || saveFailed || films.some((film) => saving.has(film.id))}
          pendingPlayIds={pendingPlayIds}
          update={onUpdated}
          open={onSelect}
        />
      )}
      {canPick && marked.length > 0 && (
        <div className="teachingKinds">
          {canTeach && <AddToPlaylist selection films={marked} />}
          <button type="button" className="secondary" onClick={() => setPicked([])}>
            {t("Clear selection")} · {marked.length}
          </button>
        </div>
      )}
      <div className="scoutGroups" role="group" aria-label={t("Scouting fields")}>
        {columns.map((column) => {
          const label = t(column.label as TranslationKey);
          const short =
            column.label === "Offense" ? "O#" : column.label === "Defense" ? "D#" : null;
          return (
            <button
              key={column.label}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={column.label === group.label}
              onClick={() => {
                if (group === column) return;
                onGroup(column.label);
              }}
            >
              {short ? (
                <>
                  <span className="scoutGroupFull">{label}</span>
                  <span className="scoutGroupShort">{short}</span>
                </>
              ) : (
                label
              )}
            </button>
          );
        })}
      </div>
      {group.fields.map((field) => (
        <datalist key={field} id={`scout-${gameId ?? "library"}-${field}-suggestions`}>
          {(suggestions[field] ?? []).map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      ))}
      {!films.length ? (
        <EmptyState
          title={t("No clips to scout yet.")}
          hint={canUpload ? t("Select Add clips to start your breakdown.") : undefined}
        />
      ) : (
        <div className="scoutSheetScroll" ref={tableView} onFocus={revealReportControl}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("Clip")}</th>
                {teamFields.map((field) => (
                  <th key={field.id} scope="col">
                    {field.label}
                  </th>
                ))}
                {group.fields.map((field) => (
                  <th key={field} scope="col">
                    {t(labels[field] as TranslationKey)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {films.map((film, index) => {
                const draft = drafts[film.id];
                const sessionName =
                  games && (sessionNames.get(film.game_id || "") || t("Ungrouped"));
                const title = clipTitle(film);
                const clipName = sessionName ? sessionName + " · " + title : title;
                const error = canEdit && errors[film.id];
                const state = error
                  ? "Not saved"
                  : draft || saving.has(film.id)
                    ? "Saving…"
                    : "Saved";
                const media = locale === "en" && film.status === "ready" ? "Ready" : t(film.status);
                return (
                  <tr key={film.id} data-error={!!error}>
                    <th scope="row" className="scoutSaveCell">
                      <div className="scoutClip">
                        {canPick && (
                          <button
                            type="button"
                            className="pickSource"
                            aria-pressed={picked.includes(film.id)}
                            title={pickLabel}
                            data-pick={film.id}
                            aria-label={pickLabel + " · " + terms.position(index + 1, films.length)}
                            aria-description={clipName}
                            onClick={() =>
                              setPicked(
                                !picked.includes(film.id)
                                  ? [...picked, film.id]
                                  : picked.filter((id) => id !== film.id),
                              )
                            }
                          >
                            <ActionIcon name={picked.includes(film.id) ? "check" : "addToList"} />
                          </button>
                        )}
                        <button
                          className="scoutClipLink"
                          type="button"
                          title={clipName}
                          aria-label={clipName}
                          onClick={() => onSelect(film.id)}
                        >
                          {sessionName && <span className="scoutSessionName">{sessionName}</span>}
                          <span>{title}</span>
                          <small>
                            <ActionIcon name="play" />
                            {index + 1}
                            <span title={media}>· {media}</span>
                          </small>
                        </button>
                        {canEdit && (
                          <span role="status" title={t(state)} className="scoutRowState">
                            <ActionIcon
                              name={error ? "unavailable" : state === "Saved" ? "check" : "history"}
                            />
                            <span className="srOnly">{t(state)}</span>
                          </span>
                        )}
                        {draft && !error && discard(film)}
                      </div>
                      {error && (
                        <div className="scoutRowError">
                          <span role="alert">{formatError(error)}</span>
                          <button
                            className="secondary"
                            aria-label={t("Retry")}
                            title={t("Retry")}
                            type="button"
                            disabled={saving.has(film.id)}
                            onClick={() => {
                              blockedRows.current.delete(film.id);
                              void save(film);
                            }}
                          >
                            <ActionIcon name="refresh" />
                          </button>
                          {discard(film)}
                        </div>
                      )}
                    </th>
                    {teamFields.map((field) => (
                      <td key={field.id}>
                        <TeamFieldControl
                          label={
                            field.label + " " + (locale === "de" ? "für" : "for") + " " + clipName
                          }
                          field={profileFor(film.game_id).byId.get(field.id) ?? field}
                          disabled={!canEdit || saving.has(film.id)}
                          value={value(film, fieldKey(field.id))}
                          onChange={(next) => change(film, fieldKey(field.id), next)}
                        />
                        {field.kind === "participant" &&
                          draft?.[fieldKey(field.id)] === undefined && (
                            <LinkedName film={film} field={fieldKey(field.id)} />
                          )}
                      </td>
                    ))}
                    {group.fields.map((field) => (
                      <td key={field}>
                        {cell(film, field, clipName)}
                        {(field === "quarterback" || field === "receiver") &&
                          draft?.[field] === undefined && <LinkedName film={film} field={field} />}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {dirtyCount > 0 && (
        <span className="srOnly" role="status">
          {t("Unsaved scouting edits will remain in this sheet until saved or discarded.")}
        </span>
      )}
    </section>
  );
}
