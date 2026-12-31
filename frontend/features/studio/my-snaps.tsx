"use client";
import { NominateClip } from "./highlights";
import { useReviewRequest } from "./review-request";
import { useEffect, useRef, useState } from "react";
import { ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { type Film } from "../../lib/types";
import { useClipNames, useSessionLabels, gameOrder } from "../library/session-labels";
import { useFields } from "./fields";
import { useRoster } from "./roster";
import { playerLabel, type Person } from "./players";

type Role = { player_id: string; role: string };
type Tags = { film_id: string; revision: number; tags: Role[] };
type Recordings = { plays: Tags[]; selection: string | null };
export type Personal = { owner: string; team_id: string };
export type SnapProps = {
  account?: Personal;
  film?: Film;
  protect: (value: boolean) => void;
  lock: (value: boolean) => void;
  current: boolean;
};

function rosterNames(people: Person[], singleSeason: boolean, inactive: string) {
  const profiles = new Map<string, Person[]>();
  for (const person of people) {
    const existing = profiles.get(person.id);
    if (existing) existing.push(person);
    else profiles.set(person.id, [person]);
  }
  const labels = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const [id, entries] of profiles) {
    const person = entries.find((p) => p.active) ?? entries[0];
    const seasons = singleSeason
      ? ""
      : entries
          .map((p) => p.season)
          .filter(Boolean)
          .join(", ");
    const label = [seasons, playerLabel(person), !person.active && inactive]
      .filter(Boolean)
      .join(" · ");
    labels.set(id, label);
    seen.set(label, (seen.get(label) ?? 0) + 1);
  }
  for (const [id, label] of labels)
    if ((seen.get(label) ?? 0) > 1) labels.set(id, label + " · " + id);
  return labels;
}
export default function MySnaps({ account, film, protect, lock, current }: SnapProps) {
  const { t } = useLocale();
  const reviewRequest = useReviewRequest();
  const roster = useRoster();
  const { api, films } = roster;
  const [data, assign] = useState<Recordings>();
  const [version, refresh] = useState(0);
  const [failed, warn] = useState<TranslationKey>();
  const [stale, conflict] = useState(false);
  const [notice, announce] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState<{ revision: number; tags: Role[] }>();
  const [pick, choose] = useState("");
  const [role, describe] = useState("");
  const [index, show] = useState<string>();
  const [unavailable, fail] = useState<string>();
  const [busy, mark] = useState(false);
  const { terms } = useFields();
  const title = useClipNames(films, terms.singular);
  const { names: sessions } = useSessionLabels(roster.games);
  const plays = new Map(data?.plays.map((row) => [row.film_id, row]));
  const row = film ? plays.get(film.id) : null;
  const tags = draft?.tags ?? row?.tags ?? [];
  const options = roster.entries.filter((p) => !film || p.season === roster.season(film));
  const names = rosterNames(options, !!film, t("Inactive"));
  const disabled = new Set(film ? options.filter((p) => !p.active).map((p) => p.id) : []);
  const dirty = !!draft || !!pick || !!role;
  useEffect(() => protect(dirty), [protect, dirty]);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    if (current) {
      assign(undefined);
      warn(undefined);
      conflict(false);
      reviewRequest<Recordings>(api + "/api/participants", { signal })
        .then((value) => {
          if (signal.aborted) return;
          if (!Array.isArray(value.plays) || value.plays.some((play) => !Array.isArray(play.tags)))
            throw new Error();
          assign(value);
        })
        .catch(() => {
          if (!signal.aborted) warn("Could not load participants.");
        });
    }
    return () => controller.abort();
  }, [api, current, version, reviewRequest]);
  function update(next: Role[]) {
    announce(false);
    setDraft({ tags: next, revision: draft?.revision ?? row?.revision ?? 0 });
    describe("");
    choose("");
  }
  function reset() {
    setDraft(undefined);
    describe("");
    choose("");
    announce(false);
  }
  async function save(selection?: string) {
    const signal = lifetime.current?.signal;
    if (!data || !signal || signal.aborted || busy || !current || stale) return;
    const body = film
      ? {
          film_id: film.id,
          game_id: film.game_id,
          season: roster.season(film),
          tags,
          revision: draft?.revision ?? row?.revision ?? 0,
        }
      : { ...account, selection: selection || null };
    lock(true);
    mark(true);
    warn(undefined);
    announce(false);
    try {
      const result = await reviewRequest<Tags | { selection: string | null }>(
        api +
          (film
            ? "/api/films/" + encodeURIComponent(film.id) + "/participants"
            : "/api/me/participant"),
        {
          method: "PUT",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (signal.aborted) return;
      if ("tags" in result) {
        assign({
          ...data,
          plays: [...data.plays.filter((p) => p.film_id !== result.film_id), result],
        });
        reset();
      } else {
        assign({ ...data, selection: result.selection });
        show(undefined);
      }
      announce(true);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiResponseError && e.status === 409) {
        conflict(true);
        warn("The session changed. Refresh and check your entries.");
      } else warn("Could not confirm changes. Check for updated rows or retry.");
    } finally {
      if (!signal.aborted) {
        mark(false);
        lock(false);
      }
    }
  }
  const sample = films
    .filter(
      (f) =>
        f.status !== "deleting" &&
        data?.selection &&
        roster.get(f, data.selection) &&
        (plays.get(f.id)?.tags.some((tag) => tag.player_id === data.selection) ||
          Object.values(f.player_links ?? {}).includes(data.selection)),
    )
    .sort((a, b) => (a.game_id ?? "").localeCompare(b.game_id ?? "") || gameOrder(a, b));
  const active = sample.find((f) => f.id === index) ?? sample[0];
  function label(f: Film) {
    return [sessions.get(f.game_id ?? ""), title(f)].filter(Boolean).join(" · ");
  }
  const duplicate = tags.some(
    (tag) => tag.player_id === pick && tag.role.toLowerCase() === role.trim().toLowerCase(),
  );
  const loading = !current || (!data && !failed) || roster.status === "loading";
  return (
    <>
      {loading && <p role="status">{t("Loading…")}</p>}
      {notice && <p role="status">{t("Changes saved.")}</p>}
      {(failed || roster.status === "failed") && (
        <p role="alert">
          {t(failed ?? "Could not load participants.")}{" "}
          <button
            type="button"
            className="secondary"
            disabled={busy || (dirty && !!data)}
            onClick={() => {
              roster.retry();
              refresh((n) => n + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </p>
      )}
      {data && current && roster.status === "ready" && (
        <fieldset disabled={busy}>
          <p>
            {t(
              film
                ? "Tag a roster entry for each role. Tags never change access."
                : "Your choice is private. It filters the clips you can already watch.",
            )}
          </p>
          <label>
            {t("Roster entry")}
            <select
              disabled={stale}
              value={film ? pick : (data.selection ?? "")}
              onChange={(event) =>
                film ? choose(event.target.value) : void save(event.target.value)
              }
            >
              <option value="">{t("Choose player")}</option>
              {Array.from(names, ([id, label]) => (
                <option key={id} value={id} disabled={disabled.has(id)}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!options.length && <p>{t("No roster entries for this season.")}</p>}
          {film ? (
            <>
              <label>
                {t("Role on this play")}
                <input
                  type="text"
                  maxLength={60}
                  value={role}
                  disabled={stale}
                  onChange={(event) => describe(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="secondary"
                disabled={
                  stale ||
                  !pick ||
                  disabled.has(pick) ||
                  !role.trim() ||
                  duplicate ||
                  tags.length >= 40
                }
                onClick={() => update([...tags, { player_id: pick, role: role.trim() }])}
              >
                {t("Add role")}
              </button>
              {duplicate && <span role="alert">{t("This player already has this role.")}</span>}
              <ul>
                {tags.map(({ player_id, role }, i) => {
                  const text = (names.get(player_id) ?? t("Unavailable")) + " · " + role;
                  return (
                    <li key={JSON.stringify([player_id, role])}>
                      {text}{" "}
                      <button
                        type="button"
                        className="secondary"
                        disabled={stale}
                        aria-label={t("Remove") + " · " + text}
                        onClick={() => update(tags.filter((_, index) => index !== i))}
                      >
                        {t("Remove")}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button
                className="primary"
                type="button"
                disabled={stale || !draft || !!pick || !!role.trim()}
                onClick={() => void save()}
              >
                {t("Save tags")}
              </button>
              {dirty && (
                <button type="button" className="secondary" onClick={reset}>
                  {t("Cancel")}
                </button>
              )}
            </>
          ) : (
            data.selection && (
              <>
                <p>
                  {terms.plural} · {sample.length}
                </p>
                {!sample.length && <p>{t("No matching clips.")}</p>}
                {active &&
                  (unavailable === active.id ? (
                    <p role="alert">
                      {t("Source unavailable")}{" "}
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          fail(undefined);
                          refresh((n) => n + 1);
                        }}
                      >
                        {t("Retry")}
                      </button>
                    </p>
                  ) : ["ready", "original"].includes(active.status) ? (
                    <video
                      key={active.id}
                      controls
                      playsInline
                      crossOrigin="use-credentials"
                      preload="metadata"
                      aria-label={t("My snaps")}
                      onError={() => fail(active.id)}
                      src={api + "/api/films/" + encodeURIComponent(active.id) + "/video"}
                    />
                  ) : (
                    <p>{t("This clip is not ready.")}</p>
                  ))}
                {active && account && ["ready", "original"].includes(active.status) && (
                  <NominateClip key={"nominate:" + active.id} id={active.id} />
                )}
                <ol>
                  {sample.map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        className="secondary"
                        aria-pressed={active?.id === f.id}
                        onClick={() => show(f.id)}
                      >
                        {label(f)}
                        <span className="snapRoles">
                          {plays
                            .get(f.id)
                            ?.tags.filter((tag) => tag.player_id === data.selection)
                            .map((tag) => tag.role)
                            .join(", ")}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )
          )}
        </fieldset>
      )}
    </>
  );
}
