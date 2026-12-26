import type { Game } from "../../lib/types";

type Season = { name: string; year: number; id: string };
const natural = new Intl.Collator("en", { numeric: true });

export function normalizeSeasonName(value: string) {
  return (value || "")
    .normalize()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(\d)\s*([/–—-])\s*(?=\d)/g, "$1$2");
}

// Only the label determines season order. Never derive a season or week from a session date.
function seasonYear(name: string) {
  const fullYear = name.match(/(?:^|\D)((?:19|20)\d{2})(?!\d)/);
  if (fullYear) return Number(fullYear[1]);
  // Ignore age brackets, then use the last valid short range (26/27, 26–27 or 2627).
  const label = name.replace(/\bU[ -]?\d{1,2}[/–—-]\d{1,2}\b/gi, " ");
  let year = 0;
  for (const range of label.matchAll(/(?:^|\D)(\d{2})[/–—-]?(\d{2})(?!\d)/g)) {
    const start = Number(range[1]);
    if ((start + 1) % 100 === Number(range[2])) year = (start >= 70 ? 1900 : 2000) + start;
  }
  return year;
}

function compareSeasons(a: Season, b: Season) {
  return (
    Number(!a.name) - Number(!b.name) ||
    b.year - a.year ||
    natural.compare(a.name, b.name) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

export function indexSessionSeasons(games: Game[], selected: string) {
  const seasons = new Map<string, Season>();
  function register(value: string) {
    const name = normalizeSeasonName(value);
    const key = name.toLowerCase();
    let season = seasons.get(key);
    if (!season) {
      season = { name, year: seasonYear(name), id: `session-season-${seasons.size}` };
      seasons.set(key, season);
    }
    return season;
  }
  // An edit can move the last matching session out of the selected season.
  if (selected) register(selected);
  const byGame = new Map(games.map((game) => [game.id, register(game.season)]));
  const options = [...seasons.values()].filter((season) => season.name).sort(compareSeasons);
  return { byGame, options };
}

export function compareWeeklySessions(
  a: Game,
  b: Game,
  byGame: Map<string, Season>,
  ascending: boolean,
) {
  const left = byGame.get(a.id);
  const right = byGame.get(b.id);
  // Ungrouped uploads are a navigation row, not a session with missing metadata.
  if (!left || !right) return Number(!left) - Number(!right);
  if (left !== right) return compareSeasons(left, right);
  if ((a.week ?? null) !== (b.week ?? null)) {
    if (a.week == null) return 1;
    if (b.week == null) return -1;
    return ascending ? a.week - b.week : b.week - a.week;
  }
  return (
    (b.played_on || b.created_at).localeCompare(a.played_on || a.created_at) ||
    natural.compare(a.title, b.title) ||
    a.id.localeCompare(b.id)
  );
}
