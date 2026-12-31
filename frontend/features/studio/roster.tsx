"use client";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import type { Film, Game } from "../../lib/types";
import ActionIcon from "../../components/action-icon";
import {
  blankPlayer,
  playerLabel,
  matchesPlayer,
  validPerson,
  saveEntry,
  type Person,
  type Link,
} from "./players";
import MatchPlayers from "./match-players";
import "./roster.css";

type Base = {
  user?: string | null;
  leaveRoom: () => void;
  owner: string | null;
  coach: boolean;
  api: string;
  films: Film[];
  games: Game[];
  update: (changes: Film[]) => void;
  reload: () => Promise<void>;
};
function useDirectory({ api, owner, user, leaveRoom, coach, films, games, update, reload }: Base) {
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [api, owner]);
  const [generation, refresh] = useState(0);
  const [data, set] = useState<{
    owner: string;
    entries: Person[];
    generation: number;
    failed?: boolean;
  }>();
  const saved = data?.owner === owner ? data : undefined;
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiJson<Person[]>(api + "/api/roster", { signal })
      .then((entries) => {
        if (signal.aborted) return;
        if (!Array.isArray(entries) || !entries.every(validPerson)) throw new Error();
        set({ owner, entries, generation });
      })
      .catch(() => {
        if (!signal.aborted) set({ owner, entries: [], failed: true, generation });
      });
    return () => controller.abort();
  }, [api, owner, generation]);
  const seasons = useMemo(
    () => new Map(games.map((game) => [game.id, game.season || ""])),
    [games],
  );
  const entries = saved?.entries ?? [];
  const lookup = useMemo(
    () => new Map(entries.map((player) => [[player.id, player.season].join("/"), player])),
    [entries],
  );
  async function save(value: Person) {
    const signal = lifetime.current?.signal;
    const person = await saveEntry(api, value, signal);
    if (signal?.aborted) throw new Error();
    if (!validPerson(person)) throw new Error();
    set((old) =>
      old?.owner === owner
        ? {
            ...old,
            entries: [
              ...old.entries.filter(
                (item) => item.id !== person.id || item.season !== person.season,
              ),
              person,
            ],
          }
        : old,
    );
    return person;
  }
  async function match(changes: Link[]) {
    const signal = lifetime.current?.signal;
    const updated = await apiJson<Film[]>(api + "/api/roster/match", {
      signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes }),
    });
    if (signal?.aborted || !Array.isArray(updated) || !updated.length) throw new Error();
    update(updated);
  }
  return {
    api,
    user,
    leaveRoom,
    reload,
    owner,
    entries,
    films,
    games,
    coach,
    season: (film: Film) => seasons.get(film.game_id ?? "") ?? "",
    get: (film: Film, id: string) =>
      lookup.get([id, seasons.get(film.game_id ?? "") ?? ""].join("/")),
    status:
      !saved || saved.generation !== generation ? "loading" : saved.failed ? "failed" : "ready",
    retry: () => refresh((n) => n + 1),
    save,
    match,
  };
}
const Directory = createContext<ReturnType<typeof useDirectory> | null>(null);
export function useRoster() {
  const current = useContext(Directory);
  if (!current) throw new Error("Missing team directory");
  return current;
}
export function RosterProvider({ children, ...props }: Base & { children: ReactNode }) {
  const value = useDirectory(props);
  return <Directory.Provider value={value}>{children}</Directory.Provider>;
}
type Picker = {
  film: Film;
  linked?: string;
  label: string;
  value: string;
  choose: (entry: Person | null) => void;
};

export function RosterButton() {
  const roster = useRoster();
  const { t } = useLocale();
  const [open, show] = useState(false);
  if (!roster.owner || !roster.coach) return null;
  return (
    <>
      <button type="button" className="secondary rosterButton" onClick={() => show(true)}>
        {t("Season roster")}
      </button>
      {open && <DirectoryDialog key={roster.owner} close={() => show(false)} />}
    </>
  );
}
export function Participant({ children, ...props }: Picker & { children: ReactNode }) {
  const { t } = useLocale();
  const roster = useRoster();
  const [opened, show] = useState<{ owner: string; picker: Picker; season: string }>();
  if (!roster.owner) return children;
  const linked = props.linked ? roster.get(props.film, props.linked) : null;
  const label = t("Choose player") + " · " + props.label;
  return (
    <div className="participantControl">
      {children}
      <button
        type="button"
        className="secondary participantPick"
        title={label}
        aria-label={label}
        onClick={() =>
          show({ owner: roster.owner!, picker: props, season: roster.season(props.film) })
        }
      >
        <ActionIcon name={linked ? "jersey" : "personAdd"} />
        {props.linked ? (linked ? playerLabel(linked) : t("Linked player")) : t("Roster")}
      </button>
      {opened?.owner === roster.owner &&
        opened.picker.film.id === props.film.id &&
        opened.season === roster.season(props.film) && (
          <DirectoryDialog
            key={roster.owner + props.film.id}
            picker={opened.picker}
            close={() => show(undefined)}
          />
        )}
    </div>
  );
}
function DirectoryDialog({ picker, close }: { picker?: Picker; close: () => void }) {
  const roster = useRoster();
  const { t } = useLocale();
  const node = useRef<HTMLDialogElement>(null);
  const [filter, search] = useState("");
  const [season, setSeason] = useState(() =>
    picker ? roster.season(picker.film) : (roster.games.find((g) => g.season)?.season ?? ""),
  );
  const [edit, change] = useState<Person>();
  const [addingSeason, newSeason] = useState(false);
  const [active, show] = useState<"players" | "matches">("players");
  const [discard, ask] = useState(false);
  const [busy, mark] = useState(false);
  const [error, warn] = useState<"save" | "stale">();
  const [message, notify] = useState("");
  const [dirty, protect] = useState(false);
  const waiting = busy || roster.status !== "ready";
  const choices = Array.from(
    new Set([
      season,
      ...roster.games.map((g) => g.season || ""),
      ...roster.entries.map((p) => p.season),
      "",
    ]),
  ).sort();
  const list = roster.entries
    .filter((p) => p.season === season && matchesPlayer(p, filter))
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        a.number.localeCompare(b.number, undefined, { numeric: true }) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  const title = picker ? t("Choose player") + " · " + picker.label : t("Season roster");
  useEffect(() => {
    const dialog = node.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
  function leave() {
    if (busy) return;
    if (dirty) {
      ask(!discard);
      return;
    }
    if (edit) {
      start();
      return;
    }
    close();
  }
  function start(value?: Person, another = false) {
    change(value);
    ask(false);
    protect(false);
    warn(undefined);
    newSeason(another);
    notify("");
  }
  async function save() {
    if (!edit || waiting) return;
    mark(true);
    warn(undefined);
    try {
      const saved = await roster.save(edit);
      if (!node.current?.open) return;
      if (picker) {
        picker.choose(saved);
        close();
        return;
      }
      setSeason(saved.season);
      search("");
      start();
      notify(playerLabel(saved) + " · " + t("Changes saved."));
    } catch (error) {
      warn(error instanceof ApiResponseError && error.status === 409 ? "stale" : "save");
    } finally {
      mark(false);
    }
  }
  const valid =
    edit &&
    (edit.name.trim() || edit.number.trim()) &&
    (!addingSeason || edit.season.trim() !== season);
  function field(key: "name" | "number" | "position" | "season", label: string, limit: number) {
    return (
      <label>
        {label}
        <input
          type="text"
          value={edit?.[key] ?? ""}
          maxLength={limit}
          onChange={(event) => patch({ [key]: event.target.value })}
        />
      </label>
    );
  }
  function patch(values: Partial<Person>) {
    if (!edit) return;
    protect(true);
    ask(false);
    warn(undefined);
    change({ ...edit, ...values });
  }
  function pick(person: Person | null) {
    if (picker) {
      picker.choose(person);
      close();
    }
  }
  return createPortal(
    <dialog
      className="rosterDialog"
      ref={node}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" className="secondary" disabled={busy} onClick={leave}>
          {t(edit ? "Cancel" : "Close")}
        </button>
      </header>
      {discard && (
        <div role="alert" className="rosterLine">
          {t("Discard unsaved changes?")}
          <button className="secondary" type="button" onClick={() => ask(false)}>
            {t("Keep editing")}
          </button>
          <button type="button" className="primary" onClick={() => start()}>
            {t("Discard")}
          </button>
        </div>
      )}
      {roster.status === "failed" && (
        <p role="alert">
          {t("Roster unavailable.")}{" "}
          <button type="button" className="secondary" onClick={roster.retry}>
            {t("Retry")}
          </button>
        </p>
      )}
      {roster.status === "loading" && <p role="status">{t("Loading…")}</p>}
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert">
          {t(
            error === "stale"
              ? "Entry changed. Refresh the roster before saving."
              : "Could not save player.",
          )}{" "}
          {error === "stale" && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                start();
                roster.retry();
              }}
            >
              {t("Refresh")}
            </button>
          )}
        </p>
      )}
      {edit ? (
        <fieldset disabled={waiting}>
          <h3>{t(addingSeason ? "Add season" : edit.revision ? "Edit player" : "New player")}</h3>
          <div className="rosterForm">
            {picker || edit.revision ? (
              <strong>{season || t("No season")}</strong>
            ) : (
              field("season", t("Season"), 120)
            )}
            {field("name", t("Name"), 120)}
            {field("number", t("Jersey number"), 120)}
            {field("position", t("Position"), 120)}
            {!picker && (
              <label className="rosterLine">
                <input
                  type="checkbox"
                  checked={edit.active}
                  onChange={(e) => patch({ active: e.target.checked })}
                />
                {t("Active")}
              </label>
            )}
          </div>
          <p>{t("A name or number is enough. This creates no account or invitation.")}</p>
          <button
            type="button"
            className="primary"
            disabled={!valid || busy}
            onClick={() => void save()}
          >
            {t(busy ? "Saving…" : picker ? "Save and select" : "Save")}
          </button>
        </fieldset>
      ) : (
        <>
          {picker ? (
            <p>
              {season || t("No season")} · {picker.value || "—"}
            </p>
          ) : (
            <div className="rosterLine">
              <label>
                {t("Season")}
                <select
                  disabled={busy}
                  value={season}
                  onChange={(event) => {
                    setSeason(event.target.value);
                    search("");
                    notify("");
                  }}
                >
                  {choices.map((s) => (
                    <option key={s} value={s}>
                      {s || t("No season")}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="secondary"
                disabled={waiting}
                onClick={() => {
                  notify("");
                  search("");
                  show(active === "players" ? "matches" : "players");
                }}
              >
                {t(active === "players" ? "Match old entries" : "Back to roster")}
              </button>
            </div>
          )}
          {active === "players" ? (
            <>
              <div className="rosterLine">
                <label>
                  {t("Search by name or number")}
                  <input type="search" value={filter} onChange={(e) => search(e.target.value)} />
                </label>
                {roster.coach && (
                  <button
                    type="button"
                    className="primary"
                    disabled={waiting}
                    onClick={() => start(blankPlayer(season))}
                  >
                    {t("New player")}
                  </button>
                )}
                {picker?.linked && (
                  <button type="button" className="secondary" onClick={() => pick(null)}>
                    {t("Remove link")}
                  </button>
                )}
              </div>
              {!waiting && !list.length && <p>{t("No matching players.")}</p>}
              <ul>
                {list.map((person) => (
                  <li key={person.id}>
                    <span>
                      <strong>{playerLabel(person)}</strong>{" "}
                      <small>
                        {person.id.slice(0, 8)}
                        {!person.active && " · " + t("Inactive")}
                      </small>
                    </span>
                    {picker ? (
                      <button
                        type="button"
                        className="secondary"
                        disabled={!person.active || waiting}
                        onClick={() => pick(person)}
                      >
                        {t(person.id === picker.linked ? "Selected" : "Select")}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="secondary"
                          disabled={waiting}
                          onClick={() => start(person)}
                        >
                          {t("Edit")}
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={waiting}
                          onClick={() => start(blankPlayer("", person), true)}
                        >
                          {t("Add season")}
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <MatchPlayers key={season} season={season} players={list} busy={busy} mark={mark} />
          )}
        </>
      )}
    </dialog>,
    document.body,
  );
}

export function LinkedName({ film, field }: { film: Film; field: string }) {
  const roster = useRoster();
  const { t } = useLocale();
  const id = film.player_links?.[field];
  if (!id) return null;
  const person = roster.get(film, id);
  return (
    <small className="linkedPlayer">
      <ActionIcon name="jersey" />
      {person ? playerLabel(person) : t("Linked player")}
    </small>
  );
}
