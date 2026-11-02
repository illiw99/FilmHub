"use client";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { apiJson } from "./api-client";
import type { Game, SessionType } from "./types";

export const sessionTypes: { value: SessionType; label: string }[] = [
  { value: "match", label: "Match" },
  { value: "training", label: "Training" },
  { value: "camp", label: "Camp" },
  { value: "other", label: "Other" },
];
export function sessionDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function SessionTitleForm({
  api,
  session,
  disabled,
  onSaved,
  onBusyChange,
}: {
  api: string;
  session: Game;
  disabled: boolean;
  onSaved: (session: Game) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [title, setTitle] = useState(session.title);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || saving || !title.trim()) return;
    setSaving(true);
    onBusyChange(true);
    setError("");
    try {
      const { opponent, session_type, event, participants, played_on, notes, tags } = session;
      const saved = await apiJson<Game>(`${api}/api/games/${session.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          opponent,
          session_type,
          event,
          participants,
          played_on,
          notes,
          tags,
        }),
      });
      setTitle(saved.title);
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save game title.");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }
  return (
    <form className="uploadGameTitle" onSubmit={save}>
      <label htmlFor={`upload-game-title-${id}`}>Game title</label>
      <div>
        <input
          id={`upload-game-title-${id}`}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={120}
          required
          disabled={disabled || saving}
        />
        <button
          type="submit"
          className="secondary"
          disabled={disabled || saving || !title.trim() || title.trim() === session.title}
        >
          {saving ? "Saving…" : "Save title"}
        </button>
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export default function SessionForm({
  api,
  session,
  suggestions,
  disabled,
  onSaved,
  onBusyChange,
}: {
  api: string;
  session?: Game;
  suggestions: string[];
  disabled?: boolean;
  onSaved: (session: Game) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [tags, setTags] = useState<string[]>(session?.tags || []);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [type, setType] = useState<SessionType>(session?.session_type || "match");
  const [event, setEvent] = useState(session?.event || "");
  const [participants, setParticipants] = useState(
    session?.participants || session?.opponent || "",
  );
  const [date, setDate] = useState(session?.played_on || "");
  const id = useId();
  function combinedTags() {
    const result = [...tags];
    for (const value of draft
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)) {
      if (!result.some((item) => item.toLowerCase() === value.toLowerCase())) result.push(value);
    }
    if (result.length > 20 || result.some((item) => item.length > 40))
      throw new Error("Use up to 20 tags, each no longer than 40 characters.");
    return result;
  }
  function addTag() {
    try {
      setTags(combinedTags());
      setDraft("");
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function tagKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addTag();
    }
  }
  const automaticTitle =
    [event.trim(), participants.trim(), date || ""].filter(Boolean).join(" · ") ||
    sessionTypes.find((item) => item.value === type)?.label;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = event.currentTarget,
      data = new FormData(form);
    let nextTags: string[];
    try {
      nextTags = combinedTags();
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setSaving(true);
    onBusyChange(true);
    try {
      const saved = await apiJson<Game>(`${api}/api/games${session ? `/${session.id}` : ""}`, {
        method: session ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: String(data.get("title") || "").trim() || null,
          opponent: session?.opponent || "",
          session_type: type,
          event: String(data.get("event") || ""),
          participants: String(data.get("participants") || ""),
          played_on: date || null,
          notes: String(data.get("notes") || ""),
          tags: nextTags,
        }),
      });
      setTags(nextTags);
      setDraft("");
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save session.");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }
  return (
    <form className="sessionForm" onSubmit={submit}>
      <fieldset disabled={disabled || saving || !api}>
        <div className="sessionFormGrid">
          <div>
            <label htmlFor={`session-type-${id}`}>Type</label>
            <select
              id={`session-type-${id}`}
              value={type}
              onChange={(e) => setType(e.target.value as SessionType)}
            >
              {sessionTypes.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`session-date-${id}`}>Date played / recorded</label>
            <input
              id={`session-date-${id}`}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor={`session-event-${id}`}>Competition / event</label>
            <input
              id={`session-event-${id}`}
              name="event"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              maxLength={120}
              placeholder="FLA2026 or Summer Camp"
            />
          </div>
          <div>
            <label htmlFor={`session-participants-${id}`}>Teams / participants</label>
            <input
              id={`session-participants-${id}`}
              name="participants"
              value={participants}
              onChange={(e) => setParticipants(e.target.value)}
              maxLength={240}
              placeholder="Vienna vs Graz, or your team"
            />
          </div>
        </div>
        <label htmlFor={`session-title-${id}`}>
          Title <span>(optional)</span>
        </label>
        <input
          id={`session-title-${id}`}
          name="title"
          defaultValue={session?.title || ""}
          maxLength={120}
          placeholder={automaticTitle}
        />
        <small>Leave blank to generate a title from the event, participants and date.</small>
        <label htmlFor={`session-tags-${id}`}>Tags</label>
        <div className="sessionTags">
          {tags.map((tag) => (
            <span className="sessionTag" key={tag.toLowerCase()}>
              {tag}
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => setTags((items) => items.filter((item) => item !== tag))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="tagEntry">
          <input
            id={`session-tags-${id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={tagKey}
            list={`tag-suggestions-${id}`}
            placeholder="Women, Men, U16…"
          />
          <button type="button" className="secondary" onClick={addTag}>
            Add tag
          </button>
        </div>
        <datalist id={`tag-suggestions-${id}`}>
          {suggestions
            .filter((tag) => !tags.some((item) => item.toLowerCase() === tag.toLowerCase()))
            .map((tag) => (
              <option key={tag.toLowerCase()} value={tag} />
            ))}
        </datalist>
        <small>
          Choose a suggestion or enter any tag. Press Enter or separate tags with commas.
        </small>
        <label htmlFor={`session-notes-${id}`}>
          Notes <span>(optional)</span>
        </label>
        <textarea
          id={`session-notes-${id}`}
          name="notes"
          maxLength={4000}
          defaultValue={session?.notes || ""}
          rows={3}
        />
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary">
          {saving ? "Saving…" : session ? "Save session" : "Create session"}
        </button>
      </fieldset>
    </form>
  );
}
