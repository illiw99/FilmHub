import type { SessionView } from "./session-navigation";

export const workbookGroups = ["Overview", "Situation", "Offense", "Defense", "Outcome"] as const;
export type WorkbookGroup = (typeof workbookGroups)[number];
export type LibraryView = "clips" | "breakdown" | "videos";

export type FilmLocation = {
  gameId: string;
  selectedId: string | null;
  group?: WorkbookGroup;
} & ({ screen: "library"; view?: LibraryView } | { screen: "watch"; view?: SessionView });

export function readFilmLocation(url: URL): FilmLocation {
  const match = /^\/sessions\/([^/]+)\/?$/.exec(url.pathname);
  const view = url.searchParams.get("view");
  const group =
    view === "breakdown"
      ? workbookGroups.find((name) => name.toLowerCase() === url.searchParams.get("group"))
      : undefined;
  if (match) {
    try {
      const session = decodeURIComponent(match[1]);
      const gameId = session === "ungrouped" ? "" : session;
      const report = gameId && (view === "breakdown" || view === "stats");
      return {
        screen: "watch",
        gameId,
        selectedId: url.searchParams.get("play") || null,
        view:
          url.searchParams.get("entry") !== "play" &&
          (report || view === "data" || view === "comments")
            ? view
            : "clips",
        group,
      };
    } catch {
      /* Invalid encoded paths fall back to the library. */
    }
  }
  return {
    screen: "library",
    gameId: "",
    selectedId: null,
    view:
      url.pathname === "/" && (view === "clips" || view === "breakdown" || view === "videos")
        ? view
        : undefined,
    group,
  };
}

export function entryPair(url: URL): string {
  const pair = url.searchParams.get("entryPair");
  return pair && /^[a-zA-Z0-9_-]{1,128}$/.test(pair) ? pair : "";
}

// Copy only the entry-window settings owned by Film Hub, never an arbitrary query or hash.
export function filmUrl(location: FilmLocation, source: URL): string {
  const path =
    location.screen === "library"
      ? "/"
      : `/sessions/${encodeURIComponent(location.gameId || "ungrouped")}`;
  const query = new URLSearchParams();
  if (location.screen === "watch" && location.selectedId) query.set("play", location.selectedId);
  if (location.view && !(location.screen === "watch" && location.view === "clips"))
    query.set("view", location.view);
  if (location.view === "breakdown" && location.group && location.group !== "Overview")
    query.set("group", location.group.toLowerCase());
  if (source.searchParams.get("entry") === "play") query.set("entry", "play");
  const pair = entryPair(source);
  if (pair) query.set("entryPair", pair);
  return query.size ? `${path}?${query}` : path;
}

export function libraryDepth() {
  const depth = window.history.state?.filmhubLibraryDepth;
  return Number.isSafeInteger(depth) && depth > 0 && depth < history.length ? depth : 0;
}

export function writeFilmLocation(
  location: FilmLocation,
  mode: "push" | "replace",
  fromLibrary = false,
) {
  const url = filmUrl(location, new URL(window.location.href));
  if (`${window.location.pathname}${window.location.search}` === url) return;
  // Only count actual pushes between entering the session and using ← Library.
  const depth = libraryDepth();
  const filmhubLibraryDepth =
    location.screen === "library"
      ? 0
      : fromLibrary
        ? 1
        : depth && mode === "push"
          ? depth + 1
          : depth;
  window.history[mode === "push" ? "pushState" : "replaceState"](
    {
      filmhubLibraryDepth,
      filmhubVisit: mode === "replace" ? history.state?.filmhubVisit : undefined,
    },
    "",
    url,
  );
}

// Browser history stores only a lookup key. Team filters, custom field values and
// report options stay in the mounted FilmRoom and disappear on account changes.
export function visitKey(): string {
  if (typeof history.state?.filmhubVisit === "string") return history.state.filmhubVisit;
  const key = crypto.getRandomValues(new Uint32Array(2)).join("-");
  history.replaceState({ ...history.state, filmhubVisit: key }, "");
  return key;
}

export type AccountPath = "/clubs" | "/teams" | "/profile" | "/profile/admin" | "/profile/team";

export function accountPath(): AccountPath | null {
  const path = window.location.pathname;
  if (path === "/organizations") return "/clubs"; // Existing shared links.
  return path === "/clubs" ||
    path === "/teams" ||
    path === "/profile" ||
    path === "/profile/admin" ||
    path === "/profile/team"
    ? path
    : null;
}

// Persist only a canonical room path, never a hash, token or arbitrary redirect.
export function accountOrigin(): string {
  const path = window.history.state?.filmhubProfile;
  if (typeof path !== "string" || !(path.startsWith("/sessions/") || path.startsWith("/?")))
    return "/";
  const url = new URL(path, window.location.origin);
  return filmUrl(readFilmLocation(url), url) === path ? path : "/";
}
