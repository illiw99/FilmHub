"use client";

import { useState } from "react";
import ClipActions from "./clip-actions";
import UploadPlays from "./upload-plays";
import { useLocale } from "./locale";
import type { Film, Game } from "./types";

export default function VideoManager({
  api,
  films,
  games,
  busy,
  loading,
  error,
  message,
  onBusyChange,
  onUploaded,
  onChanged,
  onDelete,
  onPendingChange,
}: {
  api: string;
  films: Film[];
  games: Game[];
  busy: boolean;
  loading: boolean;
  error: string;
  message: string;
  onBusyChange: (busy: boolean) => void;
  onUploaded: (film: Film) => void;
  onChanged: (films: Film[]) => void;
  onDelete: (film: Film) => void;
  onPendingChange: (count: number) => void;
}) {
  const { t } = useLocale();
  const [destination, setDestination] = useState("");
  const [filter, setFilter] = useState("*");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = films.find((film) => film.id === selectedId);
  const ordered = [...films].sort(
    (a, b) =>
      a.position - b.position ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  );
  const visible = ordered.filter((film) => filter === "*" || (film.game_id || "") === filter);
  return (
    <section className="videoManager" aria-label={t("Video management")}>
      <h1>{t("Manage videos")}</h1>
      <details className="libraryDetails">
        <summary>{t("Upload videos")}</summary>
        <label>
          {t("Upload destination")}
          <select
            value={destination}
            disabled={busy || loading}
            onChange={(event) => setDestination(event.target.value)}
          >
            <option value="">{t("Ungrouped")}</option>
            {games.map((game) => (
              <option value={game.id} key={game.id}>
                {game.title}
              </option>
            ))}
          </select>
        </label>
        <UploadPlays
          api={api}
          gameId={destination}
          disabled={loading || busy}
          onBusyChange={onBusyChange}
          onUploaded={onUploaded}
          onPendingChange={onPendingChange}
        />
      </details>
      <label>
        {t("Sessions")}
        <select value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="*">{t("All sessions")}</option>
          <option value="">{t("Ungrouped")}</option>
          {games.map((game) => (
            <option value={game.id} key={game.id}>
              {game.title}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {loading ? (
        <p role="status">{t("Loading plays…")}</p>
      ) : !visible.length ? (
        <p>{t("No videos.")}</p>
      ) : (
        <ul className="videoManagerList">
          {visible.map((film) => (
            <li key={film.id}>
              <span className="videoManagerTitle">
                <strong>{film.title}</strong>
                <small>
                  {games.find((game) => game.id === film.game_id)?.title || t("Ungrouped")}
                </small>
              </span>
              <span>{t(film.status)}</span>
              <button
                type="button"
                className="secondary videoManagerAction"
                disabled={busy || film.status === "deleting"}
                aria-label={`${t("Video actions")}: ${film.title} · ${games.find((game) => game.id === film.game_id)?.title || t("Ungrouped")}`}
                title={t("Video actions")}
                onClick={() => setSelectedId(film.id)}
              >
                ⋯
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
