"use client";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocale } from "../../lib/locale";
import ActionIcon from "../../components/action-icon";
import type { Game, Film } from "../../lib/types";
import { ApiResponseError } from "../../lib/api-client";
import { useFields } from "./fields";
import { normalizeName } from "./templates";
import { useClipNames, useSessionLabels } from "../library/session-labels";
import {
  readBoards,
  writeBoard,
  newBoard,
  teachingId,
  type Board,
  type CollectionKind,
} from "./teaching-api";
import LessonReview from "./lesson-review";
import { QuizDrafts, type Quiz } from "./lesson-quiz";
import Meeting from "./meeting";
import "./teaching.css";

type Catalog = {
  api: string;
  films: Film[];
  games: Game[];
  edit: boolean;
  accounts: boolean;
  openSession: (id: string) => void;
  refreshSources: () => Promise<void>;
};
type Task = { trigger: HTMLButtonElement; sources?: Film[] };
type TeachingAccess = { edit: boolean; show: (task: Task) => void };
const Teaching = createContext<TeachingAccess | null>(null);
export function useTeaching() {
  return useContext(Teaching);
}

export function TeachingRoom({
  owner,
  children,
  enabled,
  ...catalog
}: Catalog & { owner: string | null; enabled: boolean; children: ReactNode }) {
  const [task, show] = useState<Task & { owner: string | null }>();
  // Keep author edits through occurrence changes and temporary list failures.
  // No quiz text is persisted on the device or shared across access changes.
  const drafts = useMemo(() => new Map<string, Quiz>(), [owner, enabled, catalog.edit]);
  useEffect(() => {
    if (!enabled || task?.owner !== owner) show(undefined);
  }, [enabled, task?.owner, owner]);
  return (
    <Teaching.Provider
      value={enabled ? { edit: catalog.edit, show: (next) => show({ ...next, owner }) } : null}
    >
      {children}
      {enabled && task && task.owner === owner && (
        <QuizDrafts.Provider value={drafts}>
          <TeachingDialog {...catalog} task={task} close={() => show(undefined)} />
        </QuizDrafts.Provider>
      )}
    </Teaching.Provider>
  );
}
export function TeachingButton() {
  const context = useTeaching();
  const { t } = useLocale();
  if (!context) return null;
  return (
    <button
      type="button"
      className="secondary teachingButton"
      onClick={(event) => context.show({ trigger: event.currentTarget })}
    >
      {t("Playlists and collections")}
    </button>
  );
}
export function AddToPlaylist({
  films,
  title,
  compact,
  selection = false,
}: {
  films: Film[] | (() => Film[]);
  title?: string;
  compact?: boolean;
  selection?: boolean;
}) {
  const context = useTeaching();
  const { t } = useLocale();
  if (!context?.edit) return null;
  return (
    <button
      type="button"
      className="secondary addToPlaylist"
      disabled={Array.isArray(films) && !films.length}
      aria-label={
        title ? t("Add to playlist") + " · " + title : compact ? t("Add to playlist") : undefined
      }
      title={t("Add to playlist")}
      onClick={(event) =>
        context.show({
          trigger: event.currentTarget,
          sources: typeof films === "function" ? films() : films,
        })
      }
    >
      {title || compact ? (
        <ActionIcon name="addToList" />
      ) : (
        t(selection ? "Add selected to playlist" : "Add to playlist")
      )}
    </button>
  );
}

type Edit = { row: Board; remove?: boolean; count?: number };
function TeachingDialog({
  api,
  films,
  games,
  edit,
  task,
  close,
  accounts,
  openSession,
  refreshSources,
}: Catalog & { task: Task; close: () => void }) {
  const { t } = useLocale();
  const { locale } = useLocale();
  const { terms } = useFields();
  const names = useSessionLabels(games).names;
  const clipName = useClipNames(films, terms.singular);
  const dialog = useRef<HTMLDialogElement>(null);
  const rows = useRef<HTMLOListElement>(null);
  const [boards, setBoards] = useState<Board[]>([]);
  const [kind, setKind] = useState<CollectionKind>("playlist");
  const [choice, choose] = useState("");
  const [name, setName] = useState("");
  const [takenName, setTakenName] = useState("");
  const [rename, setRename] = useState(false);
  const [source, setSource] = useState("");
  const [selected, select] = useState("");
  const [remove, setRemove] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<"read" | "stale" | "offline" | "invalid">();
  const [retry, setRetry] = useState<Edit>();
  const [reload, setReload] = useState(0);
  const lifetime = useRef<AbortController | null>(null);
  const quick = !!task.sources;
  const [added, setAdded] = useState(false);
  const playlist = kind === "playlist";
  const list = boards.filter((b) => b.kind === kind);
  const current = list.find((b) => b.id === choice);
  const items = current?.items ?? [];
  const active = items.find((i) => i.id === selected) ?? items[0];
  const at = active ? items.indexOf(active) : -1;
  const visible = films.filter((f) => f.status !== "deleting");
  const byId = new Map(visible.map((f) => [f.id, f]));
  const selectedSource = (
    playlist ? byId.has(source) : names.has(source) && !items.some((item) => item.source === source)
  )
    ? source
    : "";
  useLayoutEffect(() => {
    // Scroll only the list. Moving the dialog would push the player and its
    // keyboard controls away on long lessons and narrow screens.
    const list = rows.current;
    if (!list || list.scrollHeight <= list.clientHeight) return;
    const row = list.querySelector('[aria-current="true"]')?.closest("li");
    if (!row) return;
    const bounds = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
  }, [active?.id, at]);
  function label(film: Film) {
    return (names.get(film.game_id ?? "") ?? t("Ungrouped")) + " · " + clipName(film);
  }
  function itemName(id: string | null) {
    if (!id) return t("Source unavailable");
    const film = byId.get(id);
    return (playlist ? (film ? label(film) : undefined) : names.get(id)) ?? t("Source unavailable");
  }
  function reset(id: string) {
    choose(id);
    setTakenName("");
    setSource("");
    select("");
    setRename(false);
    setName("");
    setMessage("");
    setRemove(false);
  }
  useEffect(() => {
    const node = dialog.current!;
    const playing = Array.from(document.querySelectorAll("video")).filter(
      (v) => !v.paused && !node.contains(v),
    );
    for (const video of playing) video.pause();
    node.showModal();
    function onHistory() {
      // Same-document Back can change the library behind the dialog. Let
      // the nested editor ask before discarding its private draft.
      if (!node.querySelector(".cueEditor[data-dirty=true]")) close();
    }
    window.addEventListener("popstate", onHistory);
    return () => {
      window.removeEventListener("popstate", onHistory);
      node.close();
      if (task.trigger.isConnected) {
        task.trigger.focus({ preventScroll: true });
        for (const video of playing) if (video.isConnected) void video.play().catch(() => {});
      }
    };
    // This dialog belongs to one trigger and one team for its entire lifetime.
  }, [task]);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setBusy(true);
    setBoards([]);
    setFailure(undefined);
    setRetry(undefined);
    // A second coach may have moved or trashed a session while this tab was idle.
    // Rebuild the source picker and original order on open. Quick add retains
    // the selection under the dialog and revalidates it on the server at save.
    Promise.all([readBoards(api, controller.signal), quick ? undefined : refreshSources()])
      .then(([result]) => {
        if (controller.signal.aborted) return;
        setBoards(result);
        const initial =
          result.find((b) => b.kind === kind && b.id === choice) ??
          result.find((b) => b.kind === kind);
        reset(initial?.id ?? "");
        setBusy(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailure("read");
          setBusy(false);
        }
      });
    return () => controller.abort();
  }, [api, reload]);
  const pending = useRef(false);
  useEffect(() => {
    if (quick || !current || failure) return;
    const recheck = () => {
      if (!document.hidden) setChecking(true);
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [quick, current, failure]);
  useEffect(() => {
    // Coalesce focus, visibility and media errors. If a save is in flight,
    // check the confirmed revision after it settles, never race its response.
    if (!checking || busy) return;
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || failure) {
      setChecking(false);
      return;
    }
    Promise.all([readBoards(api, signal), refreshSources()])
      .then(([fresh]) => {
        if (signal.aborted) return;
        const next = fresh.find((board) => board.id === choice);
        if (
          current &&
          (!next || (next.revision !== current.revision && (rename || remove || source)))
        ) {
          setFailure("stale");
          return;
        }
        // Keep the occurrence (including its original-sequence clock) and
        // draft text, even when another coach has reordered the list.
        if (active && next?.items.some((item) => item.id === active.id)) select(active.id);
        setBoards(fresh);
      })
      .catch(() => {
        if (!signal.aborted) setFailure("read");
      })
      .finally(() => {
        if (!signal.aborted) setChecking(false);
      });
  }, [api, checking, busy, failure]);
  async function submit(change: Edit) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || pending.current || checking) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    setFailure(undefined);
    setRetry(undefined);
    try {
      const saved = await writeBoard(api, change.row, !!change.remove, signal);
      if (signal.aborted) return;
      const next = boards.filter((b) => b.id !== change.row.id);
      if (saved) next.push(saved);
      setBoards(next.sort((a, b) => a.name.localeCompare(b.name)));
      setTakenName("");
      if (!saved) reset(next.find((b) => b.kind === kind)?.id ?? "");
      else {
        choose(saved.id);
        setRename(false);
        setName("");
        setSource("");
        if (change.count) {
          select(saved.items.at(-change.count)?.id ?? "");
          if (quick) setAdded(true);
        } else if (active) {
          select(
            saved.items.find((item) => item.id === active.id)?.id ??
              saved.items[Math.min(at, saved.items.length - 1)]?.id ??
              "",
          );
        }
      }
      setMessage(
        change.count
          ? t("Added") + " " + change.count + " · " + change.row.name
          : t("Changes saved."),
      );
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiResponseError && error.status < 500) {
        if (error.status === 409 && error.message === "Choose a different name.")
          setTakenName(normalizeName(change.row.name));
        else setFailure(error.status === 409 ? "stale" : "invalid");
      } else {
        setFailure("offline");
        setRetry(change);
      }
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  const candidate = normalizeName(name);
  const duplicate =
    (takenName && candidate === takenName) ||
    list.some((b) => b.id !== choice && normalizeName(b.name) === candidate);
  const validName = !!name.trim() && !duplicate;
  const sources = task.sources?.map((f) => f.id) ?? (selectedSource ? [selectedSource] : []);
  function append() {
    if (!current && !validName) return;
    const board = current ?? newBoard(kind, name);
    const additions = sources.map((id) => ({ id: teachingId(), source: id }));
    void submit({
      row: { ...board, items: [...board.items, ...additions] },
      count: additions.length,
    });
  }
  function move(index: number, direction: number) {
    if (!current) return;
    const ordered = [...items];
    const [item] = ordered.splice(index, 1);
    if (direction) ordered.splice(index + direction, 0, item);
    void submit({ row: { ...current, items: ordered } });
  }
  const title = quick ? t("Add to playlist") : t("Playlists and collections");
  return (
    <dialog
      className={"teaching" + (quick ? " quickTeaching" : "")}
      ref={dialog}
      aria-label={title}
      aria-busy={checking}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy || !pending.current) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          type="button"
          disabled={busy && pending.current}
          className="secondary"
          onClick={close}
        >
          {t("Close")}
        </button>
      </header>
      {failure && (
        <div className="notice error" role="alert">
          {t(
            failure === "stale"
              ? "This list changed. Refresh before editing."
              : failure === "invalid"
                ? "Check the name and sources."
                : failure === "read"
                  ? "Could not load playlists."
                  : "Could not confirm the save. Retry to check it.",
          )}
          {retry && (
            <button type="button" className="secondary" onClick={() => void submit(retry)}>
              {t("Retry")}
            </button>
          )}
          <button type="button" className="secondary" onClick={() => setReload((n) => n + 1)}>
            {t("Refresh")}
          </button>
        </div>
      )}
      {(busy || checking || message) && (
        <p role="status">
          {busy || checking ? t(pending.current ? "Saving…" : "Loading…") : message}
        </p>
      )}
      {added && (
        <ul className="quickSources">
          {task.sources?.map((film) => (
            <li key={film.id}>{label(film)}</li>
          ))}
        </ul>
      )}
      {!added && (quick || !failure) && (
        <fieldset disabled={busy || checking || !!failure} className="boardControls">
          {!quick && (
            <div className="teachingKinds">
              {(["playlist", "collection"] as const).map((type) => (
                <button
                  type="button"
                  key={type}
                  className={kind === type ? "primary" : "secondary"}
                  aria-pressed={kind === type}
                  onClick={() => {
                    setKind(type);
                    reset(boards.find((b) => b.kind === type)?.id ?? "");
                  }}
                >
                  {t(type === "playlist" ? "Playlists" : "Collections")}
                </button>
              ))}
            </div>
          )}
          <div className="boardLine">
            <label>
              {t(playlist ? "Playlist" : "Collection")}
              <select value={choice} onChange={(event) => reset(event.target.value)}>
                {edit && (
                  <option value="">{t(playlist ? "New playlist" : "New collection")}</option>
                )}
                {list.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            {!quick && current && edit && (
              <>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setRename(!rename);
                    setName(current.name);
                    setRemove(false);
                  }}
                >
                  {t(rename ? "Cancel" : "Rename")}
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setRemove(!remove);
                    setRename(false);
                  }}
                >
                  {t(playlist ? "Delete playlist" : "Delete collection")}
                </button>
              </>
            )}
          </div>
          {edit && (!current || rename) && (
            <div className="boardLine">
              <label>
                {t(playlist ? "Playlist name" : "Collection name")}
                <input
                  type="text"
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {duplicate && <span role="alert">{t("Choose a different name.")}</span>}
              {!quick && (
                <button
                  type="button"
                  disabled={!validName}
                  className="primary"
                  onClick={() =>
                    current ? void submit({ row: { ...current, name: name.trim() } }) : append()
                  }
                >
                  {t(current ? "Save" : "Create")}
                </button>
              )}
            </div>
          )}
          {current && remove && (
            <div className="boardLine">
              <p>{t("Remove this list? All original clips and sessions will stay.")}</p>
              <button type="button" className="secondary" onClick={() => setRemove(false)}>
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void submit({ row: current, remove: true })}
              >
                {t("Remove list")}
              </button>
            </div>
          )}
          {quick ? (
            <>
              <ul className="quickSources">
                {task.sources?.map((f) => (
                  <li key={f.id}>{label(f)}</li>
                ))}
              </ul>
              <button
                type="button"
                className="primary"
                disabled={
                  !sources.length || items.length + sources.length > 500 || (!current && !validName)
                }
                onClick={append}
              >
                {locale === "de"
                  ? sources.length + " " + (sources.length === 1 ? "Clip" : "Clips") + " hinzufügen"
                  : "Add " + sources.length + (sources.length === 1 ? " clip" : " clips")}
              </button>
            </>
          ) : (
            current &&
            edit &&
            !remove && (
              <div className="boardLine sourcePicker">
                <label>
                  {t(playlist ? "Source clip" : "Source session")}
                  <select
                    value={selectedSource}
                    onChange={(event) => setSource(event.target.value)}
                  >
                    <option value="">{t("Choose a source")}</option>
                    {playlist
                      ? visible.map((film) => (
                          <option key={film.id} value={film.id}>
                            {label(film)}
                          </option>
                        ))
                      : games
                          .filter((game) => !items.some((i) => i.source === game.id))
                          .map((game) => (
                            <option key={game.id} value={game.id}>
                              {names.get(game.id)}
                            </option>
                          ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={!selectedSource || items.length >= 500}
                  className="primary"
                  onClick={append}
                >
                  {t(playlist ? "Add clip" : "Add session")}
                </button>
              </div>
            )
          )}
          {(items.length >= 500 || items.length + sources.length > 500) && (
            <p>{t("A list can have up to 500 items.")}</p>
          )}
        </fieldset>
      )}
      {!quick && !busy && !current && !edit && !failure && <p>{t("No lists yet.")}</p>}
      {/* A live presentation and an in-progress cue have separate access checks.
          A failed catalog refresh must not unmount either nested dialog. */}
      {!quick && current && accounts && edit && playlist && active && (
        <Meeting
          api={api}
          board={current}
          at={at}
          select={select}
          name={itemName}
          blocked={!!failure || busy || checking}
          onReturn={() => {
            if (failure === "read") {
              setFailure(undefined);
              setChecking(true);
            }
          }}
        />
      )}
      {!quick && current && !failure && (
        <>
          <section className={playlist ? "lessonStage" : "collectionStage"}>
            {playlist && active && (
              <LessonReview
                teacher={edit}
                api={api}
                films={visible}
                current={current}
                at={at}
                select={select}
                name={itemName}
                checking={checking}
                onMediaError={() => setChecking(true)}
              />
            )}
            {!items.length && <p>{t("No items yet.")}</p>}
            <ol className="teachingItems" ref={rows}>
              {items.map((item, index) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="secondary itemLabel"
                    aria-current={playlist && active?.id === item.id ? "true" : undefined}
                    data-item={item.id}
                    disabled={!playlist && (!item.source || !names.has(item.source))}
                    onClick={() => {
                      if (playlist) select(item.id);
                      else if (item.source) {
                        close();
                        openSession(item.source);
                      }
                    }}
                  >
                    <strong>{index + 1}</strong> {itemName(item.source)}
                  </button>
                  {edit && (
                    <div className="teachingOrder">
                      {([-1, 1, 0] as const).map((direction) => (
                        <button
                          type="button"
                          className="secondary"
                          key={direction}
                          disabled={
                            busy || index + direction < 0 || index + direction >= items.length
                          }
                          aria-label={
                            t(
                              !direction
                                ? "Remove item"
                                : direction < 0
                                  ? "Move earlier"
                                  : "Move later",
                            ) +
                            " · " +
                            (index + 1)
                          }
                          onClick={() => move(index, direction)}
                        >
                          {direction === 0 ? "×" : direction < 0 ? "↑" : "↓"}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </dialog>
  );
}
