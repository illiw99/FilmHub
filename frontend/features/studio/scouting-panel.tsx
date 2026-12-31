"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Film, Game } from "../../lib/types";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { useFields } from "./fields";
import { useRoster } from "./roster";
import { useWorkspace } from "./workspaces";
import { useExportCheck } from "./access";
import { downloadCsv } from "./csv";
import { teachingId } from "./teaching-api";
import {
  getDirectory,
  updateMatchup,
  updateOpponent,
  indexDirectory,
  resolveMatch,
  byPerspective,
  type Directory,
  type Opponent,
} from "./scouting";
import { ApiResponseError } from "../../lib/api-client";
import { normalizeName } from "./templates";
const messages = new Set<TranslationKey>([
  "An opponent already uses this name or alias.",
  "A session still uses this alias.",
  "At most 40 aliases including former names.",
  "Match the opponents to both session labels.",
  "Matchup changed. Reload the session.",
]);
type Props = {
  api: string;
  game: Game;
  games: Game[];
  films: Film[];
  scoped: boolean;
  study?: string;
  select: (id?: string) => void;
  replay: (game: string, ids: string[], label: string) => void;
};
type Edit = Opponent & { names: string };
function candidate(item?: Opponent, name = ""): Edit {
  const data = item ?? { id: teachingId(), name, revision: 0, aliases: [], notes: "" };
  return { ...data, names: data.aliases.join("\n") };
}
export default function ScoutingPanel(props: Props) {
  const { t } = useLocale();
  const { owner } = useRoster();
  // Mount lazily, then keep the editor and its unsaved text for this team.
  const [open, show] = useState<boolean | undefined>(props.study ? true : undefined);
  return (
    <details
      className="customMetrics scoutingPanel"
      open={!!open}
      onToggle={(e) => show(e.currentTarget.open)}
    >
      <summary>{t("Opponent directory")}</summary>
      {open !== undefined && owner && (
        <DirectoryEditor {...props} open={open} key={owner + props.game.id} />
      )}
    </details>
  );
}
function DirectoryEditor({
  api,
  game,
  games,
  films,
  scoped,
  study,
  select,
  replay,
  open,
}: Props & { open: boolean }) {
  const { t } = useLocale();
  const { coach, reload } = useRoster();
  const { profileFor, templates } = useFields();
  const [version, refresh] = useState(0);
  const fixtures = JSON.stringify(
    games.map((item) => [item.id, item.session_type, item.season, item.home_team, item.away_team]),
  );
  // Invalidate in the render that first sees the edit. Returning to the
  // original names after a swap or reset still needs a fresh confirmation.
  const source = useMemo(
    () => ({ api, open, version, fixtures, setup: templates.revision }),
    [api, open, version, fixtures, templates.revision],
  );
  const [snapshot, load] = useState<{ source: typeof source; value: Directory }>();
  const directory = open && snapshot?.source === source ? snapshot.value : undefined;
  const [saving, mark] = useState(false);
  const [problem, warn] = useState<TranslationKey>();
  const [done, report] = useState<TranslationKey>();
  const [draft, edit] = useState<Edit>();
  const [offense, pick] = useState<{ team: string; matchup: string }>();
  const write = useRef<AbortController | null>(null);
  const refreshRoom = useRef(false);
  useEffect(() => () => write.current?.abort(), [api]);
  useEffect(() => {
    // Let an active PUT finish even if the directory is collapsed. Reopening
    // during the write waits for its result before checking the latest data.
    if (!source.open || saving || directory) return;
    const controller = new AbortController();
    const { signal } = controller;
    warn(undefined);
    report(undefined);
    async function read() {
      try {
        // Only an explicit retry reloads session data. The changed fixture
        // list may itself invalidate this request and start a directory read.
        if (refreshRoom.current) {
          refreshRoom.current = false;
          await reload();
          if (signal.aborted) return;
        }
        const response = await getDirectory(source.api, signal);
        if (signal.aborted) return;
        if (!Array.isArray(response.opponents) || !Array.isArray(response.matchups))
          throw new Error();
        load({ source, value: response });
      } catch {
        if (!signal.aborted) warn("Could not load opponents.");
      }
    }
    void read();
    return () => controller.abort();
  }, [source, saving, directory]);
  const busy = saving || (!directory && !problem);
  const dir = directory ?? { opponents: [], matchups: [] };
  const info = resolveMatch(game, indexDirectory(dir));
  const chosen = dir.opponents.find((o) => o.id === study);
  const football = profileFor(game.id).football;
  const matchup = JSON.stringify([
    game.session_type,
    game.season,
    game.home_team,
    game.away_team,
    templates.revision,
    info.match?.revision,
    info.pair,
  ]);
  const anchor = football
    ? offense?.matchup === matchup
      ? offense.team
      : (info.anchor ?? "")
    : "";
  const pendingSide = football && (info.anchor ?? "") !== anchor;
  const aliases =
    draft?.names
      .split("\n")
      .map((v) => v.trim())
      .filter(Boolean) ?? [];
  const invalidAlias =
    draft &&
    (aliases.length > 40 ||
      aliases.some((alias) => alias.length > 120) ||
      new Set([draft.name, ...aliases].map(normalizeName)).size !== aliases.length + 1);
  const newer =
    draft && dir.opponents.find((item) => item.id === draft.id && item.revision !== draft.revision);
  const active = info.confirmed && !pendingSide;
  const sides = [info.first, info.second].filter((o) => !!o);
  const focus = (id: string) => {
    select(id);
    report(undefined);
    warn(undefined);
  };
  async function save(mapping: boolean) {
    if (!directory || busy || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    const { signal } = controller;
    mark(true);
    warn(undefined);
    report(undefined);
    try {
      if (mapping) {
        if (!info.first || !info.second || info.ambiguous) return;
        const item = await updateMatchup(
          api,
          {
            game_id: game.id,
            home_team: game.home_team,
            away_team: game.away_team,
            home_id: info.first.id,
            away_id: info.second.id,
            offense_id: football && anchor ? anchor : null,
            revision: info.match?.revision ?? 0,
          },
          signal,
        );
        if (signal.aborted) return;
        load({
          source,
          value: {
            ...directory,
            matchups: [...directory.matchups.filter((m) => m.game_id !== game.id), item],
          },
        });
        pick(undefined);
        if (!chosen || !info.pair.includes(chosen.id)) select(item.home_id ?? undefined);
      } else if (draft) {
        const { names, ...row } = draft;
        const item = await updateOpponent(
          api,
          {
            ...row,
            aliases,
          },
          signal,
        );
        if (signal.aborted) return;
        load({
          source,
          value: {
            ...directory,
            opponents: [...directory.opponents.filter((o) => o.id !== item.id), item],
          },
        });
        edit(undefined);
        select(item.id);
      }
      report("Changes saved.");
    } catch (e) {
      if (!signal.aborted)
        warn(
          e instanceof ApiResponseError && messages.has(e.message as TranslationKey)
            ? (e.message as TranslationKey)
            : e instanceof ApiResponseError && e.status === 409
              ? "Opponent changed. Refresh and try again."
              : "Could not confirm changes. Check for updated rows or retry.",
        );
    } finally {
      if (write.current === controller) write.current = null;
      if (!signal.aborted) mark(false);
    }
  }
  return (
    <fieldset disabled={busy}>
      {busy && <p role="status">{t("Loading…")}</p>}
      {problem && (
        <p role="alert">
          {t(problem)}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              refreshRoom.current = true;
              warn(undefined);
              refresh((v) => v + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </p>
      )}
      {done && <p role="status">{t(done)}</p>}
      {directory && (
        <>
          <div className="metricLine">
            <label>
              {t("Team to study")}
              <select
                value={chosen?.id ?? ""}
                onChange={(event) => focus(event.target.value)}
                disabled={!!draft}
              >
                <option value="">{t("Select")}</option>
                {dir.opponents.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </label>
            {coach && !draft && (
              <>
                <button className="secondary" type="button" onClick={() => edit(candidate())}>
                  {t("New opponent")}
                </button>
                {chosen && (
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => edit(candidate(chosen))}
                  >
                    {t("Edit opponent")}
                  </button>
                )}
              </>
            )}
          </div>
          {coach && draft && (
            <fieldset className="metricRules">
              <legend>{t(draft.revision ? "Edit opponent" : "New opponent")}</legend>
              <p>
                {t(
                  "Use exact names from the schedule. Renaming keeps the previous name as an alias.",
                )}
              </p>
              <div className="metricLine">
                <label>
                  {t("Team name")}
                  <input
                    type="text"
                    maxLength={120}
                    value={draft.name}
                    onChange={(e) => edit({ ...draft, name: e.target.value })}
                  />
                </label>
                <label>
                  {t("Aliases, one per line")}
                  <textarea
                    maxLength={4840}
                    aria-invalid={!!invalidAlias}
                    rows={2}
                    value={draft.names}
                    onChange={(e) => edit({ ...draft, names: e.target.value })}
                  />
                </label>
                <label>
                  {t("Notes")}
                  <textarea
                    rows={2}
                    maxLength={4000}
                    value={draft.notes}
                    onChange={(e) => edit({ ...draft, notes: e.target.value })}
                  />
                </label>
              </div>
              {invalidAlias && (
                <p role="alert">{t("Use up to 40 distinct aliases, each up to 120 characters.")}</p>
              )}
              {newer && (
                <p role="alert">
                  {t("A newer opponent record is available.")}{" "}
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => edit(candidate(newer))}
                  >
                    {t("Load saved version")}
                  </button>
                </p>
              )}
              <div className="reportScopeLine">
                <button
                  type="button"
                  className="primary"
                  disabled={!draft.name.trim() || !!invalidAlias || !!newer}
                  onClick={() => void save(false)}
                >
                  {t("Save opponent")}
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    edit(undefined);
                    warn(undefined);
                  }}
                >
                  {t("Cancel")}
                </button>
              </div>
            </fieldset>
          )}
          {info.sides ? (
            <fieldset className="metricRules" disabled={!!draft}>
              <legend>{game.title}</legend>
              <div className="reportScopeLine">
                {(
                  [
                    ["Home team", game.home_team, info.first],
                    ["Away team", game.away_team, info.second],
                  ] as const
                ).map(([label, raw, team]) => (
                  <button
                    type="button"
                    className="secondary"
                    key={label}
                    aria-pressed={!!team && team.id === study}
                    disabled={!team && !coach}
                    onClick={() => (team ? focus(team.id) : edit(candidate(undefined, raw)))}
                  >
                    {t(label)} · {raw} · {team ? team.name : t(coach ? "New opponent" : "Unmapped")}
                  </button>
                ))}
              </div>
              {info.ambiguous ? (
                <p role="alert">{t("Both sides must resolve to different teams.")}</p>
              ) : info.pair.length !== 2 ? (
                <p role="status">
                  {t("Match both names to opponents or add the abbreviation as an alias.")}
                </p>
              ) : (
                <>
                  {football && (
                    <>
                      <p>
                        {t(
                          "Choose the team whose attacking plays were logged as O. Plays logged as D are the other team’s attacks.",
                        )}
                      </p>
                      <div className="metricLine">
                        <label>
                          {t("Offense logged as O")}
                          <select
                            value={anchor}
                            disabled={!coach}
                            onChange={(event) => {
                              report(undefined);
                              pick({ team: event.target.value, matchup });
                            }}
                          >
                            <option value="">{t("Unmapped")}</option>
                            {sides.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </>
                  )}
                  {coach && (
                    <button
                      type="button"
                      className="primary"
                      disabled={active}
                      onClick={() => void save(true)}
                    >
                      {t("Confirm matchup")}
                    </button>
                  )}
                  {!info.confirmed && <p role="status">{t("Matchup not confirmed.")}</p>}
                  {pendingSide && (
                    <div className="reportScopeLine">
                      <p role="status">{t("Confirm the new side to update the report.")}</p>
                      <button className="secondary" type="button" onClick={() => pick(undefined)}>
                        {t("Cancel")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </fieldset>
          ) : (
            <p>{t("Use a Match or Scout session with both side names to confirm a matchup.")}</p>
          )}
          {chosen && !pendingSide && !draft && (
            <Study key={chosen.id} {...{ api, game, games, films, scoped, chosen, dir, replay }} />
          )}
        </>
      )}
    </fieldset>
  );
}
function Study({
  api,
  game,
  games,
  films,
  scoped,
  chosen,
  dir,
  replay,
}: Pick<Props, "api" | "game" | "games" | "films" | "scoped" | "replay"> & {
  chosen: Opponent;
  dir: Directory;
}) {
  const { t } = useLocale();
  const { profileFor } = useFields();
  const { tools } = useWorkspace();
  const authorize = useExportCheck(api);
  const index = indexDirectory(dir);
  const byGame = new Map<string, Film[]>();
  for (const film of films) {
    if (!film.game_id || film.status === "deleting") continue;
    const source = byGame.get(film.game_id);
    if (source) source.push(film);
    else byGame.set(film.game_id, [film]);
  }
  const rows = games.flatMap((session) => {
    if (scoped && game.id !== session.id) return [];
    const info = resolveMatch(session, index);
    if (!info.confirmed || !info.pair.includes(chosen.id)) return [];
    const source = byGame.get(session.id) ?? [];
    const football = profileFor(session.id).football;
    const units = football && info.anchor ? byPerspective(source, info.anchor, chosen.id) : null;
    return [{ session, source, football, units }];
  });
  function exportStudy() {
    downloadCsv("matchups.csv", [
      ["team_id", "team", "game_id", "session", "home", "away", "clip_id", "perspective"],
      ...rows.flatMap(({ session, source, units }) => {
        const attack = new Set(units?.attack.map((p) => p.id)),
          defend = new Set(units?.defend.map((p) => p.id));
        return source.map((f) => [
          chosen.id,
          chosen.name,
          session.id,
          session.title,
          session.home_team,
          session.away_team,
          f.id,
          attack.has(f.id) ? "offense" : defend.has(f.id) ? "defense" : "unknown",
        ]);
      }),
    ]);
  }
  function clips(gameId: string, plays: Film[], label: string) {
    return (
      <button
        type="button"
        className="secondary"
        disabled={!plays.length}
        onClick={() =>
          replay(
            gameId,
            plays.map((p) => p.id),
            chosen.name + " · " + label,
          )
        }
      >
        {label} · {plays.length}
      </button>
    );
  }
  return (
    <div className="studyResults">
      <h3>{chosen.name}</h3>
      {!!chosen.aliases.length && (
        <p>
          {t("Aliases")} · {chosen.aliases.join(", ")}
        </p>
      )}
      {chosen.notes && <p>{chosen.notes}</p>}
      <p>
        {t(scoped ? "Current selection" : "All linked sessions")} · {rows.length}
      </p>
      {rows.map(({ session, source, football, units }) => (
        <div className="metricBreakdown" key={session.id}>
          <strong>
            {[session.season, session.played_on, session.title].filter(Boolean).join(" · ")}
          </strong>
          <p>
            {session.home_team} vs {session.away_team}
          </p>
          {session.notes && <p>{session.notes}</p>}
          {football && !units && (
            <p role="status">
              {t("Unknown side. Confirm which team was logged as O in this session.")}
            </p>
          )}
          <div className="reportScopeLine">
            {clips(session.id, source, t("Review sample"))}
            {units && (
              <>
                {clips(session.id, units.attack, t("Offense"))}
                {clips(session.id, units.defend, t("Defense"))}
                {clips(session.id, units.unknown, t("Unmapped"))}
              </>
            )}
          </div>
        </div>
      ))}
      {!!rows.length && tools.includes("export") && (
        <button
          type="button"
          className="secondary"
          disabled={authorize.busy || !rows.some((r) => r.source.length)}
          onClick={() =>
            void authorize.run(
              rows.flatMap((r) => r.source),
              exportStudy,
              rows.map((r) => r.session.id),
            )
          }
        >
          {t("Matchup CSV")}
        </button>
      )}
      {authorize.error && <p role="alert">{authorize.error}</p>}
    </div>
  );
}
