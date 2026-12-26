"use client";
import { changeRetention, retentionError, sessionInfo, type TrashOptions } from "./session-trash";
import SessionTransfer, { type TransferOptions } from "./session-transfer";
import ActionIcon from "../../components/action-icon";
import SessionSeason from "./session-season";
import { useConfirm } from "../../components/confirmation";
import { Button, IconButton } from "../../components/ui";
import SegmentedChoice, { type Choice } from "../../components/segmented-choice";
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

export function matchesSessionWeek(week: number | null, query: string) {
  const match = /^(?:week|woche)\s+(\d+)$/i.exec(query.trim());
  return week != null && match !== null && week === Number(match[1]);
}

type Details = Pick<Game, "title" | "home_team" | "away_team" | "event">;

export function matchupName({ home_team, away_team }: Pick<Game, "home_team" | "away_team">) {
  return home_team && away_team ? `${home_team} vs ${away_team}` : "";
}

function initialDetails(type: SessionType, session?: Game): Details {
  const current = session?.session_type === type ? session : undefined;
  return {
    title: current && current.title !== matchupName(current) ? current.title : "",
    home_team: current?.home_team || "",
    away_team: current?.away_team || "",
    event: session?.event || "",
  };
}

const namedFields = {
  training: ["Training name", "Tuesday practice", "Training focus", "Red zone defense"],
  camp: ["Camp name", "Summer camp", "Location", "Vienna"],
  other: ["Session name", "Film study", "Event", ""],
} as const;

export default function SessionForm({
  api,
  session,
  suggestions,
  disabled,
  onSaved,
  onBusyChange,
  onCancel,
  transfer,
  trash,
}: {
  trash?: TrashOptions;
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
  const confirm = useConfirm(session?.id);
  const transferTrigger = useRef<HTMLButtonElement>(null);
  const additionalTrigger = useRef<HTMLButtonElement>(null);
  const [transferring, setTransferring] = useState(false);
  const [tags, setTags] = useState<string[]>(session?.tags || []);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [type, setType] = useState<SessionType>(session?.session_type || "match");
  const [season, setSeason] = useState(session?.season || "");
  const [week, setWeek] = useState(String(session?.week ?? ""));
  const weekInput = useRef<HTMLInputElement>(null);
  const weekError = t("Enter a whole week number from 1 to 999.");
  const [seasonPending, setSeasonPending] = useState(false);
  const [notes, setNotes] = useState(session?.notes || "");
  const [opponent, setOpponent] = useState(session?.opponent || "");
  const [section, setSection] = useState("details");
  const [drafts, setDrafts] = useState<Partial<Record<SessionType, Details>>>({});
  const details = drafts[type] ?? initialDetails(type, session);
  const named = type === "match" || type === "scout" ? null : namedFields[type];
  // Legacy matchups can keep their original title without inventing team names.
  const legacy = session?.session_type === type && !session.home_team && !session.away_team;
  const home_team = details.home_team.trim();
  const away_team = details.away_team.trim();
  const automaticTitle = matchupName({ home_team, away_team });
  function update(change: Partial<Details>) {
    setDrafts((current) => ({ ...current, [type]: { ...details, ...change } }));
    setError("");
  }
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
    if (saving || seasonPending) return;
    const weekValue = week.trim();
    if (weekValue && (!/^\d{1,3}$/.test(weekValue) || Number(weekValue) < 1)) {
      setSection("details");
      setError(weekError);
      if (weekInput.current?.offsetWidth) weekInput.current.focus();
      else requestAnimationFrame(() => weekInput.current?.focus());
      return;
    }
    const title = details.title.trim() || automaticTitle;
    if (!named && !automaticTitle && (!legacy || home_team || away_team)) {
      setSection("details");
      setError(t("Enter both team names."));
      return;
    }
    if (!title) {
      setSection("details");
      setError(t("Enter a session name."));
      return;
    }
    let nextTags: string[];
    try {
      nextTags = combinedTags();
    } catch (e) {
      setSection("extras");
      setError((e as Error).message);
      return;
    }
    if (session && type !== session.session_type) {
      const replaced = [];
      const previousMatchup = matchupName(session);
      if (previousMatchup && previousMatchup !== automaticTitle) replaced.push(previousMatchup);
      if (session.event && session.event !== details.event.trim()) replaced.push(session.event);
      if (
        replaced.length &&
        !(await confirm(
          "Change session kind",
          [t("Changing the session kind will remove these previous details:"), ...replaced].join(
            "\n",
          ),
        ))
      )
        return;
    }
    setSaving(true);
    onBusyChange(true);
    try {
      const saved = await apiJson<Game>(`${api}/api/games${session ? `/${session.id}` : ""}`, {
        method: session ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...details,
          // Preserve legacy context without asking for the same teams twice.
          opponent,
          participants: session?.participants || "",
          title,
          home_team,
          away_team,
          session_type: type,
          season: season.trim(),
          week: weekValue ? Number(weekValue) : null,
          played_on: date || null,
          notes,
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
  function hasChanges(session: Game) {
    return (
      season !== (session.season || "") ||
      week !== String(session.week ?? "") ||
      notes !== (session.notes || "") ||
      opponent !== (session.opponent || "") ||
      type !== session.session_type ||
      sessionTypes.some(
        ({ value }) =>
          drafts[value] &&
          JSON.stringify(drafts[value]) !== JSON.stringify(initialDetails(value, session)),
      ) ||
      date !== (session.played_on || "") ||
      draft.trim() ||
      JSON.stringify(tags) !== JSON.stringify(session.tags || [])
    );
  }
  async function moveToTrash() {
    if (!session || !trash || saving || disabled || seasonPending) return;
    if (trash.blocked) {
      setError(t("Finish uploads and save or discard pending edits before deleting this session."));
      return;
    }
    const message = [
      session.title,
      sessionInfo(session, trash.filmIds.length, locale),
      t(
        "Move this session, its clips, notes, drawings and comments to Trash? You can restore them for 30 days before permanent deletion.",
      ),
      hasChanges(session) && t("Unsaved session changes will be discarded."),
    ]
      .filter(Boolean)
      .join("\n");
    if (!(await confirm("Move to Trash", message))) return;
    setSaving(true);
    setError("");
    onBusyChange(true);
    try {
      await changeRetention(api, session, { film_ids: trash.filmIds });
      trash.onComplete();
    } catch (reason) {
      setError(t(retentionError(reason)));
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }
  function openTransfer() {
    if (!session) return;
    if (hasChanges(session)) {
      setError(t("Save your session changes before moving or copying."));
      return;
    }
    setError("");
    setTransferring(true);
  }
  // Only surface metadata that already exists and has no field in this kind.
  const additionalDetails = (session?.opponent || (!named && session?.event)) && (
    <button
      type="button"
      ref={additionalTrigger}
      className="uiIconButton sessionAdditionalTrigger"
      aria-label={t("Additional details")}
      title={t("Additional details")}
      disabled={seasonPending}
      onClick={() => setSection("additional")}
    >
      <ActionIcon name="more" />
    </button>
  );
  return (
    <form className="sessionForm" onSubmit={submit}>
      <fieldset disabled={disabled || saving || !api}>
        {section === "additional" && session && (
          <section className="sessionFormScroll" aria-label={t("Additional details")}>
            <div className="additionalHeading">
              <IconButton
                label={t("Back to session details")}
                autoFocus
                onClick={() => {
                  setSection("details");
                  requestAnimationFrame(() => additionalTrigger.current?.focus());
                }}
              >
                <ActionIcon name="back" />
              </IconButton>
              <strong>{t("Additional details")}</strong>
            </div>
            <div className="sessionFormColumns">
              {!named && session.event && (
                <label>
                  {t("Competition / event")}
                  <input
                    name="event"
                    maxLength={120}
                    value={details.event}
                    onChange={(e) => update({ event: e.target.value })}
                  />
                </label>
              )}
              {session.opponent && (
                <label>
                  {t("Opponent")}
                  <input
                    name="opponent"
                    maxLength={120}
                    value={opponent}
                    onChange={(e) => {
                      setOpponent(e.target.value);
                      setError("");
                    }}
                  />
                </label>
              )}
            </div>
          </section>
        )}
        <div className="sessionFormScroll" data-section={section} hidden={section === "additional"}>
          <SegmentedChoice
            className="sessionSections"
            label={t("Session details")}
            value={section === "extras" ? "extras" : "details"}
            onChange={setSection}
            showLabel={false}
            required
            options={[
              { value: "details", label: "Details" },
              { value: "extras", label: "Tags & notes" },
            ]}
          />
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
                    onChange={() => {
                      setType(item.value);
                      setError("");
                    }}
                  />
                  <span>{t(item.label as TranslationKey)}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="sessionFormColumns">
            <div className="sessionSchedule">
              <SessionSeason
                api={api}
                initial={session?.season || ""}
                value={season}
                onChange={setSeason}
                pending={seasonPending}
                onPending={setSeasonPending}
              />
              <div className="sessionDateField">
                <label htmlFor={`session-date-${id}`}>{t("Session date")}</label>
                <input
                  id={`session-date-${id}`}
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <label className="sessionWeekField">
                {t("Week")}
                <input
                  ref={weekInput}
                  name="week"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={t("e.g. 3")}
                  value={week}
                  aria-invalid={error === weekError}
                  aria-describedby={error === weekError ? `session-error-${id}` : undefined}
                  onChange={(e) => {
                    setWeek(e.target.value);
                    if (error === weekError) setError("");
                  }}
                />
              </label>
            </div>
            {named ? (
              <>
                <div className="sessionTitleField">
                  <label>
                    {t(named[0])}
                    <input
                      name="title"
                      value={details.title}
                      aria-required="true"
                      maxLength={120}
                      placeholder={t(named[1])}
                      onChange={(e) => update({ title: e.target.value })}
                    />
                  </label>
                  {additionalDetails}
                </div>
                <label className="sessionEventField">
                  {t(named[2])} <span>{t("(optional)")}</span>
                  <input
                    name="event"
                    value={details.event}
                    maxLength={120}
                    placeholder={named[3] ? t(named[3]) : undefined}
                    onChange={(e) => update({ event: e.target.value })}
                  />
                </label>
              </>
            ) : (
              <>
                <div className="sessionMatchup">
                  <label>
                    {t("Home team")}
                    <input
                      name="home_team"
                      value={details.home_team}
                      placeholder={t("e.g. SAI")}
                      maxLength={58}
                      autoComplete="off"
                      aria-required={!legacy || !!away_team}
                      onChange={(e) => update({ home_team: e.target.value })}
                    />
                  </label>
                  <IconButton
                    label={t("Swap teams")}
                    onClick={() =>
                      update({ home_team: details.away_team, away_team: details.home_team })
                    }
                  >
                    <ActionIcon name="swap" />
                  </IconButton>
                  <label>
                    {t("Away team")}
                    <input
                      name="away_team"
                      value={details.away_team}
                      placeholder={t("e.g. PAN")}
                      maxLength={58}
                      autoComplete="off"
                      aria-required={!legacy || !!home_team}
                      onChange={(e) => update({ away_team: e.target.value })}
                    />
                  </label>
                </div>
                <div className="sessionTitleField">
                  <label>
                    {t("Custom title")}{" "}
                    {(!legacy || automaticTitle) && <span>{t("(optional)")}</span>}
                    <input
                      name="title"
                      value={details.title}
                      maxLength={120}
                      placeholder={automaticTitle || t("From team names")}
                      onChange={(e) => update({ title: e.target.value })}
                    />
                  </label>
                  {additionalDetails}
                </div>
              </>
            )}
            <div className="sessionTagsField">
              <label htmlFor={`session-tags-${id}`}>{t("Tags")}</label>
              <div className="tagEntry">
                <input
                  id={`session-tags-${id}`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={tagKey}
                  list={`tag-suggestions-${id}`}
                  placeholder={t("League, Playoffs…")}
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
            <div className="sessionNotesField">
              <label htmlFor={`session-notes-${id}`}>
                {t("Notes")} <span>{t("(optional)")}</span>
              </label>
              <textarea
                id={`session-notes-${id}`}
                name="notes"
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
              />
            </div>
          </div>
        </div>
        {error && (
          <p className="notice error" role="alert" id={`session-error-${id}`}>
            {error}
          </p>
        )}
        <footer className="sessionFormActions">
          {session && trash && (
            <IconButton
              className="trashSession"
              label={t("Delete session")}
              disabled={seasonPending}
              onClick={() => void moveToTrash()}
            >
              <ActionIcon name="trash" />
            </IconButton>
          )}
          {session && transfer && (
            <button
              type="button"
              ref={transferTrigger}
              aria-label={t("Move or copy")}
              title={t("Move or copy")}
              className="secondary transferOpen"
              disabled={seasonPending}
              onClick={openTransfer}
            >
              <ActionIcon name="move" />
              <span>{t("Move or copy")}</span>
            </button>
          )}
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t("Cancel")}
            </Button>
          )}
          <Button
            type="submit"
            disabled={seasonPending}
            variant="primary"
            aria-label={t(saving ? "Saving…" : session ? "Save session" : "Create session")}
          >
            {saving ? (
              t("Saving…")
            ) : session ? (
              <>
                <span className="fullSave">{t("Save session")}</span>
                <span className="shortSave">{t("Save")}</span>
              </>
            ) : (
              t("Create session")
            )}
          </Button>
        </footer>
      </fieldset>
    </form>
  );
}
