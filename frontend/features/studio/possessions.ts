import { apiJson } from "../../lib/api-client";
import type { Film } from "../../lib/types";
import { playerLabel, type Person } from "./players";
import { offensivePass } from "../library/play-result";
import { gameOrder } from "../library/session-labels";
export type Entry = {
  film_id: string;
  drive: string;
  to_goal: number | null;
  gain: number | null;
  points: number | null;
  outcome: string;
  target_id: string | null;
};
type Observation = {
  receiver_id: string | null;
  receiver: string;
  unit: string;
  result: string;
  pass_outcome: Film["pass_outcome"];
};
export type Sheet = {
  football: boolean;
  observed: Observation[];
  revision: number;
  film_ids: string[];
  plays: Entry[];
  red_zone: number | null;
};
// A fresh sheet can arrive after another coach has changed the film behind
// an already-open report. Compare the entire source, including hidden plays.
export function sameSource(sheet: Sheet, source: Film[], football: boolean) {
  return (
    sheet.football === football &&
    sheet.film_ids.length === source.length &&
    sheet.observed.length === (football ? source.length : 0) &&
    source.every((film, index) => {
      if (film.id !== sheet.film_ids[index]) return false;
      if (!football) return true;
      const observed = sheet.observed[index];
      return (
        observed.receiver_id === (film.player_links?.receiver ?? null) &&
        observed.receiver === (film.scout.receiver ?? "") &&
        observed.unit === (film.scout.unit ?? "") &&
        observed.result === film.result &&
        observed.pass_outcome === film.pass_outcome
      );
    })
  );
}

export function receiverLabels(roster: Person[], season: string) {
  const groups = new Map<string, Person[]>();
  for (const person of roster) {
    if (person.season !== season) continue;
    const label = playerLabel(person).normalize("NFC").toLowerCase();
    const group = groups.get(label);
    if (group) group.push(person);
    else groups.set(label, [person]);
  }
  const labels = new Map<string, string>();
  for (const people of groups.values()) {
    const prefixes = new Set(people.map(({ id }) => id.slice(0, 8)));
    for (const person of people) {
      const suffix = prefixes.size === people.length ? person.id.slice(0, 8) : person.id;
      labels.set(person.id, playerLabel(person) + (people.length > 1 ? " · " + suffix : ""));
    }
  }
  return labels;
}

export function possessions(api: string, game: string, signal: AbortSignal, sheet?: Sheet) {
  return apiJson<Sheet>(
    api + "/api/games/" + encodeURIComponent(game) + "/possessions",
    sheet
      ? {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify(sheet),
        }
      : { signal },
  );
}
export function fresh(id: string): Entry {
  return {
    film_id: id,
    drive: "",
    to_goal: null,
    gain: null,
    points: null,
    outcome: "",
    target_id: null,
  };
}
export function hasScoring(sheet?: Sheet) {
  return (
    sheet?.red_zone != null ||
    !!sheet?.plays.some(
      (row) => row.gain !== null || row.to_goal !== null || row.points !== null || row.outcome,
    )
  );
}

// Use the full source order for both adjacency and completeness, then
// intersect with the visible IDs. Filtering can only remove evidence.
function blocks(films: Film[], entries: Map<string, Entry>) {
  const groups: { id: string; plays: Film[]; entries: Entry[] }[] = [];
  for (const film of films) {
    const entry = entries.get(film.id) ?? fresh(film.id);
    const last = groups.at(-1);
    if (!last || last.id !== entry.drive)
      groups.push({ id: entry.drive, plays: [film], entries: [entry] });
    else {
      last.plays.push(film);
      last.entries.push(entry);
    }
  }
  return groups;
}
export function driveChart(
  films: Film[],
  entries: Map<string, Entry>,
  scope: Set<string>,
  zone: number | null,
) {
  const groups = blocks(films, entries);
  const repeats = new Set<string>(),
    seen = new Set<string>();
  for (const group of groups) {
    if (seen.has(group.id)) repeats.add(group.id);
    seen.add(group.id);
  }
  return groups.flatMap((group) => {
    const plays = group.plays.filter((f) => scope.has(f.id));
    if (!plays.length) return [];
    const rows = group.entries;
    const first = rows[0],
      last = rows[rows.length - 1];
    const partial = plays.length !== rows.length;
    const invalid =
      !group.id ||
      repeats.has(group.id) ||
      rows.slice(0, -1).some((r) => r.outcome || r.points !== null);
    const recorded = rows.every((r) => r.to_goal !== null && r.gain !== null);
    const gain = recorded ? rows.reduce((sum, r) => sum + (r.gain ?? 0), 0) : null;
    const complete = !partial && !invalid && recorded && !!last.outcome && last.points !== null;
    const reached =
      zone !== null &&
      rows.some(
        (r) => r.to_goal !== null && Math.min(r.to_goal, r.to_goal - (r.gain ?? 0)) <= zone,
      );
    return [
      {
        id: group.id,
        plays,
        partial,
        invalid,
        complete,
        reached,
        empty: complete && reached && last.points === 0,
        start: first.to_goal,
        gain,
        points: last.points,
        outcome: last.outcome,
      },
    ];
  });
}
export function successors(
  source: Film[],
  entries: Map<string, Entry>,
  scope: Set<string>,
  matches: (f: Film) => boolean,
) {
  const hits: { before: Film; after: Film }[] = [],
    boundaries: Film[] = [],
    hidden: Film[] = [];
  for (const [index, before] of source.entries()) {
    if (!scope.has(before.id) || !matches(before)) continue;
    const after = source[index + 1],
      entry = entries.get(before.id);
    if (
      !after ||
      after.game_id !== before.game_id ||
      !entry?.drive ||
      entry.drive !== entries.get(after.id)?.drive ||
      entry.outcome ||
      entry.points !== null
    )
      boundaries.push(before);
    else if (!scope.has(after.id)) hidden.push(before);
    else hits.push({ before, after });
  }
  return { hits, boundaries, hidden };
}
function outcome(film: Film) {
  return film.result.trim().replace(/\s+/gu, " ").toLowerCase();
}
export function eligible(film: Film) {
  if (
    film.scout.unit !== "O" ||
    ["spike", "throwaway", "throw away", "throw-away", "sack", "run", "run fd", "run td"].includes(
      outcome(film),
    )
  )
    return false;
  const pass = offensivePass(film);
  return !!pass && pass !== "non_attempt";
}
type Attribution = {
  id: string;
  example: Film;
  catches: Film[];
  targets: Film[];
  complete: Film[];
  drops: Film[];
  unconfirmed: Film[];
};
export function receivers(films: Film[], entries: Map<string, Entry>) {
  const players = new Map<string, Attribution>();
  const unknown: Film[] = [],
    undocumented: Film[] = [],
    excluded: Film[] = [],
    unlinkedCatches: Film[] = [];
  for (const play of [...films].sort(gameOrder)) {
    if (!eligible(play)) {
      excluded.push(play);
      continue;
    }
    const linked = play.player_links?.receiver;
    if (!linked) {
      unknown.push(play);
      if (offensivePass(play) === "complete") unlinkedCatches.push(play);
      continue;
    }
    let line = players.get(linked);
    if (!line) {
      line = {
        id: linked,
        example: play,
        catches: [],
        targets: [],
        complete: [],
        drops: [],
        unconfirmed: [],
      };
      players.set(linked, line);
    }
    const caught = offensivePass(play) === "complete";
    if (caught) line.catches.push(play);
    if (entries.get(play.id)?.target_id === linked) {
      line.targets.push(play);
      if (caught) line.complete.push(play);
      if (outcome(play) === "drop") line.drops.push(play);
    } else {
      line.unconfirmed.push(play);
      undocumented.push(play);
    }
  }
  return { players: [...players.values()], unknown, undocumented, excluded, unlinkedCatches };
}
