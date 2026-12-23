export type FilmLocation = {
  screen: "library" | "watch";
  gameId: string;
  selectedId: string | null;
};

export function readFilmLocation(url: URL): FilmLocation {
  const match = /^\/sessions\/([^/]+)\/?$/.exec(url.pathname);
  if (match) {
    try {
      const session = decodeURIComponent(match[1]);
      return {
        screen: "watch",
        gameId: session === "ungrouped" ? "" : session,
        selectedId: url.searchParams.get("play") || null,
      };
    } catch {
      /* Invalid encoded paths fall back to the library. */
    }
  }
  return { screen: "library", gameId: "", selectedId: null };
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
  if (source.searchParams.get("entry") === "play") query.set("entry", "play");
  const pair = entryPair(source);
  if (pair) query.set("entryPair", pair);
  return query.size ? `${path}?${query}` : path;
}

export function writeFilmLocation(
  location: FilmLocation,
  mode: "push" | "replace",
  fromLibrary = false,
) {
  const url = filmUrl(location, new URL(window.location.href));
  if (`${window.location.pathname}${window.location.search}` === url) return;
  // Let Next.js retain its own router state; store only our navigation marker.
  window.history[mode === "push" ? "pushState" : "replaceState"](
    { filmhubFromLibrary: fromLibrary },
    "",
    url,
  );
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
