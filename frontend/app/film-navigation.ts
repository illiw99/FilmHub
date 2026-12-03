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

export function filmUrl(location: FilmLocation): string {
  if (location.screen === "library") return "/";
  const query = new URLSearchParams();
  if (location.selectedId) query.set("play", location.selectedId);
  return `/sessions/${encodeURIComponent(location.gameId || "ungrouped")}${query.size ? `?${query}` : ""}`;
}

export function writeFilmLocation(
  location: FilmLocation,
  mode: "push" | "replace",
  fromLibrary = false,
) {
  let url = filmUrl(location);
  const current = new URL(window.location.href);
  if (current.searchParams.get("entry") === "play" || current.searchParams.has("entryPair")) {
    const target = new URL(url, current.origin);
    if (current.searchParams.get("entry") === "play") target.searchParams.set("entry", "play");
    const pair = current.searchParams.get("entryPair");
    if (pair) target.searchParams.set("entryPair", pair);
    url = `${target.pathname}${target.search}`;
  }
  if (`${window.location.pathname}${window.location.search}` === url) return;
  // Let Next.js retain its own router state; store only our navigation marker.
  window.history[mode === "push" ? "pushState" : "replaceState"](
    { filmhubFromLibrary: fromLibrary },
    "",
    url,
  );
}
