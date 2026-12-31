"use client";
import { useEffect, useState } from "react";
import { useLocale } from "../../lib/locale";
import { useRoster } from "./roster";
import { rawLabel, playerLabel, type Link, type ParticipantKey, type Person } from "./players";
import { fieldKey, useFields } from "./fields";
import { gameOrder, useClipNames, useSessionLabels } from "../library/session-labels";

type Props = { season: string; players: Person[]; busy: boolean; mark: (busy: boolean) => void };
export default function MatchPlayers({ season, players, busy, mark }: Props) {
  const { t } = useLocale();
  const roster = useRoster();
  const { profileFor, terms } = useFields();
  const games = useSessionLabels(roster.games);
  const clip = useClipNames(roster.films, terms.singular);
  const [chosen, setChosen] = useState<ParticipantKey>();
  const [filter, search] = useState("");
  const [pending, preview] = useState<Link[]>([]);
  const [undo, setUndo] = useState<Link[]>([]);
  const [failed, fail] = useState(false);
  const [summary, report] = useState("");
  const [player, select] = useState("");
  const [watching, watch] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const hide = () => watch(undefined);
    window.addEventListener("blur", hide);
    return () => window.removeEventListener("blur", hide);
  }, []);
  const films = roster.films
    .filter((f) => roster.season(f) === season && f.status !== "deleting")
    .sort(gameOrder);
  const fields = new Map<ParticipantKey, string>();
  for (const id of new Set(films.map((f) => f.game_id ?? ""))) {
    const profile = profileFor(id);
    if (profile.football) {
      fields.set("receiver", t("Receiver"));
      fields.set("quarterback", t("Quarterback"));
    }
    for (const field of profile.fields)
      if (field.kind === "participant") fields.set(fieldKey(field.id), field.label);
  }
  const field = chosen && fields.has(chosen) ? chosen : fields.keys().next().value;
  const options = players.filter((p) => p.active);
  if (!field) return <p>{t("No participant fields for this season.")}</p>;
  const target = options.find((p) => p.id === player);
  const matches = films.filter(
    (f) =>
      rawLabel(f, field) &&
      !f.player_links?.[field] &&
      rawLabel(f, field).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  function reset() {
    watch(undefined);
    preview([]);
    fail(false);
    report("");
  }
  async function apply(changes: Link[], reverse = false) {
    if (!changes.length || busy) return;
    mark(true);
    fail(false);
    try {
      await roster.match(changes);
      watch(undefined);
      setUndo(
        reverse
          ? []
          : changes.map((item) => ({ ...item, expected: item.player_id, player_id: null })),
      );
      preview([]);
      report(t(reverse ? "Links removed" : "Linked clips") + " · " + changes.length);
    } catch {
      fail(true);
    } finally {
      mark(false);
    }
  }
  return (
    <fieldset disabled={busy}>
      <p>{t("Check each original label and clip. Linking preserves the recorded text.")}</p>
      <div className="rosterForm">
        <label>
          {t("Participant field")}
          <select
            value={field}
            onChange={(event) => {
              setChosen(event.target.value as ParticipantKey);
              reset();
            }}
          >
            {Array.from(fields, ([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Original label")}
          <input
            type="search"
            value={filter}
            onChange={(event) => {
              search(event.target.value);
              reset();
            }}
          />
        </label>
        <label>
          {t("Link to player")}
          <select
            value={player}
            onChange={(event) => {
              select(event.target.value);
              reset();
            }}
          >
            <option value="">{t("Select")}</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {playerLabel(p)} · {p.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {failed && (
        <p role="alert">
          {t("Could not confirm the links. Check the roster and clips, then retry.")}
        </p>
      )}
      {summary && <p role="status">{summary}</p>}
      <div className="rosterLine">
        <button
          className="primary"
          type="button"
          disabled={!target || !pending.length}
          onClick={() => void apply(pending)}
        >
          {t("Confirm links")} · {pending.length}
        </button>
        {!!undo.length && (
          <button type="button" className="secondary" onClick={() => void apply(undo, true)}>
            {t("Undo links")} · {undo.length}
          </button>
        )}
      </div>
      {!matches.length && <p>{t("No unlinked clips found.")}</p>}
      <ul>
        {matches.map((f) => {
          const label = rawLabel(f, field);
          const checked = pending.some((item) => item.film_id === f.id);
          return (
            <li key={f.id}>
              <label className="rosterLine">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!target || (!checked && pending.length >= 250)}
                  onChange={(event) => {
                    if (!target) return;
                    preview(
                      event.target.checked
                        ? [
                            ...pending,
                            {
                              film_id: f.id,
                              field,
                              label,
                              season,
                              expected: null,
                              player_id: target.id,
                            },
                          ]
                        : pending.filter((p) => p.film_id !== f.id),
                    );
                  }}
                />
                <span>
                  <strong>{label}</strong> · {games.names.get(f.game_id ?? "") ?? t("Ungrouped")} ·{" "}
                  {clip(f)}
                  <small> · {f.id.slice(0, 8)}</small>
                </span>
              </label>
              <button
                type="button"
                className="secondary"
                aria-expanded={watching === f.id}
                aria-label={t("Preview") + " · " + clip(f)}
                onClick={() => {
                  setUnavailable(false);
                  watch(watching === f.id ? undefined : f.id);
                }}
              >
                {t("Preview")}
              </button>
              {watching === f.id &&
                (unavailable ? (
                  <p role="alert">{t("Source unavailable")}</p>
                ) : (
                  <video
                    controls
                    playsInline
                    crossOrigin="use-credentials"
                    aria-label={clip(f)}
                    src={roster.api + "/api/films/" + encodeURIComponent(f.id) + "/video"}
                    onError={() => setUnavailable(true)}
                  />
                ))}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
