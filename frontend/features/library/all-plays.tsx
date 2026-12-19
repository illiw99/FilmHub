"use client";
import ActionIcon from "../../components/action-icon";
import SegmentedChoice from "../../components/segmented-choice";
import { IconButton } from "../../components/ui";
import { useEffect, useRef, useState } from "react";
import FilmReview, { ControlIcon, ShortcutHelp } from "../film/film-review";
import { PlayFilters, matchesPlay, type FilterField, filterGroups } from "./play-filters";
import { sessionTypes } from "./session-form";
import type { Film, Game } from "../../lib/types";
import { useLocale } from "../../lib/locale";
import SavedViews from "./saved-views";

export type LibraryPlayFilters = {
  query: string;
  fields: Partial<Record<FilterField, string>>;
  exact: FilterField[];
  group: keyof typeof filterGroups;
  sessions: string[];
  type: string;
  sessionTags: string[];
  playTags: string[];
};
export const emptyLibraryPlayFilters = (): LibraryPlayFilters => ({
  query: "",
  fields: {},
  exact: [],
  group: "General",
  sessions: [],
  type: "",
  sessionTags: [],
  playTags: [],
});

export default function AllPlays({
  films,
  api,
  games,
  filters: f,
  setFilters,
  loading,
  error,
  onOpen,
  selectedId,
  setSelectedId,
  teamKey,
  canEdit,
}: {
  films: Film[];
  api: string;
  games: Game[];
  filters: LibraryPlayFilters;
  setFilters: React.Dispatch<React.SetStateAction<LibraryPlayFilters>>;
  loading: boolean;
  error: string;
  onOpen: (film: Film) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  teamKey: string;
  canEdit: boolean;
}) {
  const { t, locale } = useLocale();
  const sessionSearchInput = useRef<HTMLInputElement>(null);
  const [sessionSearch, setSessionSearch] = useState("");
  const [mediaErrorId, setMediaErrorId] = useState<string | null>(null);
  const [playIntent, setPlayIntent] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const set = <K extends keyof LibraryPlayFilters>(
    key: K,
    value: React.SetStateAction<LibraryPlayFilters[K]>,
  ) =>
    setFilters((current) => ({
      ...current,
      [key]:
        typeof value === "function"
          ? (value as (previous: LibraryPlayFilters[K]) => LibraryPlayFilters[K])(current[key])
          : value,
    }));
  const toggle = (key: "sessions" | "sessionTags" | "playTags", value: string) =>
    set(key, (current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  const sessionTags = [...new Set(games.flatMap((game) => game.tags))].sort();
  const playTags = [...new Set(films.flatMap((film) => film.tags))].sort();
  const sessionQuery = sessionSearch.trim().toLocaleLowerCase();
  const matchingGames = games.filter((game) =>
    game.title.toLocaleLowerCase().includes(sessionQuery),
  );
  const showUngrouped =
    films.some((film) => !film.game_id) &&
    t("Ungrouped").toLocaleLowerCase().includes(sessionQuery);
  const matchCount = matchingGames.length + Number(showUngrouped);
  const visible = films.filter((film) => {
    const game = games.find((item) => item.id === film.game_id);
    return (
      film.status !== "deleting" &&
      matchesPlay(film, f.query, f.fields, f.exact) &&
      (!f.sessions.length || f.sessions.includes(film.game_id || "")) &&
      (!f.type || game?.session_type === f.type) &&
      f.sessionTags.every((tag) => game?.tags.includes(tag)) &&
      f.playTags.every((tag) => film.tags.includes(tag))
    );
  });
  const selected = visible.find((film) => film.id === selectedId) || visible[0];
  const selectedIndex = selected ? visible.findIndex((film) => film.id === selected.id) : -1;
  useEffect(() => {
    if ((selected?.id || null) !== selectedId) {
      setSelectedId(selected?.id || null);
      setPlayIntent(false);
      setMediaErrorId(null);
    }
  }, [selected?.id, selectedId, setSelectedId]);
  function choose(film: Film, autoplay: boolean) {
    setMediaErrorId(null);
    setPlayIntent(autoplay);
    setSelectedId(film.id);
    setAttempt((value) => value + 1);
  }
  function move(offset: number, autoplay = true) {
    const film = visible[selectedIndex + offset];
    if (film) choose(film, autoplay);
    else setPlayIntent(false);
  }
  const positionLabel =
    locale === "de"
      ? `Spielzug ${selectedIndex + 1} von ${visible.length}`
      : `Play ${selectedIndex + 1} of ${visible.length}`;
  const previewAvailable =
    selected &&
    (selected.status === "original" || selected.status === "ready") &&
    mediaErrorId !== selected.id;
  const playerHeader = selected && (
    <div className="sectionTitle allPlaysHeader">
      <h3>
        <span>{games.find((game) => game.id === selected.game_id)?.title || t("Ungrouped")}</span>
        {" · "}
        {selected.title}
      </h3>
      <div className="playTitleMeta">
        <small className="playPosition" aria-label={positionLabel} title={positionLabel}>
          {selectedIndex + 1} / {visible.length}
        </small>
        <button type="button" className="secondary" onClick={() => onOpen(selected)}>
          {t("Open in session")}
        </button>
        {previewAvailable && <ShortcutHelp />}
      </div>
    </div>
  );
  return (
    <section className="allPlays">
      <section className="clipFilterRegister" aria-label={t("All play filters")}>
        <SavedViews
          teamKey={teamKey}
          canEdit={canEdit}
          filters={f}
          onRestore={(filters) => {
            setFilters(filters);
            setSessionSearch("");
          }}
        />
        <PlayFilters
          films={films}
          fields={f.fields}
          setFields={(value) => set("fields", value)}
          exact={f.exact}
          setExact={(value) => set("exact", value)}
          group={f.group}
          setGroup={(value) => set("group", value)}
        />
        <label className="allPlaysSearch">
          {t("Search plays")}
          <input
            type="search"
            value={f.query}
            onChange={(event) => set("query", event.target.value)}
            placeholder={t("Search plays, calls, tags or comments")}
          />
        </label>
        <div className="allPlaysFilters">
          <fieldset>
            <legend>{t("Sessions")}</legend>
            <label className="srOnly" htmlFor="find-session">
              {t("Find session")}
            </label>
            <div className="sessionSearch">
              <ActionIcon name="search" />
              <input
                id="find-session"
                placeholder={t("Find session")}
                ref={sessionSearchInput}
                type="search"
                value={sessionSearch}
                onChange={(event) => setSessionSearch(event.target.value)}
              />
              {sessionSearch && (
                <IconButton
                  label={t("Clear session search")}
                  onClick={() => {
                    setSessionSearch("");
                    sessionSearchInput.current?.focus();
                  }}
                >
                  <ActionIcon name="close" />
                </IconButton>
              )}
            </div>
            <p className="sessionSearchCount" role="status">
              {matchCount
                ? locale === "de"
                  ? `${matchCount} passende ${matchCount === 1 ? "Einheit" : "Einheiten"}`
                  : `${matchCount} matching ${matchCount === 1 ? "session" : "sessions"}`
                : t("No sessions match.")}
            </p>
            <div className="allPlaysFilterChoices">
              {matchingGames.map((game) => (
                <label key={game.id}>
                  <input
                    type="checkbox"
                    checked={f.sessions.includes(game.id)}
                    onChange={() => toggle("sessions", game.id)}
                  />{" "}
                  {game.title}
                </label>
              ))}
              {f.sessions
                .filter((id) => id && !games.some((game) => game.id === id))
                .map((id) => (
                  <label key={id}>
                    <input type="checkbox" checked onChange={() => toggle("sessions", id)} />{" "}
                    {t("Missing session")}: {id}
                  </label>
                ))}
              {(showUngrouped || f.sessions.includes("")) && (
                <label>
                  <input
                    type="checkbox"
                    checked={f.sessions.includes("")}
                    onChange={() => toggle("sessions", "")}
                  />{" "}
                  {t("Ungrouped")}
                </label>
              )}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t("Session type")}</legend>
            <SegmentedChoice
              label={t("Session type")}
              showLabel={false}
              options={[{ value: "", label: "All types" }, ...sessionTypes]}
              value={f.type}
              onChange={(next) => set("type", next)}
            />
          </fieldset>
          <fieldset>
            <legend>{t("Session tags")}</legend>
            <div className="allPlaysFilterChoices">
              {[...new Set([...sessionTags, ...f.sessionTags])].map((tag) => (
                <label key={tag}>
                  <input
                    type="checkbox"
                    checked={f.sessionTags.includes(tag)}
                    onChange={() => toggle("sessionTags", tag)}
                  />{" "}
                  {tag}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t("Play tags")}</legend>
            <div className="allPlaysFilterChoices">
              {[...new Set([...playTags, ...f.playTags])].map((tag) => (
                <label key={tag}>
                  <input
                    type="checkbox"
                    checked={f.playTags.includes(tag)}
                    onChange={() => toggle("playTags", tag)}
                  />{" "}
                  {tag}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <button
          type="button"
          className="secondary allPlaysClear labelledTool"
          onClick={() => setFilters(emptyLibraryPlayFilters())}
        >
          <ActionIcon name="reset" /> {t("Clear filters")}
        </button>
      </section>
      {loading ? (
        <p role="status">{t("Loading plays…")}</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !visible.length ? (
        <p>{t("No plays match your filters.")}</p>
      ) : (
        <div className="allPlaysWorkspace">
          <section className="cinemaPlayer allPlaysViewer" aria-label={t("Selected play")}>
            {selected && (
              <>
                {!previewAvailable ? (
                  <>
                    {playerHeader}
                    <div className="allPlaysUnavailable">
                      <p role="status">{t("Preview unavailable.")}</p>
                      <div className="allPlaysTransport">
                        <button
                          type="button"
                          className="secondary"
                          disabled={selectedIndex <= 0}
                          onClick={() => move(-1)}
                          aria-label={t("Previous play")}
                          title={t("Previous play")}
                        >
                          <ControlIcon name="previous" />
                        </button>
                        {mediaErrorId === selected.id && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => choose(selected, false)}
                          >
                            {t("Retry playback")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary"
                          disabled={selectedIndex >= visible.length - 1}
                          onClick={() => move(1)}
                          aria-label={t("Next play")}
                          title={t("Next play")}
                        >
                          <ControlIcon name="next" />
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <FilmReview
                    key={`${selected.id}:${attempt}`}
                    api={api}
                    film={selected}
                    focusMode
                    playerHeader={playerHeader}
                    canPrevious={selectedIndex > 0}
                    canNext={selectedIndex < visible.length - 1}
                    autoPlay={playIntent && selected.id === selectedId}
                    onPrevious={() => move(-1)}
                    onNext={() => move(1)}
                    onFinished={() => move(1)}
                    onPlaybackError={() => {
                      setPlayIntent(false);
                      setMediaErrorId(selected.id);
                    }}
                  />
                )}
              </>
            )}
          </section>
          <ul className="allPlaysList" aria-label={t("Clip library")}>
            {visible.map((film) => {
              const game = games.find((item) => item.id === film.game_id);
              return (
                <li key={film.id}>
                  <button
                    type="button"
                    className="secondary"
                    aria-pressed={selected?.id === film.id}
                    aria-current={selected?.id === film.id ? "true" : undefined}
                    onClick={() => choose(film, false)}
                  >
                    <strong>{film.title}</strong>
                    <span>
                      {game?.title || t("Ungrouped")} · {t(film.status)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
