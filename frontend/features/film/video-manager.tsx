"use client";
import { EmptyState, LoadingState } from "../../components/content-state";
import { useConfirm } from "../../components/confirmation";
import ActionIcon from "../../components/action-icon";
import SessionSelect from "../../components/session-select";
import { Button } from "../../components/ui";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import ClipActions from "../library/clip-actions";
import { useLocale } from "../../lib/locale";
import type { Film, Game } from "../../lib/types";

function SelectionHelp() {
  const { t } = useLocale();
  const id = useId();
  const [open, setOpen] = useState(false);
  const control = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !control.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      control.current?.querySelector("button")?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="videoSelectionInfo" ref={control}>
      <button
        type="button"
        aria-label={t("Selecting videos")}
        title={t("Selecting videos")}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <ActionIcon name="info" />
      </button>
      {open && (
        <p id={id} className="videoSelectionHelp">
          {t(
            "Click a video to select it. Shift-click selects a range; Ctrl or Command-click adds or removes a video.",
          )}
        </p>
      )}
    </div>
  );
}

export default function VideoManager({
  api,
  films,
  games,
  busy,
  loading,
  error,
  message,
  onBusyChange,
  onChanged,
  onDelete,
  onDeleted,
  onSessions,
  onRetry,
}: {
  api: string;
  films: Film[];
  games: Game[];
  busy: boolean;
  loading: boolean;
  error: string;
  message: string;
  onBusyChange: (busy: boolean) => void;
  onChanged: (films: Film[]) => void;
  onDelete: (film: Film) => void;
  onSessions: () => void;
  onRetry: () => void;
  onDeleted: (film: Film) => void;
}) {
  const { t, locale } = useLocale();
  const [filter, setFilter] = useState("*");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [bulkError, setBulkError] = useState("");
  const [bulkMessage, setBulkMessage] = useState("");
  const anchor = useRef<string | null>(null);
  const mounted = useRef(false);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    const stop = () => operation.current?.abort();
    window.addEventListener("filmhub-session-expired", stop);
    return () => {
      mounted.current = false;
      window.removeEventListener("filmhub-session-expired", stop);
      stop();
    };
  }, []);
  const selected = films.find((film) => film.id === selectedId);
  const ordered = [...films].sort(
    (a, b) =>
      a.position - b.position ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  );
  const visible = ordered.filter((film) => filter === "*" || (film.game_id || "") === filter);
  const selectable = visible.filter((film) => film.status !== "deleting");
  const selectableIds = selectable.map((film) => film.id);
  const chosen = selection.filter((id) => selectableIds.includes(id));
  const selectionKey = selectableIds.join("|");
  useEffect(() => {
    const valid = new Set(selectionKey ? selectionKey.split("|") : []);
    setSelection((current) => current.filter((id) => valid.has(id)));
    if (anchor.current && !valid.has(anchor.current)) anchor.current = null;
  }, [selectionKey]);
  function changeFilter(next: string) {
    setFilter(next);
    setSelection([]);
    anchor.current = null;
  }
  function selectRow(id: string, shift: boolean, additive: boolean) {
    if (busy || loading || !selectableIds.includes(id)) return;
    if (shift && anchor.current && selectableIds.includes(anchor.current)) {
      const a = selectableIds.indexOf(anchor.current),
        b = selectableIds.indexOf(id);
      const range = selectableIds.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSelection((current) =>
        additive ? [...new Set([...current, ...range])].slice(0, 1000) : range.slice(0, 1000),
      );
    } else {
      anchor.current = id;
      setSelection((current) =>
        additive
          ? current.includes(id)
            ? current.filter((item) => item !== id)
            : [...current, id].slice(0, 1000)
          : [id],
      );
    }
  }
  function clickRow(event: MouseEvent<HTMLLIElement>, id: string) {
    if (window.getSelection()?.toString()) return;
    selectRow(id, event.shiftKey, event.ctrlKey || event.metaKey);
  }
  async function moveSelected() {
    if (!target || !chosen.length || busy) return;
    onBusyChange(true);
    setBulkError("");
    setBulkMessage("");
    try {
      const moved = await apiJson<Film[]>(`${api}/api/films/assign-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game_id: target, film_ids: chosen }),
      });
      onChanged(moved);
      setSelection([]);
      anchor.current = null;
      setBulkMessage(
        locale === "de" ? `${moved.length} Videos verschoben.` : `${moved.length} videos moved.`,
      );
    } catch (e) {
      setBulkError(e instanceof Error ? e.message : t("Could not move videos."));
    } finally {
      onBusyChange(false);
    }
  }
  const confirm = useConfirm(JSON.stringify([chosen, busy]));
  async function deleteSelected() {
    if (
      !chosen.length ||
      busy ||
      selectable.some((film) => chosen.includes(film.id) && film.status === "processing")
    )
      return;
    const prompt =
      locale === "de"
        ? `${chosen.length} ${chosen.length === 1 ? "Video" : "Videos"} dauerhaft löschen? Originalvideos, bearbeitete Kopien, Segmente und Kommentare werden entfernt. Dies kann nicht rückgängig gemacht werden.`
        : `Permanently delete ${chosen.length} ${chosen.length === 1 ? "video" : "videos"}? Original videos, processed copies, saved segments and comments will be removed. This cannot be undone.`;
    if (!(await confirm("Delete selected videos", prompt))) return;
    onBusyChange(true);
    setBulkError("");
    setBulkMessage("");
    const failed: string[] = [];
    let completed = 0;
    let stopped = false;
    const controller = new AbortController();
    operation.current = controller;
    try {
      for (let index = 0; index < chosen.length; index++) {
        if (!mounted.current || controller.signal.aborted) {
          failed.push(...chosen.slice(index));
          stopped = true;
          break;
        }
        const id = chosen[index];
        try {
          const updated = await apiJson<Film>(`${api}/api/films/${id}`, {
            method: "DELETE",
            signal: controller.signal,
          });
          if (!mounted.current || controller.signal.aborted) {
            failed.push(...chosen.slice(index));
            stopped = true;
            break;
          }
          onDeleted(updated);
          completed++;
        } catch (e) {
          if (
            !mounted.current ||
            controller.signal.aborted ||
            (e instanceof ApiResponseError && (e.status === 401 || e.status === 403))
          ) {
            failed.push(...chosen.slice(index));
            stopped = true;
            break;
          }
          failed.push(id);
        }
      }
      if (!mounted.current) return;
      setSelection(failed);
      anchor.current = failed[0] || null;
      if (stopped)
        setBulkError(
          locale === "de"
            ? `${completed} Videos zur Löschung vorgemerkt. Der Vorgang wurde gestoppt; ${failed.length} Videos bleiben ausgewählt.`
            : `${completed} videos queued for deletion. The operation stopped; ${failed.length} videos remain selected.`,
        );
      else if (failed.length)
        setBulkError(
          locale === "de"
            ? `${completed} Videos zur Löschung vorgemerkt; ${failed.length} konnten nicht gelöscht werden. Bitte erneut versuchen.`
            : `${completed} videos queued for deletion; ${failed.length} failed. Please try again.`,
        );
      else
        setBulkMessage(
          locale === "de"
            ? `${completed} Videos zur Löschung vorgemerkt.`
            : `${completed} videos queued for deletion.`,
        );
    } finally {
      if (operation.current === controller) operation.current = null;
      onBusyChange(false);
    }
  }
  const selectAllLabel =
    t("Select all") +
    (selectable.length > 1000 ? (locale === "de" ? " (erste 1.000)" : " (first 1,000)") : "");
  const processingSelected = selectable.some(
    (film) => chosen.includes(film.id) && film.status === "processing",
  );
  return (
    <section className="videoManager" aria-label={t("Video management")}>
      <div className="videoBulk" role="group" aria-label={t("Selected videos")}>
        <div className="videoBulkControls">
          <SessionSelect
            icon="filter"
            aria-label={t("Sessions")}
            title={
              filter === "*"
                ? t("All sessions")
                : games.find((game) => game.id === filter)?.title || t("Ungrouped")
            }
            value={filter}
            disabled={busy || loading}
            onChange={(event) => changeFilter(event.target.value)}
          >
            <option value="*">{t("All sessions")}</option>
            <option value="">{t("Ungrouped")}</option>
            {games.map((game) => (
              <option value={game.id} key={game.id}>
                {game.title}
              </option>
            ))}
          </SessionSelect>
          <button
            className="videoSelectionAction"
            type="button"
            aria-label={selectAllLabel}
            title={selectAllLabel}
            disabled={busy || loading || !selectable.length}
            onClick={() => {
              setSelection(selectableIds.slice(0, 1000));
              anchor.current = selectableIds[0] || null;
            }}
          >
            <span className="selectionFull">{t("Select all")}</span>
            <span className="selectionShort">{t("All")}</span>
          </button>
          <button
            className="videoSelectionAction"
            type="button"
            aria-label={t("Clear selection")}
            title={t("Clear selection")}
            disabled={busy || !chosen.length}
            onClick={() => {
              setSelection([]);
              anchor.current = null;
            }}
          >
            <span className="selectionFull">{t("Clear selection")}</span>
            <span className="selectionShort">{locale === "de" ? "Keine" : "Clear"}</span>
          </button>
          <span role="status" className="videoSelectionCount">
            {chosen.length} <span>{t("selected")}</span>
          </span>
          <SelectionHelp />
        </div>
        {chosen.length > 0 && (
          <div className="videoBulkControls">
            <SessionSelect
              aria-label={t("Destination session")}
              value={target}
              disabled={busy || loading}
              onChange={(event) => setTarget(event.target.value)}
            >
              <option value="">{t("Choose a session")}</option>
              {games.map((game) => (
                <option key={game.id} value={game.id}>
                  {game.title}
                </option>
              ))}
            </SessionSelect>
            <Button
              type="button"
              variant="secondary"
              className="labelledTool videoMove"
              aria-label={t("Move selected videos")}
              title={t("Move selected videos")}
              disabled={busy || !target}
              onClick={() => void moveSelected()}
            >
              <ActionIcon name="move" />
              <span>{t("Move")}</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="labelledTool videoDelete"
              aria-label={t("Delete selected videos")}
              title={t("Delete selected videos")}
              disabled={busy || processingSelected}
              onClick={() => void deleteSelected()}
            >
              <ActionIcon name="trash" />
              {t("Delete")}
            </Button>
          </div>
        )}
        {processingSelected && (
          <p className="videoProcessingNote">
            {t("Wait for processing to finish before deleting selected videos.")}
          </p>
        )}
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}{" "}
          <button type="button" className="secondary" disabled={busy || loading} onClick={onRetry}>
            {t("Refresh library")}
          </button>
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {bulkError && (
        <p className="notice error" role="alert">
          {bulkError}
        </p>
      )}
      {bulkMessage && (
        <p className="notice" role="status">
          {bulkMessage}
        </p>
      )}
      {loading && films.length > 0 && (
        <p role="status" className="srOnly">
          {t("Loading plays…")}
        </p>
      )}
      {loading && !films.length ? (
        <LoadingState label={t("Loading plays…")} />
      ) : !visible.length ? (
        !error &&
        (films.length ? (
          <EmptyState icon="search" title={t("No videos match this filter.")}>
            <button type="button" className="secondary" onClick={() => changeFilter("*")}>
              {t("Clear filters")}
            </button>
          </EmptyState>
        ) : (
          <EmptyState title={t("No videos.")} hint={t("Open a session to add clips.")}>
            <button type="button" className="secondary" onClick={onSessions}>
              {t("Back to Sessions")}
            </button>
          </EmptyState>
        ))
      ) : (
        <ul className="videoManagerList">
          {visible.map((film) => (
            <li
              key={film.id}
              className={chosen.includes(film.id) ? "selected" : ""}
              onMouseDown={(event) => {
                if (event.shiftKey && !(event.target as HTMLElement).closest("input, button"))
                  event.preventDefault();
              }}
              onClick={(event) => clickRow(event, film.id)}
            >
              <input
                type="checkbox"
                aria-label={`${t("Select video")}: ${film.title} · ${games.find((game) => game.id === film.game_id)?.title || t("Ungrouped")}`}
                checked={chosen.includes(film.id)}
                disabled={
                  busy ||
                  film.status === "deleting" ||
                  (!chosen.includes(film.id) && chosen.length >= 1000)
                }
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => {
                  const native = event.nativeEvent as globalThis.MouseEvent;
                  selectRow(
                    film.id,
                    native.shiftKey,
                    native.shiftKey ? native.ctrlKey || native.metaKey : true,
                  );
                }}
              />
              <span className="videoManagerTitle">
                <strong>{film.title}</strong>
                <small>
                  {games.find((game) => game.id === film.game_id)?.title || t("Ungrouped")}
                </small>
              </span>
              <span className="videoState">{t(film.status)}</span>
              <button
                type="button"
                className="secondary videoManagerAction"
                disabled={busy || film.status === "deleting"}
                aria-label={`${t("Video actions")}: ${film.title} · ${games.find((game) => game.id === film.game_id)?.title || t("Ungrouped")}`}
                title={t("Video actions")}
                onClick={(event) => {
                  event.stopPropagation();
                  setSelectedId(film.id);
                }}
              >
                <ActionIcon name="more" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <ClipActions
          key={selected.id}
          api={api}
          film={selected}
          games={games}
          plays={ordered.filter((film) => film.game_id === selected.game_id)}
          onSave={onChanged}
          onClose={() => setSelectedId(null)}
          onDelete={() => onDelete(selected)}
        />
      )}
    </section>
  );
}
