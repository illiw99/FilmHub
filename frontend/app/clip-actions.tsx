import { useEffect, useRef, useState } from "react";
import { apiJson } from "./api-client";
import type { Film, Game } from "./types";

export default function ClipActions({
  api,
  film,
  games,
  plays,
  onSave,
  onDelete,
  onClose,
}: {
  api: string;
  film: Film;
  games: Game[];
  plays: Film[];
  onSave: (updated: Film[]) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(film.title);
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  async function save(path: string, method: string, body: object) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await apiJson<Film | Film[]>(api + path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      onSave(Array.isArray(updated) ? updated : [updated]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update this clip.");
    } finally {
      setBusy(false);
    }
  }
  const index = plays.findIndex((item) => item.id === film.id);
  function reorder(offset: number) {
    const ids = plays.map((item) => item.id);
    [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
    void save("/api/plays/order", "POST", { game_id: film.game_id, film_ids: ids });
  }
  return (
    <dialog
      className="clipActionsDialog"
      ref={dialog}
      aria-labelledby="clip-action-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialogHeading">
        <h2 id="clip-action-title">{film.title}</h2>
        <button
          className="secondary"
          disabled={busy}
          onClick={onClose}
          aria-label="Close clip actions"
        >
          ×
        </button>
      </div>
      <fieldset disabled={busy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(`/api/films/${film.id}`, "PATCH", { title: title.trim() });
          }}
        >
          <label>
            Clip name
            <input
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <button className="secondary" disabled={!title.trim() || title.trim() === film.title}>
            Rename clip
          </button>
        </form>
        <label>Game order</label>
        <div className="orderButtons">
          <button className="secondary" disabled={index <= 0} onClick={() => reorder(-1)}>
            ↑ Earlier
          </button>
          <button
            className="secondary"
            disabled={index >= plays.length - 1}
            onClick={() => reorder(1)}
          >
            ↓ Later
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (destination)
              void save(`/api/films/${film.id}/game`, "POST", { game_id: destination });
          }}
        >
          <label>
            Destination game
            <select value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="">Choose game</option>
              {games
                .filter((game) => game.id !== film.game_id)
                .map((game) => (
                  <option key={game.id} value={game.id}>
                    {game.title}
                    {game.played_on ? ` · ${game.played_on}` : ""}
                  </option>
                ))}
            </select>
          </label>
          <button className="secondary" disabled={!destination}>
            {film.game_id ? "Move clip" : "Assign to game"}
          </button>
        </form>
        <button
          className="secondary"
          disabled={film.status === "processing" || film.status === "deleting"}
          onClick={() => {
            onClose();
            onDelete();
          }}
        >
          Delete clip
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
