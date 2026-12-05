"use client";
import { useState } from "react";
import { PlayFilters, matchesPlay, type FilterField, filterGroups } from "./play-filters";
import { sessionTypes } from "./session-form";
import type { Film, Game } from "./types";
import { useLocale, type TranslationKey } from "./locale";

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
}: {
  films: Film[];
  api: string;
  games: Game[];
  filters: LibraryPlayFilters;
  setFilters: React.Dispatch<React.SetStateAction<LibraryPlayFilters>>;
  loading: boolean;
  error: string;
  onOpen: (film: Film) => void;
}) {
  const { t } = useLocale();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mediaErrorId, setMediaErrorId] = useState<string | null>(null);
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
  const selected = visible.find((film) => film.id === selectedId);
  return (
    <section className="allPlays">
      <h1>{t("All plays")}</h1>
      <section className="clipFilterRegister" aria-label="All play filters">
        <PlayFilters
          films={films}
          fields={f.fields}
          setFields={(value) => set("fields", value)}
          exact={f.exact}
          setExact={(value) => set("exact", value)}
          group={f.group}
          setGroup={(value) => set("group", value)}
        />
        <label>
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
            {games.map((game) => (
              <label key={game.id}>
                <input
                  type="checkbox"
                  checked={f.sessions.includes(game.id)}
                  onChange={() => toggle("sessions", game.id)}
                />{" "}
                {game.title}
              </label>
            ))}
            {films.some((film) => !film.game_id) && (
              <label>
                <input
                  type="checkbox"
                  checked={f.sessions.includes("")}
                  onChange={() => toggle("sessions", "")}
                />{" "}
                {t("Ungrouped")}
              </label>
            )}
          </fieldset>
          <label>
            {t("Session type")}
            <select value={f.type} onChange={(event) => set("type", event.target.value)}>
              <option value="">{t("All types")}</option>
              {sessionTypes.map((type) => (
                <option key={type.value} value={type.value}>
                  {t(type.label as TranslationKey)}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>{t("Session tags")}</legend>
            {sessionTags.map((tag) => (
              <label key={tag}>
                <input
                  type="checkbox"
                  checked={f.sessionTags.includes(tag)}
                  onChange={() => toggle("sessionTags", tag)}
                />{" "}
                {tag}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>{t("Play tags")}</legend>
            {playTags.map((tag) => (
              <label key={tag}>
                <input
                  type="checkbox"
                  checked={f.playTags.includes(tag)}
                  onChange={() => toggle("playTags", tag)}
                />{" "}
                {tag}
              </label>
            ))}
          </fieldset>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => setFilters(emptyLibraryPlayFilters())}
        >
          {t("Clear filters")}
        </button>
      </section>
      {selected && (
        <section className="allPlaysPreview" aria-label={t("Play preview")}>
          <strong>{selected.title}</strong>
          {(selected.status !== "original" && selected.status !== "ready") ||
          mediaErrorId === selected.id ? (
            <p role="status">{t("Preview unavailable.")}</p>
          ) : (
            <video
              key={selected.id}
              controls
              playsInline
              preload="metadata"
              crossOrigin="use-credentials"
              aria-label={t("Play preview")}
              src={`${api}/api/films/${encodeURIComponent(selected.id)}/video`}
              onError={() => setMediaErrorId(selected.id)}
            />
          )}
          <button type="button" className="primary" onClick={() => onOpen(selected)}>
            {t("Open in session")}
          </button>
        </section>
      )}
      {loading ? (
        <p role="status">{t("Loading plays…")}</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !visible.length ? (
        <p>{t("No plays match your filters.")}</p>
      ) : (
        <ul className="allPlaysList">
          {visible.map((film) => {
            const game = games.find((item) => item.id === film.game_id);
            return (
              <li key={film.id}>
                <button
                  type="button"
                  className="secondary"
                  aria-pressed={selectedId === film.id}
                  onClick={() => {
                    setMediaErrorId(null);
                    setSelectedId(film.id);
                  }}
                >
                  <strong>{film.title}</strong>
                  <span>
                    {game?.title || t("Ungrouped")} · {film.status}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
