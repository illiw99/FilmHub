import { useMemo } from "react";
import { useLocale } from "../../lib/locale";
import type { Film, Game } from "../../lib/types";

type Locale = ReturnType<typeof useLocale>["locale"];
const dates = {
  en: new Intl.DateTimeFormat("en", { dateStyle: "medium" }),
  de: new Intl.DateTimeFormat("de", { dateStyle: "medium" }),
};

export function sessionDate(value: string, locale: Locale) {
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : dates[locale].format(date);
}

export function matchesSessionDate(date: string | null, query: string, locale: Locale) {
  return (
    !!date &&
    !!query &&
    (date.includes(query) || sessionDate(date, locale).toLowerCase().includes(query))
  );
}

export function datedSessionName(game: Pick<Game, "title" | "played_on">, locale: Locale) {
  return game.played_on ? `${sessionDate(game.played_on, locale)} · ${game.title}` : game.title;
}

function normalize(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function duplicates<T>(items: T[], key: (item: T) => string) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const item of items) {
    const value = key(item);
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return repeated;
}

// Count across the team, not the filtered list. Put distinguishing information
// first so it remains visible in narrow pickers and pinned workbook columns.
export function useSessionLabels(games?: Game[]) {
  const { locale, t } = useLocale();
  return useMemo(() => {
    const names = new Map<string, string>();
    const hints = new Map<string, string>();
    if (!games) return { names, hints };
    const title = (game: Game) => normalize(game.title);
    const date = (game: Game) => JSON.stringify([title(game), game.played_on || ""]);
    const titles = duplicates(games, title);
    const dates = duplicates(games, date);
    const ambiguous = games.filter((game) => dates.has(date(game)));
    const week = (game: Game) => JSON.stringify([date(game), game.week]);
    const season = (game: Game) => JSON.stringify([date(game), normalize(game.season || "")]);
    const weeks = duplicates(ambiguous, week);
    const seasons = duplicates(ambiguous, season);
    const shortId = (game: Game) => game.id.slice(-6);
    const ids = duplicates(ambiguous, shortId);
    for (const game of games) {
      names.set(game.id, titles.has(title(game)) ? datedSessionName(game, locale) : game.title);
    }
    for (const game of ambiguous) {
      const hint =
        game.week != null && !weeks.has(week(game))
          ? `${t("Week")} ${game.week}`
          : game.season && !seasons.has(season(game))
            ? game.season
            : "#" + (ids.has(shortId(game)) ? game.id : shortId(game));
      hints.set(game.id, hint);
      names.set(game.id, `${hint} · ${names.get(game.id)}`);
    }
    return { names, hints };
  }, [games, locale, t]);
}

export function gameOrder(a: Film, b: Film) {
  return (
    a.position - b.position || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  );
}

// Stored positions can have gaps after moves and deletions. Count in the
// complete session's playback order before filtering or sorting a view.
export function useClipNames(films: Film[], term?: string) {
  const { t } = useLocale();
  return useMemo(() => {
    const key = (film: Film) => JSON.stringify([film.game_id, normalize(film.title)]);
    const repeated = duplicates(films, key);
    const names = new Map<string, string>();
    if (repeated.size) {
      const ranks = new Map<string | null, number>();
      for (const film of [...films].sort(gameOrder)) {
        const rank = (ranks.get(film.game_id) ?? 0) + 1;
        ranks.set(film.game_id, rank);
        if (repeated.has(key(film)))
          names.set(film.id, `${term ?? t("Play")} ${rank} · ${film.title}`);
      }
    }
    return (film: Film) => names.get(film.id) ?? film.title;
  }, [films, term, t]);
}
