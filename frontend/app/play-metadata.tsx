"use client";
import { useState, type FormEvent } from "react";
import { apiJson } from "./api-client";
import type { Film } from "./types";

const callFields = [
  ["formation", "Formation"],
  ["offense_call", "O# Call"],
  ["defense_call", "D# Call"],
  ["result", "Result"],
] as const;

export type PlayDraft = Record<
  | "down"
  | "distance"
  | "formation"
  | "offense_call"
  | "defense_call"
  | "result"
  | "tags"
  | "comment",
  string
>;
export function playDraft(film: Film): PlayDraft {
  return {
    down: String(film.down ?? ""),
    distance: String(film.distance ?? ""),
    formation: film.formation,
    offense_call: film.offense_call,
    defense_call: film.defense_call,
    result: film.result,
    tags: film.tags.filter((tag) => tag.toLowerCase() !== "review").join(", "),
    comment: film.comment,
  };
}

export default function PlayMetadata({
  api,
  film,
  films,
  canEdit = false,
  disabled,
  draft,
  onDraftChange,
  onBusyChange,
  onSaved,
}: {
  api: string;
  film: Film;
  films: Film[];
  canEdit?: boolean;
  disabled: boolean;
  draft?: PlayDraft;
  onDraftChange: (draft: PlayDraft | undefined) => void;
  onBusyChange: (busy: boolean) => void;
  onSaved: (film: Film) => void;
}) {
  const values = draft ?? playDraft(film);
  const [error, setError] = useState("");
  function changeField(key: keyof PlayDraft, value: string) {
    const next = { ...values, [key]: value };
    const saved = playDraft(film);
    onDraftChange(
      (Object.keys(saved) as (keyof PlayDraft)[]).every((field) => next[field] === saved[field])
        ? undefined
        : next,
    );
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || disabled) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) || "").trim();
    const payload = {
      down: text("down") ? Number(text("down")) : null,
      distance: text("distance") ? Number(text("distance")) : null,
      formation: text("formation"),
      offense_call: text("offense_call"),
      defense_call: text("defense_call"),
      result: text("result"),
      tags: [
        ...text("tags")
          .split(",")
          .map((tag) => tag.trim())
          .filter((tag) => tag && tag.toLowerCase() !== "review"),
        ...film.tags.filter((tag) => tag.toLowerCase() === "review"),
      ],
      comment: text("comment"),
    };
    onBusyChange(true);
    setError("");
    try {
      onSaved(
        await apiJson<Film>(`${api}/api/films/${film.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save play information.");
    } finally {
      onBusyChange(false);
    }
  }
  if (!canEdit)
    return (
      <section className="playMetadata" aria-label={`Play information for ${film.title}`}>
        <h3>Play information · {film.title}</h3>
        <dl className="playMetadataFields">
          <div>
            <dt>Down &amp; Distance</dt>
            <dd>
              {film.down === 0 ? "PAT" : (film.down ?? "—")} &amp; {film.distance ?? "—"}
            </dd>
          </div>
          {callFields.map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{film[key] || "—"}</dd>
            </div>
          ))}
          <div>
            <dt>Tags</dt>
            <dd>{film.tags.join(", ") || "—"}</dd>
          </div>
          <div className="playCommentField">
            <dt>Comment</dt>
            <dd>{film.comment || "—"}</dd>
          </div>
        </dl>
      </section>
    );
  return (
    <form
      className="playMetadata"
      onSubmit={save}
      onReset={(event) => {
        event.preventDefault();
        setError("");
        onDraftChange(undefined);
      }}
      aria-label={`Play information for ${film.title}`}
    >
      <h3>
        Play information · {film.title}
        {draft && <span className="draftLabel">Unsaved</span>}
      </h3>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <fieldset disabled={disabled}>
        <div className="playMetadataFields">
          <label>
            Down
            <select
              name="down"
              onChange={(event) => changeField("down", event.target.value)}
              value={values.down}
            >
              <option value="">—</option>
              {[1, 2, 3, 4].map((down) => (
                <option key={down} value={down}>
                  {down}
                </option>
              ))}
              <option value={0}>PAT</option>
            </select>
          </label>
          <label>
            Distance (yards)
            <input
              name="distance"
              type="number"
              min="0"
              max="2147483647"
              step="1"
              onChange={(event) => changeField("distance", event.target.value)}
              value={values.distance}
            />
          </label>
          {callFields.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                maxLength={120}
                onChange={(event) => changeField(key, event.target.value)}
                value={values[key]}
                list={`play-${key}-suggestions`}
              />
              <datalist id={`play-${key}-suggestions`}>
                {[...new Set(films.map((item) => item[key]).filter(Boolean))]
                  .sort()
                  .map((value) => (
                    <option key={value} value={value} />
                  ))}
              </datalist>
            </label>
          ))}
          <label>
            Tags
            <input
              name="tags"
              title="Comma-separated; up to 20 tags, 40 characters each. Use the star to manage the Review tag."
              placeholder="Comma-separated"
              onChange={(event) => changeField("tags", event.target.value)}
              value={values.tags}
            />
          </label>
          <label className="playCommentField">
            Comment
            <textarea
              name="comment"
              rows={1}
              maxLength={4000}
              onChange={(event) => changeField("comment", event.target.value)}
              value={values.comment}
            />
          </label>
        </div>
        <div className="playMetadataActions">
          <button className="primary" type="submit">
            Save play information
          </button>
          <button className="secondary" type="reset">
            Reset changes
          </button>
        </div>
      </fieldset>
    </form>
  );
}
