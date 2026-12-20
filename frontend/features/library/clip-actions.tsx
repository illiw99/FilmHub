import { useConfirm } from "../../components/confirmation";
import ActionIcon from "../../components/action-icon";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../../components/ui";
import { apiJson } from "../../lib/api-client";
import type { Film, Game } from "../../lib/types";
import { useLocale } from "../../lib/locale";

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
  const { t, locale } = useLocale();
  const confirm = useConfirm(JSON.stringify([film.id, film.status, film.title]));
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(film.title);
  const [tags, setTags] = useState(film.tags.join(", "));
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    node?.showModal();
    return () => {
      node?.close();
      setTimeout(() => previous?.focus(), 0);
    };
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
      setError(e instanceof Error ? e.message : t("Could not update this clip."));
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
        <IconButton label={t("Close clip actions")} disabled={busy} onClick={onClose}>
          <ActionIcon name="close" />
        </IconButton>
      </div>
      <fieldset disabled={busy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(`/api/films/${film.id}`, "PATCH", { title: title.trim() });
          }}
        >
          <label>
            {t("Clip name")}
            <input
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <Button variant="secondary" disabled={!title.trim() || title.trim() === film.title}>
            {t("Rename clip")}
          </Button>
        </form>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(`/api/films/${film.id}`, "PATCH", {
              tags: tags
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean),
            });
          }}
        >
          <label>
            {t("Play tags (comma separated)")}
            <input value={tags} onChange={(e) => setTags(e.target.value)} />
          </label>
          <Button variant="secondary">{t("Save tags")}</Button>
        </form>
        <label>{t("Game order")}</label>
        <div className="orderButtons">
          <Button
            variant="secondary"
            disabled={index <= 0 || plays.some((play) => play.status === "deleting")}
            className="labelledTool"
            onClick={() => reorder(-1)}
          >
            <ActionIcon name="up" /> {t("Earlier")}
          </Button>
          <Button
            variant="secondary"
            disabled={
              index < 0 ||
              index >= plays.length - 1 ||
              plays.some((play) => play.status === "deleting")
            }
            className="labelledTool"
            onClick={() => reorder(1)}
          >
            <ActionIcon name="down" /> {t("Later")}
          </Button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (destination)
              void save(`/api/films/${film.id}/game`, "POST", { game_id: destination });
          }}
        >
          <label>
            {t("Destination game")}
            <select value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="">{t("Choose game")}</option>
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
          <Button variant="secondary" disabled={!destination}>
            {t(film.game_id ? "Move clip" : "Assign to game")}
          </Button>
        </form>
        <Button
          variant="secondary"
          disabled={film.status === "processing" || film.status === "deleting"}
          onClick={async () => {
            if (
              !(await confirm(
                "Delete clip",
                locale === "de"
                  ? `„${film.title}“ dauerhaft löschen? Originalvideo, bearbeitete Kopie, Segmente und Kommentare werden entfernt. Dies kann nicht rückgängig gemacht werden.`
                  : `Permanently delete “${film.title}”? Its original video, processed copy, saved segments and comments will be removed. This cannot be undone.`,
              ))
            )
              return;
            onClose();
            onDelete();
          }}
        >
          {t("Delete clip")}
        </Button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
