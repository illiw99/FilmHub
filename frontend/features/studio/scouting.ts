import { apiJson } from "../../lib/api-client";
import type { Film, Game } from "../../lib/types";
import { offensivePass } from "../library/play-result";
import { gameOrder } from "../library/session-labels";
import { normalizeName } from "./templates";
export type Opponent = {
  id: string;
  name: string;
  aliases: string[];
  notes: string;
  revision: number;
};
export type Matchup = Pick<Game, "home_team" | "away_team"> & {
  game_id: string;
  home_id: string | null;
  away_id: string | null;
  offense_id: string | null;
  revision: number;
};
export type Directory = { opponents: Opponent[]; matchups: Matchup[] };
export function getDirectory(api: string, signal: AbortSignal) {
  return apiJson<Directory>(api + "/api/scouting", { signal });
}
export function updateOpponent(api: string, item: Opponent, signal: AbortSignal) {
  return apiJson<Opponent>(api + "/api/opponents/" + encodeURIComponent(item.id), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
    signal,
  });
}
export function updateMatchup(api: string, item: Matchup, signal: AbortSignal) {
  return apiJson<Matchup>(api + "/api/games/" + encodeURIComponent(item.game_id) + "/matchup", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
    signal,
  });
}
export function indexDirectory(dir: Directory) {
  const byName = new Map<string, Opponent[]>();
  for (const team of dir.opponents) {
    for (const name of new Set([team.name, ...team.aliases].map(normalizeName))) {
      if (name) byName.set(name, [...(byName.get(name) ?? []), team]);
    }
  }
  const matchups = new Map(dir.matchups.map((m) => [m.game_id, m]));
  return { byName, matchups };
}
export function resolveMatch(game: Game, { byName, matchups }: ReturnType<typeof indexDirectory>) {
  const match = matchups.get(game.id);
  const find = (raw: string) => byName.get(normalizeName(raw)) ?? [];
  const home = find(game.home_team),
    away = find(game.away_team);
  const first = home.length === 1 ? home[0] : undefined;
  const second = away.length === 1 ? away[0] : undefined;
  const sides =
    ["match", "scout"].includes(game.session_type) && !!game.home_team && !!game.away_team;
  const ambiguous = home.length > 1 || away.length > 1 || (!!first && first.id === second?.id);
  const pair = first && second && !ambiguous ? [first.id, second.id] : [];
  const confirmed = !!(
    sides &&
    match?.home_id &&
    match.away_id &&
    match.home_id !== match.away_id &&
    match.home_team === game.home_team &&
    match.away_team === game.away_team &&
    first?.id === match.home_id &&
    second?.id === match.away_id
  );
  const anchor = confirmed && pair.includes(match.offense_id ?? "") ? match.offense_id : null;
  return { match, first, second, ambiguous, sides, confirmed, anchor, pair };
}
export function byPerspective(plays: Film[], loggedOffense: string, study: string) {
  const groups: { attack: Film[]; defend: Film[]; unknown: Film[] } = {
    attack: [],
    defend: [],
    unknown: [],
  };
  for (const play of [...plays].sort(gameOrder)) {
    const unit = play.scout.unit;
    if (unit !== "O" && unit !== "D") groups.unknown.push(play);
    else if ((unit === "O") === (loggedOffense === study)) groups.attack.push(play);
    else groups.defend.push(play);
  }
  return groups;
}
const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
export function classify(play: Film) {
  if (play.scout.unit !== "O") return "other";
  const outcome = offensivePass(play);
  if (outcome && outcome !== "non_attempt") return "pass";
  if (["run", "run fd", "run td"].includes(normalize(play.result))) return "run";
  return "unknown";
}
export type Situation = { down: number; distance: number; formation: string };
export function choices(plays: Film[]) {
  const options = new Map<string, Situation>();
  for (const play of plays) {
    const { down, distance, formation } = play;
    if (
      play.scout.unit !== "O" ||
      down == null ||
      down === 0 ||
      distance == null ||
      !formation.trim()
    )
      continue;
    const key = JSON.stringify([down, distance, normalize(formation)]);
    if (!options.has(key)) options.set(key, { down, distance, formation: formation.trim() });
  }
  return options;
}
export function tendency(plays: Film[], situation: Situation) {
  const all: Film[] = [],
    formation: Film[] = [],
    passes: Film[] = [],
    formationPasses: Film[] = [],
    unknown: Film[] = [],
    other: Film[] = [];
  for (const play of plays) {
    const kind = classify(play);
    if (kind === "other" || play.down !== situation.down || play.distance !== situation.distance)
      other.push(play);
    else if (kind === "unknown") unknown.push(play);
    else {
      all.push(play);
      if (kind === "pass") passes.push(play);
      if (normalize(play.formation) === normalize(situation.formation)) {
        formation.push(play);
        if (kind === "pass") formationPasses.push(play);
      }
    }
  }
  const difference =
    formation.length && all.length
      ? 100 * (formationPasses.length / formation.length - passes.length / all.length)
      : null;
  return { all, formation, passes, formationPasses, unknown, other, difference };
}
