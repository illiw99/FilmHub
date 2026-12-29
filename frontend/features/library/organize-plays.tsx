"use client";
import { Button } from "../../components/ui";
import { useState } from "react";
import { apiJson } from "../../lib/api-client";
import SessionForm from "./session-form";
import SessionDialog from "./session-dialog";
import { useClipNames, gameOrder, useSessionLabels } from "./session-labels";
import { useLocale } from "../../lib/locale";
import type { Film, Game } from "../../lib/types";

export default function OrganizePlays({
  api,
  films,
  sessions,
  suggestions,
  disabled,
  onSessionSaved,
  onAssigned,
  onBusyChange,
}: {
  api: string;
  films: Film[];
  sessions: Game[];
  suggestions: string[];
  disabled?: boolean;
  onSessionSaved: (session: Game) => void;
  onAssigned: (films: Film[]) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const { names: sessionNames } = useSessionLabels(sessions);
  const clipName = useClipNames(films);
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [createNew, setCreateNew] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const candidates = films
    .filter((film) => !film.game_id && film.status !== "deleting")
    .sort(gameOrder);
  const available = new Set(candidates.map((film) => film.id));
  const chosen = selected.filter((id) => available.has(id));
  async function assign() {
    if (!target || !chosen.length) return;
    onBusyChange(true);
    setError("");
    setMessage("");
    try {
      const moved = await apiJson<Film[]>(`${api}/api/films/assign-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game_id: target, film_ids: chosen }),
      });
      onAssigned(moved);
      setSelected([]);
      setMessage(
        locale === "de"
          ? `${moved.length} ${moved.length === 1 ? "Spielzug" : "Spielzüge"} der Einheit zugeordnet.`
          : `${moved.length} plays assigned to the session.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not organize plays."));
    } finally {
      onBusyChange(false);
    }
  }
  return (
    <details className="organizePlays libraryDetails">
      <summary>
        {t("Organize ungrouped uploads")} ({candidates.length})
      </summary>
      <p>{t("Select plays and assign them together to an existing or new film session.")}</p>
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
      <fieldset disabled={disabled || !api}>
        <div className="organizeActions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setSelected(candidates.slice(0, 1000).map((film) => film.id))}
          >
            {t("Select all")}
            {candidates.length > 1000
              ? locale === "de"
                ? " (erste 1.000)"
                : " (first 1,000)"
              : ""}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setSelected([])}>
            {t("Clear selection")}
          </Button>
          <span>
            {chosen.length} {locale === "de" ? "ausgewählt" : "selected"}
          </span>
        </div>
        <div className="organizeList">
          {candidates.length === 0 ? (
            <p>{t("No ungrouped plays.")}</p>
          ) : (
            candidates.map((film) => (
              <label key={film.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(film.id)}
                  disabled={!chosen.includes(film.id) && chosen.length >= 1000}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, film.id]
                        : current.filter((id) => id !== film.id),
                    )
                  }
                />
                <span>{clipName(film)}</span>
              </label>
            ))
          )}
        </div>
        <label htmlFor="organize-session">{t("Destination session")}</label>
        <select id="organize-session" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{t("Choose a session")}</option>
          {sessions.map((session) => (
            <option key={session.id} value={session.id}>
              {sessionNames.get(session.id)}
            </option>
          ))}
        </select>
        <Button type="button" variant="secondary" onClick={() => setCreateNew((value) => !value)}>
          {t(createNew ? "Close new session" : "Create a new session")}
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={!target || !chosen.length || chosen.length > 1000}
          onClick={assign}
        >
          {locale === "de"
            ? `${chosen.length || "Ausgewählte"} ${chosen.length === 1 ? "Spielzug" : "Spielzüge"} zuordnen`
            : `Assign ${chosen.length || "selected"} plays`}
        </Button>
      </fieldset>
      {createNew && (
        <SessionDialog
          title={t("New session")}
          busy={!!disabled}
          onClose={() => setCreateNew(false)}
        >
          <SessionForm
            api={api}
            onCancel={() => setCreateNew(false)}
            suggestions={suggestions}
            disabled={disabled}
            onBusyChange={onBusyChange}
            onSaved={(session) => {
              onSessionSaved(session);
              setTarget(session.id);
              setCreateNew(false);
              setMessage(t("Session created. Assign your selected plays above."));
            }}
          />
        </SessionDialog>
      )}
    </details>
  );
}
