"use client";
import SessionTransfer, { type TransferOptions } from "./session-transfer";
import ActionIcon from "../../components/action-icon";
import { Button } from "../../components/ui";
import type { Choice } from "../../components/segmented-choice";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { apiJson } from "../../lib/api-client";
import type { Game, SessionType } from "../../lib/types";
import { useLocale, type TranslationKey } from "../../lib/locale";

export const sessionTypes: { value: SessionType; label: Choice["label"] }[] = [
  { value: "match", label: "Match" },
  { value: "training", label: "Training" },
  { value: "camp", label: "Camp" },
  { value: "scout", label: "Scout" },
  { value: "other", label: "Other" },
];
export function sessionDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function SessionForm({
  api,
  session,
  suggestions,
  disabled,
  onSaved,
  onBusyChange,
  onCancel,
  transfer,
}: {
  transfer?: TransferOptions;
  api: string;
  session?: Game;
  suggestions: string[];
  disabled?: boolean;
  onSaved: (session: Game) => void;
  onBusyChange: (busy: boolean) => void;
  onCancel?: () => void;
}) {
  const { t, locale } = useLocale();
  const transferTrigger = useRef<HTMLButtonElement>(null);
  const [transferring, setTransferring] = useState(false);
  const [tags, setTags] = useState<string[]>(session?.tags || []);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [type, setType] = useState<SessionType>(session?.session_type || "match");
  const [event, setEvent] = useState(session?.event || "");
  const [participants, setParticipants] = useState(
    session?.participants || session?.opponent || "",
  );
  const [date, setDate] = useState(() => {
    if (session) return session.played_on || "";
    const today = new Date();
    return [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
  });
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
      throw new Error(t("Use up to 20 tags, each no longer than 40 characters."));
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
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = event.currentTarget,
      data = new FormData(form);
    const title = String(data.get("title") || "").trim();
    if (!title) {
      setError(t("Enter an opponent or session name."));
      return;
    }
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
          title,
          opponent: session?.opponent || "",
          session_type: type,
          event: String(data.get("event") || ""),
          season: String(data.get("season") || "").trim(),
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
      setError(e instanceof Error ? e.message : t("Could not save session."));
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }
  if (transferring && session && transfer)
    return (
      <SessionTransfer
        api={api}
        session={session}
        {...transfer}
        onBusyChange={onBusyChange}
        onBack={() => {
          setTransferring(false);
          requestAnimationFrame(() => transferTrigger.current?.focus());
        }}
      />
    );
  function openTransfer(form: HTMLFormElement) {
    if (!session) return;
    const fields = new FormData(form);
    if (
      fields.get("title") !== session.title ||
      fields.get("season") !== (session.season || "") ||
      fields.get("notes") !== (session.notes || "").replace(/\r\n?/g, "\n") ||
      type !== (session.session_type || "match") ||
      event !== (session.event || "") ||
      participants !== (session.participants || session.opponent || "") ||
      date !== (session.played_on || "") ||
      draft.trim() ||
      JSON.stringify(tags) !== JSON.stringify(session.tags || [])
    ) {
      setError(t("Save your session changes before moving or copying."));
      return;
    }
    setError("");
    setTransferring(true);
  }
  return (
    <form className="sessionForm" onSubmit={submit}>
      <fieldset disabled={disabled || saving || !api}>
        <div className="sessionKindPicker">
          <span className="sessionKindLabel" id={`session-kind-label-${id}`}>
            {t("Session kind")}
          </span>
          <div
            className="sessionKindTiles"
            role="radiogroup"
            aria-labelledby={`session-kind-label-${id}`}
          >
            {sessionTypes.map((item) => (
              <label key={item.value} className="sessionKind">
                <input
                  type="radio"
                  name={`session-kind-${id}`}
                  value={item.value}
                  checked={type === item.value}
                  onChange={() => setType(item.value)}
                />
                <span>{t(item.label as TranslationKey)}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="sessionFormColumns">
          <label className="sessionTitleField">
            {t("Opponent or session name")}
            <input name="title" required maxLength={120} defaultValue={session?.title || ""} />
          </label>
          <div className="sessionParticipantsField">
            <label htmlFor={`session-participants-${id}`}>{t("Teams / participants")}</label>
            <input
              id={`session-participants-${id}`}
              name="participants"
              value={participants}
              onChange={(e) => setParticipants(e.target.value)}
              maxLength={240}
              placeholder={t("Vienna vs Graz, or your team")}
            />
          </div>
          <div className="sessionDateField">
            <label htmlFor={`session-date-${id}`}>{t("Session date")}</label>
            <input
              id={`session-date-${id}`}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="sessionTagsField">
            <label htmlFor={`session-tags-${id}`}>{t("Tags")}</label>
            <div className="tagEntry">
              <input
                id={`session-tags-${id}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={tagKey}
                list={`tag-suggestions-${id}`}
                placeholder={t("Women, Men, U16…")}
              />
              <Button type="button" variant="secondary" onClick={addTag}>
                {t("Add tag")}
              </Button>
            </div>
            <div className="sessionTags">
              {tags.map((tag) => (
                <span className="sessionTag" key={tag.toLowerCase()}>
                  {tag}
                  <button
                    type="button"
                    aria-label={locale === "de" ? `Tag ${tag} entfernen` : `Remove tag ${tag}`}
                    title={locale === "de" ? `Tag ${tag} entfernen` : `Remove tag ${tag}`}
                    onClick={() => setTags((items) => items.filter((item) => item !== tag))}
                  >
                    <ActionIcon name="close" />
                  </button>
                </span>
              ))}
            </div>
            <datalist id={`tag-suggestions-${id}`}>
              {suggestions
                .filter((tag) => !tags.some((item) => item.toLowerCase() === tag.toLowerCase()))
                .map((tag) => (
                  <option key={tag.toLowerCase()} value={tag} />
                ))}
            </datalist>
          </div>
          <label className="sessionSeasonField">
            {t("Season")}
            <input name="season" maxLength={120} defaultValue={session?.season || ""} />
          </label>
          <div className="sessionEventField">
            <label htmlFor={`session-event-${id}`}>{t("Competition / event")}</label>
            <input
              id={`session-event-${id}`}
              name="event"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              maxLength={120}
              placeholder={t("FLA2026 or Summer Camp")}
            />
          </div>
          <div className="sessionNotesField">
            <label htmlFor={`session-notes-${id}`}>
              {t("Notes")} <span>{t("(optional)")}</span>
            </label>
            <textarea
              id={`session-notes-${id}`}
              name="notes"
              maxLength={4000}
              defaultValue={session?.notes || ""}
              rows={3}
            />
          </div>
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <footer className="sessionFormActions">
          {session && transfer && (
            <button
              type="button"
              ref={transferTrigger}
              className="secondary transferOpen"
              onClick={(event) => openTransfer(event.currentTarget.form!)}
            >
              <ActionIcon name="move" />
              {t("Move or copy")}
            </button>
          )}
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t("Cancel")}
            </Button>
          )}
          <Button type="submit" variant="primary">
            {t(saving ? "Saving…" : session ? "Save session" : "Create session")}
          </Button>
        </footer>
      </fieldset>
    </form>
  );
}
