"use client";
import AccountAccess from "./account-access";
import AdminConsole from "./admin-console";
import { apiFetch, apiJson } from "./api-client";
import { useEffect, useRef, useState } from "react";
import SessionForm, { SessionTitleForm, sessionDate, sessionTypes } from "./session-form";
import OrganizePlays from "./organize-plays";
import { useDrawingAutosave } from "./use-drawing-autosave";
import type { DrawingDraft, DrawingDrafts } from "./video-drawings";
import FilmReview, { ControlIcon } from "./film-review";
import ConversionProgress from "./conversion-progress";
import ThemeToggle from "./theme-toggle";
import PlayMetadata, { type PlayDraft } from "./play-metadata";
import UploadPlays from "./upload-plays";
import { readFilmLocation, writeFilmLocation, type FilmLocation } from "./film-navigation";
import type { Film, Game, Identity } from "./types";

function FieldGraphic({ variant = 0 }: { variant?: number }) {
  return (
    <svg
      className="fieldGraphic"
      viewBox="0 0 400 210"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M18 15H382V195H18Z M18 45H382 M18 75H382 M18 105H382 M18 135H382 M18 165H382 M200 15V195"
        stroke="currentColor"
        strokeOpacity=".2"
      />
      {[65, 110, 155, 245, 290, 335].map((x) => (
        <path
          key={x}
          d={`M${x} 98v14 M${x} 38v14 M${x} 158v14`}
          stroke="currentColor"
          strokeOpacity=".3"
        />
      ))}
      <path
        d={variant % 2 ? "M80 165V110L160 65H290" : "M85 165V95H220L300 45"}
        stroke="var(--tactical-accent)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={variant % 2 ? "M277 55L291 65L277 75" : "M283 45H301V63"}
        stroke="var(--tactical-accent)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M150 165V128L238 165 M270 165V114"
        stroke="currentColor"
        strokeOpacity=".6"
        strokeWidth="2"
        strokeDasharray="6 5"
      />
      {[85, 150, 210, 270, 325].map((x) => (
        <circle
          key={x}
          cx={x}
          cy="172"
          r="6"
          fill="var(--field-base)"
          stroke="currentColor"
          strokeWidth="2"
        />
      ))}
      <circle cx="85" cy="172" r="3" fill="var(--tactical-accent)" />
    </svg>
  );
}

export default function Home() {
  const [api, setApi] = useState("");
  const revision = useRef(0);
  const reelRef = useRef<HTMLDivElement>(null);
  const activeReelRef = useRef<HTMLTableRowElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [authAction, setAuthAction] = useState<"login" | "invite" | "reset">("login");
  const [authToken, setAuthToken] = useState("");
  const [adminOpen, setAdminOpen] = useState(false);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [games, setGames] = useState<Game[]>([]);
  const [films, setFilms] = useState<Film[]>([]);
  const [gameId, setGameId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [screen, setScreen] = useState<"library" | "watch">("library");
  const [navigationReady, setNavigationReady] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [librarySort, setLibrarySort] = useState("recent");
  const [clipQuery, setClipQuery] = useState("");
  const [clipDown, setClipDown] = useState("");
  const [clipFormation, setClipFormation] = useState("");
  const [clipResult, setClipResult] = useState("");
  const [clipTag, setClipTag] = useState("");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [drawingSessions, setDrawingSessions] = useState<Record<string, string>>({});
  const [drawingDrafts, setDrawingDrafts] = useState<DrawingDrafts>({});
  const [drafts, setDrafts] = useState<Record<string, PlayDraft>>({});
  const drawingAutosave = useDrawingAutosave(
    api,
    identity?.role === "coach" ? identity.username + ":" + (identity.team_id ?? "") : "",
    drawingDrafts,
    setDrawingDrafts,
    films,
    drawingSessions,
  );
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const optionalColumns = [
    "Down & Distance",
    "Formation",
    "O# Call",
    "D# Call",
    "Result",
    "Tags",
    "Comment",
  ];
  const columnVisible = (label: string) => !hiddenColumns.includes(label);
  function updateDraft(id: string, draft?: PlayDraft) {
    setDrafts((items) => {
      const next = { ...items };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }
  function updateDrawingDraft(id: string, draft?: DrawingDraft) {
    setDrawingDrafts((items) => {
      const next = { ...items };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }
  useEffect(() => {
    if (!Object.keys(drafts).length && !Object.keys(drawingDrafts).length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [drafts, drawingDrafts]);
  const [showUpload, setShowUpload] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [playIntent, setPlayIntent] = useState(false);
  const [wideView, setWideView] = useState(false);
  const [muted, setMuted] = useState(true);
  const [playRequest, setPlayRequest] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const coach = identity?.role === "coach";
  const game = games.find((item) => item.id === gameId);
  const sessionSummary = game
    ? [
        sessionTypes.find((item) => item.value === game.session_type)?.label,
        game.event,
        game.participants,
        game.played_on ? sessionDate(game.played_on) : "",
        ...game.tags,
        game.notes,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const plays = films
    .filter((film) => (film.game_id || "") === gameId)
    .sort(
      (a, b) =>
        a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }) ||
        a.id.localeCompare(b.id),
    );
  const selectedIndex = plays.findIndex((film) => film.id === selectedId);
  const currentIndex = selectedIndex < 0 && plays.length ? 0 : selectedIndex;
  const currentFilm = plays[currentIndex];
  const missingSession = !!gameId && !game;
  const hasPending = films.some(
    (film) =>
      film.status === "queued" || film.status === "processing" || film.status === "deleting",
  );

  function applyLocation(location: FilmLocation) {
    setScreen(location.screen);
    setGameId(location.gameId);
    setSelectedId(location.selectedId);
    setPlayIntent(false);
    setShowUpload(false);
    setClipQuery("");
    setMessage("");
    setAdminOpen(false);
    clearClipFilters();
  }

  function clearClipFilters() {
    setClipDown("");
    setClipFormation("");
    setClipResult("");
    setClipTag("");
    setReviewOnly(false);
  }

  function markedForReview(film: Film) {
    return film.tags.some((tag) => tag.toLowerCase() === "review");
  }

  async function toggleReview(film: Film) {
    if (!coach || busy || film.status === "deleting") return;
    const marked = markedForReview(film);
    if (!marked && film.tags.length >= 20) {
      setError("Remove a tag before marking this play for review (20 tags maximum).");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await apiJson<Film>(`${api}/api/films/${film.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tags: marked
            ? film.tags.filter((tag) => tag.toLowerCase() !== "review")
            : [...film.tags, "Review"],
        }),
      });
      revision.current += 1;
      setFilms((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setMessage(marked ? "Play removed from team review." : "Play marked for team review.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update review mark.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    function restoreLocation() {
      applyLocation(readFilmLocation(new URL(window.location.href)));
    }
    restoreLocation();
    setNavigationReady(true);
    window.addEventListener("popstate", restoreLocation);
    return () => window.removeEventListener("popstate", restoreLocation);
  }, []);

  useEffect(() => {
    if (
      !navigationReady ||
      loading ||
      needsLogin ||
      !identity ||
      screen !== "watch" ||
      missingSession
    )
      return;
    const location = readFilmLocation(new URL(window.location.href));
    // A Back/Forward event may already have changed the URL ahead of this render.
    if (
      location.screen !== screen ||
      location.gameId !== gameId ||
      location.selectedId !== selectedId
    )
      return;
    const nextId = currentFilm?.id || null;
    if (selectedId && selectedId !== nextId) {
      setMessage(
        currentFilm
          ? "That play is unavailable. Showing the first available play."
          : "That play is unavailable.",
      );
      setPlayIntent(false);
    }
    if (selectedId !== nextId) setSelectedId(nextId);
    writeFilmLocation(
      { screen, gameId, selectedId: nextId },
      "replace",
      !!window.history.state?.filmhubFromLibrary,
    );
  }, [
    navigationReady,
    loading,
    needsLogin,
    identity,
    screen,
    gameId,
    selectedId,
    currentFilm?.id,
    missingSession,
  ]);

  useEffect(() => {
    if (screen !== "watch" || !reelRef.current || !activeReelRef.current) return;
    const container = reelRef.current;
    const row = activeReelRef.current;
    const top =
      row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    container.scrollTo({ top: Math.max(0, top - 48), behavior: "smooth" });
  }, [screen, currentFilm?.id, currentIndex]);

  useEffect(() => {
    function expired() {
      if (identity?.mode !== "accounts") return;
      revision.current += 1;
      setIdentity(null);
      setFilms([]);
      setGames([]);
      setDrafts({});
      setDrawingDrafts({});
      setDrawingSessions({});
      setNeedsLogin(true);
      setAuthAction("login");
      setAuthToken("");
      setAdminOpen(false);
      setScreen("library");
      setPlayIntent(false);
    }
    window.addEventListener("filmhub-session-expired", expired);
    return () => window.removeEventListener("filmhub-session-expired", expired);
  }, [identity?.mode]);

  function selectGame(id: string) {
    const location: FilmLocation = { screen: "watch", gameId: id, selectedId: null };
    writeFilmLocation(location, "push", screen === "library");
    applyLocation(location);
    window.scrollTo({ top: 0 });
  }
  function selectPlay(id: string, start = true) {
    writeFilmLocation(
      { screen: "watch", gameId, selectedId: id },
      "replace",
      !!window.history.state?.filmhubFromLibrary,
    );
    setSelectedId(id);
    setPlayIntent(start);
    setPlayRequest((value) => value + 1);
    setMessage("");
  }
  function showLibrary() {
    if (window.history.state?.filmhubFromLibrary) {
      window.history.back();
      return;
    }
    const location: FilmLocation = { screen: "library", gameId: "", selectedId: null };
    writeFilmLocation(location, "push");
    applyLocation(location);
  }
  function nextPlay() {
    const next = plays.slice(currentIndex + 1).find((film) => film.status !== "deleting");
    if (next) selectPlay(next.id);
    else {
      setPlayIntent(false);
      setMessage("End of session. You have watched the last play.");
    }
  }
  function previousPlay() {
    const previous = plays
      .slice(0, currentIndex)
      .reverse()
      .find((film) => film.status !== "deleting");
    if (previous) selectPlay(previous.id);
  }

  async function load(base = api) {
    const snapshot = revision.current;
    const meResponse = await apiFetch(`${base}/api/me`);
    if (meResponse.status === 401) {
      const status = await apiJson<{ mode: string }>(`${base}/auth/status`);
      setIdentity(null);
      setFilms([]);
      setGames([]);
      if (status.mode === "accounts") {
        setNeedsLogin(true);
        return;
      }
      throw new Error("Sign in through your team’s film address to access the library.");
    }
    if (!meResponse.ok) throw new Error("Could not check your account. Please try again.");
    const me: Identity = await meResponse.json();
    setIdentity(me);
    setNeedsLogin(false);
    if (me.mode === "accounts" && !me.team_id) {
      setFilms([]);
      setGames([]);
      return;
    }
    const responses = await Promise.all(
      ["films", "games"].map((path) => apiFetch(`${base}/api/${path}`)),
    );
    if (responses.some((response) => !response.ok))
      throw new Error("Could not load the library. Check the API and database migrations.");
    const [nextFilms, nextGames]: [Film[], Game[]] = await Promise.all([
      responses[0].json(),
      responses[1].json(),
    ]);
    if (snapshot === revision.current) {
      setFilms(nextFilms);
      setGames(nextGames);
    }
  }

  async function initialize() {
    setLoading(true);
    try {
      const response = await apiFetch("/config");
      if (!response.ok) throw new Error("Could not load API configuration.");
      const configuration = await response.json();
      let apiUrl: string = configuration.apiUrl;
      // Local cookie sessions require the website and API to use the same host.
      if (["localhost", "127.0.0.1"].includes(location.hostname)) {
        const address = new URL(apiUrl, location.origin);
        if (["localhost", "127.0.0.1"].includes(address.hostname)) {
          address.hostname = location.hostname;
          apiUrl = address.href.replace(/\/$/, "");
        }
      }
      setApi(apiUrl);
      const fragment = new URLSearchParams(location.hash.slice(1));
      const token = fragment.get("invite") || fragment.get("reset");
      if (token) {
        setAuthAction(fragment.has("invite") ? "invite" : "reset");
        setAuthToken(token);
        history.replaceState(null, "", location.pathname + location.search);
        setNeedsLogin(true);
        return;
      }
      await load(apiUrl);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    initialize().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    function accessLink() {
      const fragment = new URLSearchParams(location.hash.slice(1));
      const token = fragment.get("invite") || fragment.get("reset");
      if (!token) return;
      setAuthAction(fragment.has("invite") ? "invite" : "reset");
      setAuthToken(token);
      history.replaceState(null, "", location.pathname + location.search);
      setNeedsLogin(true);
    }
    window.addEventListener("hashchange", accessLink);
    return () => window.removeEventListener("hashchange", accessLink);
  }, []);

  useEffect(() => {
    if (!api || !hasPending || needsLogin) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const snapshot = revision.current;
      try {
        const response = await apiFetch(`${api}/api/films`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Could not refresh processing status.");
        const updated: Film[] = await response.json();
        if (!controller.signal.aborted && snapshot === revision.current) setFilms(updated);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Could not refresh status.");
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
    }
    timer = setTimeout(poll, 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, hasPending, needsLogin]);

  function saveSession(session: Game) {
    revision.current += 1;
    setGames((items) => [session, ...items.filter((item) => item.id !== session.id)]);
  }
  function assignedPlays(moved: Film[]) {
    const byId = new Map(moved.map((film) => [film.id, film]));
    revision.current += 1;
    setFilms((items) => items.map((film) => byId.get(film.id) || film));
  }

  async function retry(film: Film) {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${film.id}/retry`, { method: "POST" });
      if (!response.ok)
        throw new Error("Could not queue this video. Refresh and check your coach access.");
      const updated: Film = await response.json();
      updateDraft(film.id);
      revision.current += 1;
      setFilms((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Retry failed.");
    } finally {
      setBusy(false);
    }
  }

  async function deletePlay(film: Film) {
    if (busy || !coach || film.status === "processing" || film.status === "deleting") return;
    if (
      !window.confirm(
        `Permanently delete “${film.title}”? Its original video, processed copy, saved segments and comments will be removed. This cannot be undone.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${film.id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(
          typeof payload.detail === "string" ? payload.detail : "Could not delete this play.",
        );
      }
      const updated: Film = await response.json();
      updateDraft(film.id);
      updateDrawingDraft(film.id);
      revision.current += 1;
      setFilms((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      if (currentFilm?.id === film.id) {
        const nextId = plays[currentIndex + 1]?.id || plays[currentIndex - 1]?.id || null;
        writeFilmLocation(
          { screen: "watch", gameId, selectedId: nextId },
          "replace",
          !!window.history.state?.filmhubFromLibrary,
        );
        setSelectedId(nextId);
        setPlayIntent(false);
      }
      setMessage(
        "Permanent deletion queued. The play will disappear when its video files and discussion have been removed.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete this play.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (
      (Object.keys(drafts).length || Object.keys(drawingDrafts).length) &&
      !window.confirm("Discard unsaved play information and drawings and sign out?")
    )
      return;
    setBusy(true);
    setError("");
    try {
      await apiJson(`${api}/auth/logout`, { method: "POST" });
      revision.current += 1;
      setIdentity(null);
      setFilms([]);
      setGames([]);
      setDrafts({});
      setDrawingDrafts({});
      setDrawingSessions({});
      writeFilmLocation({ screen: "library", gameId: "", selectedId: null }, "replace");
      setAdminOpen(false);
      setScreen("library");
      setAuthAction("login");
      setAuthToken("");
      setNeedsLogin(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  const tagSuggestions = [
    ...new Map(
      games.flatMap((item) => item.tags || []).map((tag) => [tag.toLowerCase(), tag]),
    ).values(),
  ].sort((a, b) => a.localeCompare(b));
  const entries = [
    ...games.map((item) => ({
      ...item,
      group: "Session",
      count: films.filter((film) => film.game_id === item.id).length,
    })),
    {
      id: "",
      title: "Ungrouped uploads",
      opponent: "",
      created_at: "",
      group: "Ungrouped",
      count: films.filter((film) => !film.game_id).length,
      session_type: "other",
      event: "",
      participants: "",
      played_on: null,
      notes: "",
      tags: [] as string[],
    },
  ]
    .filter((item) =>
      `${item.title} ${item.opponent} ${item.event} ${item.participants} ${item.tags.join(" ")} ${item.notes}`
        .toLowerCase()
        .includes(libraryQuery.toLowerCase()),
    )
    .filter((item) => !typeFilter || (!!item.id && item.session_type === typeFilter))
    .filter((item) =>
      tagFilters.every((tag) =>
        item.tags.some((value) => value.toLowerCase() === tag.toLowerCase()),
      ),
    )
    .sort((a, b) =>
      librarySort === "title"
        ? a.title.localeCompare(b.title)
        : librarySort === "oldest"
          ? (a.played_on || a.created_at).localeCompare(b.played_on || b.created_at)
          : (b.played_on || b.created_at).localeCompare(a.played_on || a.created_at),
    );
  const activeClipFilters = [clipDown, clipFormation, clipResult, clipTag, reviewOnly].filter(
    Boolean,
  ).length;
  const clipFilterOptions = (field: "formation" | "result") =>
    [...new Set(plays.map((film) => film[field]).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b),
    );
  const clipTags = [...new Set(plays.flatMap((film) => film.tags))].sort((a, b) =>
    a.localeCompare(b),
  );
  const visiblePlays = plays
    .map((film, index) => ({ film, index }))
    .filter(({ film }) =>
      [
        film.title,
        film.down === 0 ? "PAT" : film.down,
        film.distance,
        film.formation,
        film.offense_call,
        film.defense_call,
        film.result,
        ...film.tags,
        film.comment,
      ]
        .join(" ")
        .toLowerCase()
        .includes(clipQuery.toLowerCase()),
    )
    .filter(
      ({ film }) =>
        (!clipDown || (film.down !== null && String(film.down) === clipDown)) &&
        (!clipFormation || film.formation === clipFormation) &&
        (!clipResult || film.result === clipResult) &&
        (!clipTag || film.tags.includes(clipTag)) &&
        (!reviewOnly || markedForReview(film)),
    );
  const canPrevious = plays.slice(0, currentIndex).some((film) => film.status !== "deleting");
  const canNext = plays.slice(currentIndex + 1).some((film) => film.status !== "deleting");
  const transport = (
    <div className="replayBar" aria-label="Step through plays">
      <button
        type="button"
        className="secondary"
        disabled={!canPrevious}
        onClick={previousPlay}
        aria-label="Previous play"
        title="Previous play"
      >
        <ControlIcon name="previous" />
      </button>
      <button
        type="button"
        className="secondary"
        disabled={!canNext}
        onClick={nextPlay}
        aria-label="Next play"
        title="Next play"
      >
        <ControlIcon name="next" />
      </button>
    </div>
  );

  if (needsLogin)
    return (
      <AccountAccess
        api={api}
        action={authAction}
        token={authToken}
        onSignedIn={(me) => {
          applyLocation(readFilmLocation(new URL(window.location.href)));
          setIdentity(me);
          setNeedsLogin(false);
          setAuthAction("login");
          setAuthToken("");
          setError("");
          setLoading(true);
          load()
            .catch((e) => setError(e.message))
            .finally(() => setLoading(false));
        }}
      />
    );

  return (
    <main
      className={`filmApp ${screen === "watch" ? "watchScreen" : "libraryScreen"}`}
      onPointerUpCapture={(event) =>
        (event.target as Element).closest<HTMLButtonElement>("button")?.blur()
      }
    >
      <div className="appTopbar">
        <span>Film Hub</span>
        <div className="accountActions">
          {identity && <span className="signedInAccount">{identity.username}</span>}
          <ThemeToggle />
          {identity?.is_maintainer && (
            <button className="secondary" onClick={() => setAdminOpen((value) => !value)}>
              {adminOpen ? "Film Hub" : "Admin console"}
            </button>
          )}
          {(identity?.mode === "accounts" || (!identity && !!api)) && (
            <button
              type="button"
              className="secondary logoutButton"
              disabled={busy}
              onClick={signOut}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 4H4v16h5m6-12 4 4-4 4M9 12h10" />
              </svg>
              Log out
            </button>
          )}
        </div>
      </div>
      {adminOpen && identity?.is_maintainer ? (
        <AdminConsole
          api={api}
          onClose={() => setAdminOpen(false)}
          onChanged={() => {
            void load().catch((e) => setError(e.message));
          }}
        />
      ) : identity?.mode === "accounts" && !identity.team_id ? (
        <section className="accessCard">
          <h1>Your account is ready</h1>
          <p>
            You don’t have a team membership yet. Contact your maintainer for access to the library.
          </p>
        </section>
      ) : screen === "library" ? (
        <>
          <header className="filmLibraryHeader tacticalHero">
            <div>
              <span className="roomEyebrow">FILMROOM / TEAM OPERATIONS</span>
              <h1>
                See the play.
                <br />
                <span>Own the next one.</span>
              </h1>
              <p>Your sessions, your footage, your next coaching session.</p>
              <div className="roomMetrics">
                <span>
                  <strong>{games.length}</strong> {games.length === 1 ? "session" : "sessions"}
                </span>
                <span>
                  <strong>{films.length}</strong> plays
                </span>
                <span>
                  <i className="liveDot" />
                  Private team library
                </span>
              </div>
            </div>
            <div className="heroField">
              <FieldGraphic />
              <span>THE NEXT PLAY STARTS HERE</span>
            </div>
            {identity && (
              <span className="accountLabel">
                {identity.username} · {identity.role}
                {identity.mode === "development" ? " · Development" : ""}
              </span>
            )}
          </header>
          {error && (
            <div className="notice error" role="alert">
              {error}{" "}
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setError("");
                  initialize().catch((e) => setError(e.message));
                }}
              >
                Refresh library
              </button>
            </div>
          )}
          {message && (
            <p className="notice" role="status">
              {message}
            </p>
          )}
          {coach && (
            <>
              <details className="createGame">
                <summary>Create film session</summary>
                <SessionForm
                  api={api}
                  suggestions={tagSuggestions}
                  disabled={busy || loading}
                  onBusyChange={setBusy}
                  onSaved={(session) => {
                    saveSession(session);
                    selectGame(session.id);
                    setShowUpload(true);
                    setMessage("Session created. Add your play files here.");
                  }}
                />
              </details>
              <OrganizePlays
                api={api}
                films={films}
                sessions={games}
                suggestions={tagSuggestions}
                disabled={busy || loading}
                onBusyChange={setBusy}
                onSessionSaved={saveSession}
                onAssigned={assignedPlays}
              />
            </>
          )}
          <div className="libraryFilters">
            <label className="srOnly" htmlFor="library-sort">
              Sort library
            </label>
            <select
              id="library-sort"
              value={librarySort}
              onChange={(event) => setLibrarySort(event.target.value)}
            >
              <option value="recent">Recent</option>
              <option value="oldest">Oldest first</option>
              <option value="title">Title A–Z</option>
            </select>
            <label className="srOnly" htmlFor="library-search">
              Search library
            </label>
            <input
              id="library-search"
              type="search"
              placeholder="Search sessions, events, participants or tags"
              value={libraryQuery}
              onChange={(event) => setLibraryQuery(event.target.value)}
            />
          </div>
          <div className="sessionFilters">
            <label htmlFor="session-type-filter">Session type</label>
            <select
              id="session-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="">All types</option>
              {sessionTypes.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <span>Tags</span>
            <div className="sessionTags">
              {tagSuggestions.map((tag) => (
                <button
                  type="button"
                  key={tag.toLowerCase()}
                  className="sessionTag"
                  aria-pressed={tagFilters.includes(tag)}
                  onClick={() =>
                    setTagFilters((current) =>
                      current.includes(tag)
                        ? current.filter((item) => item !== tag)
                        : [...current, tag],
                    )
                  }
                >
                  {tag}
                </button>
              ))}
              {!tagSuggestions.length && <small>No tags yet</small>}
            </div>
            {(typeFilter || tagFilters.length > 0) && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setTypeFilter("");
                  setTagFilters([]);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          <div className="gameSectionHeading">
            <div>
              <span className="roomEyebrow">FILM SESSIONS</span>
              <h2>Your session board</h2>
            </div>
            <span>
              {entries.length} {entries.length === 1 ? "collection" : "collections"}
            </span>
          </div>
          {loading ? (
            <p role="status">Loading library…</p>
          ) : (
            <nav className="gameCardGrid" aria-label="Select a film session">
              {entries.map((item, index) => {
                const gameFilms = films.filter((film) => (film.game_id || "") === item.id);
                const ready = gameFilms.filter(
                  (film) => film.status === "ready" || film.status === "original",
                ).length;
                const pending = gameFilms.filter(
                  (film) =>
                    film.status === "queued" ||
                    film.status === "processing" ||
                    film.status === "deleting",
                ).length;
                return (
                  <button
                    key={item.id || "ungrouped"}
                    className={`gameCard ${!item.id ? "ungroupedCard" : ""}`}
                    disabled={busy}
                    onClick={() => selectGame(item.id)}
                  >
                    <div className="gameCardField">
                      <FieldGraphic variant={index} />
                      <span className="gameCardType">
                        {item.id ? item.session_type.toUpperCase() : "UNASSIGNED"}
                      </span>
                      <span className="gameCardIndex">{String(index + 1).padStart(2, "0")}</span>
                    </div>
                    <div className="gameCardBody">
                      <div className="gameCardDate">
                        {item.played_on ? (
                          <time dateTime={item.played_on}>{sessionDate(item.played_on)}</time>
                        ) : item.created_at ? (
                          "Date not set"
                        ) : (
                          "Organize your footage"
                        )}
                      </div>
                      <h3>{item.title}</h3>
                      <p>
                        {item.participants ||
                          (item.opponent
                            ? `vs. ${item.opponent}`
                            : item.id
                              ? "Team film session"
                              : "Organize these plays into a session")}
                        {item.event ? ` · ${item.event}` : ""}
                      </p>
                      <div className="sessionTags">
                        {item.tags.map((tag) => (
                          <span className="sessionTag" key={tag.toLowerCase()}>
                            {tag}
                          </span>
                        ))}
                      </div>
                      <div className="gameCardFooter">
                        <span>
                          <strong>{item.count}</strong> plays
                          {pending ? (
                            <small> · {pending} pending</small>
                          ) : ready > 0 ? (
                            <small> · {ready} ready</small>
                          ) : null}
                        </span>
                        <span className="openGameArrow" aria-hidden="true">
                          ↗
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
              {entries.length === 0 && (
                <p className="noGameResults">No sessions match your search or filters.</p>
              )}
            </nav>
          )}
        </>
      ) : (
        <>
          <header className="watchHeader">
            <div className="watchHeaderTitle">
              <span className="roomEyebrow">FILMROOM / REVIEW</span>
              <div className="watchTitleLine">
                <h1>{game?.title || (gameId ? "Session unavailable" : "Ungrouped uploads")}</h1>
                {sessionSummary && (
                  <p className="watchSessionSummary" title={sessionSummary}>
                    {sessionSummary}
                  </p>
                )}
              </div>
            </div>
            <div className="watchHeaderActions">
              {coach && (
                <button
                  className="secondary uploadIconButton"
                  disabled={!api || loading || busy || missingSession}
                  aria-label="Upload plays"
                  title="Upload plays"
                  aria-controls="add-plays-panel"
                  onClick={() => uploadInputRef.current?.click()}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
                  </svg>
                </button>
              )}
              <button className="secondary" disabled={busy} onClick={showLibrary}>
                ← Library
              </button>
            </div>
          </header>
          {coach && (
            <section
              id="add-plays-panel"
              className="libraryDetails watchUpload"
              hidden={!showUpload}
              aria-labelledby="add-plays-heading"
            >
              <h2 id="add-plays-heading">Add plays</h2>
              {game && (
                <SessionTitleForm
                  key={`${game.id}:${game.title}`}
                  api={api}
                  session={game}
                  disabled={!api || loading || busy}
                  onBusyChange={setBusy}
                  onSaved={(session) => {
                    saveSession(session);
                    setMessage("Game title saved.");
                  }}
                />
              )}
              <p className="muted">
                {game
                  ? `New clips will be added to ${game.title}.`
                  : "New clips will be saved without a session. You can assign them to a session from the library."}
              </p>
              <UploadPlays
                key={gameId}
                api={api}
                gameId={gameId}
                inputRef={uploadInputRef}
                onFilesSelected={() => setShowUpload(true)}
                disabled={!api || loading || busy}
                onBusyChange={setBusy}
                onUploaded={(film) => {
                  revision.current += 1;
                  setFilms((items) => [film, ...items.filter((item) => item.id !== film.id)]);
                }}
              />
            </section>
          )}
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="notice" role="status">
              {message}
            </p>
          )}
          {loading ? (
            <p role="status">Loading clips…</p>
          ) : missingSession ? (
            <div className="empty">
              <strong>Session unavailable.</strong>
              <p>This session may have been removed or may not be available to your team.</p>
              <button className="secondary" onClick={showLibrary}>
                Return to library
              </button>
            </div>
          ) : !currentFilm ? (
            <div className="empty">
              <strong>No plays uploaded yet.</strong>
              <p>
                {coach
                  ? "Use the upload icon at the top to add clips."
                  : "Your coach hasn’t uploaded plays for this session yet."}
              </p>
            </div>
          ) : (
            <>
              <div className={`reviewWorkspace${wideView ? " wideVideoView" : ""}`}>
                <section className="cinemaPlayer" aria-label="Selected play">
                  {currentFilm.status === "ready" || currentFilm.status === "original" ? (
                    <FilmReview
                      api={api}
                      film={currentFilm}
                      muted={muted}
                      onMutedChange={setMuted}
                      focusMode={true}
                      drawingDrafts={drawingDrafts}
                      onDrawingSession={(id, key) =>
                        setDrawingSessions((items) => ({ ...items, [id]: key }))
                      }
                      drawingUpdates={drawingAutosave.updates}
                      drawingErrors={drawingAutosave.errors}
                      onRetryDrawing={drawingAutosave.retry}
                      onDrawingDraft={updateDrawingDraft}
                      wideView={wideView}
                      onToggleWideView={() => setWideView((value) => !value)}
                      canNext={canNext}
                      canPrevious={canPrevious}
                      canEdit={coach}
                      autoPlay={playIntent}
                      playRequest={playRequest}
                      onFinished={nextPlay}
                      playNumber={currentIndex + 1}
                      totalPlays={plays.length}
                      forReview={markedForReview(currentFilm)}
                      reviewDisabled={busy}
                      onToggleReview={coach ? () => toggleReview(currentFilm) : undefined}
                      onNext={nextPlay}
                      onPrevious={previousPlay}
                    />
                  ) : (
                    <>
                      <div className="processingPlayer" role="status">
                        <h2>{currentFilm.title}</h2>
                        <p>
                          {currentFilm.status === "failed"
                            ? currentFilm.processing_error
                            : currentFilm.status === "deleting"
                              ? "Permanently deleting this play and its video files…"
                              : currentFilm.status === "processing"
                                ? "Preparing this play for playback…"
                                : "Waiting for video processing…"}
                        </p>
                        <ConversionProgress film={currentFilm} />
                        {playIntent &&
                          currentFilm.status !== "failed" &&
                          currentFilm.status !== "deleting" && (
                            <p>The sequence will continue when this play is ready.</p>
                          )}
                        {currentFilm.status === "failed" && coach && (
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => retry(currentFilm)}
                          >
                            Retry processing
                          </button>
                        )}
                        {currentFilm.status === "failed" && !coach && (
                          <p>Ask your coach to retry processing, or select the next play.</p>
                        )}
                      </div>
                      {transport}
                    </>
                  )}
                </section>
                {currentFilm.status !== "deleting" && (
                  <PlayMetadata
                    key={currentFilm.id}
                    api={api}
                    film={currentFilm}
                    films={films}
                    canEdit={coach}
                    disabled={busy}
                    draft={drafts[currentFilm.id]}
                    onDraftChange={(draft) => updateDraft(currentFilm.id, draft)}
                    onBusyChange={setBusy}
                    onSaved={(film) => {
                      updateDraft(film.id);
                      revision.current += 1;
                      setFilms((items) => items.map((item) => (item.id === film.id ? film : item)));
                      setMessage("Play information saved.");
                    }}
                  />
                )}
              </div>
              <section className="clipBrowser" aria-label="Session clips">
                <div className="clipBrowserHeading">
                  <h2>Clips</h2>
                  <span>{plays.length} clips</span>
                  <button
                    className="secondary reviewFilter"
                    aria-pressed={reviewOnly}
                    onClick={() => setReviewOnly((value) => !value)}
                  >
                    ★ For review
                  </button>
                  <details className="columnPicker">
                    <summary>Columns</summary>
                    <div>
                      {optionalColumns.map((label) => (
                        <label key={label}>
                          <input
                            type="checkbox"
                            checked={columnVisible(label)}
                            onChange={() =>
                              setHiddenColumns((items) =>
                                items.includes(label)
                                  ? items.filter((item) => item !== label)
                                  : [...items, label],
                              )
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </details>
                </div>
                <label className="srOnly" htmlFor="clip-search">
                  Search clips
                </label>
                <input
                  id="clip-search"
                  type="search"
                  placeholder="Search plays, calls, tags or comments"
                  value={clipQuery}
                  onChange={(event) => setClipQuery(event.target.value)}
                />
                <div className="clipQuickFilters">
                  <label>
                    Down
                    <select
                      aria-label="Filter by down"
                      value={clipDown}
                      onChange={(event) => setClipDown(event.target.value)}
                    >
                      <option value="">All downs</option>
                      {[1, 2, 3, 4].map((down) => (
                        <option key={down} value={down}>
                          {down}
                        </option>
                      ))}
                      <option value="0">PAT</option>
                    </select>
                  </label>
                  <label>
                    Formation
                    <select
                      aria-label="Filter by formation"
                      value={clipFormation}
                      onChange={(event) => setClipFormation(event.target.value)}
                    >
                      <option value="">All formations</option>
                      {clipFilterOptions("formation").map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Result
                    <select
                      aria-label="Filter by result"
                      value={clipResult}
                      onChange={(event) => setClipResult(event.target.value)}
                    >
                      <option value="">All results</option>
                      {clipFilterOptions("result").map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Tag
                    <select
                      aria-label="Filter by tag"
                      value={clipTag}
                      onChange={(event) => setClipTag(event.target.value)}
                    >
                      <option value="">All tags</option>
                      {clipTags.map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                  {(activeClipFilters > 0 || clipQuery) && (
                    <button
                      className="secondary"
                      onClick={() => {
                        clearClipFilters();
                        setClipQuery("");
                      }}
                    >
                      Clear filters
                    </button>
                  )}
                </div>
                {(clipQuery || activeClipFilters > 0) && (
                  <p className="muted">
                    Showing {visiblePlays.length} of {plays.length} clips. Playback follows the full
                    list in name order.
                  </p>
                )}
                <div
                  ref={reelRef}
                  className="playListScroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Session clips in playback order"
                >
                  <table className="clipMetadataTable">
                    <thead>
                      <tr>
                        {[
                          "Play",
                          "Down & Distance",
                          "Formation",
                          "O# Call",
                          "D# Call",
                          "Result",
                          "Tags",
                          "Comment",
                          ...(coach ? ["Actions"] : []),
                        ]
                          .filter((label) => columnVisible(label))
                          .map((label) => (
                            <th scope="col" key={label}>
                              {label}
                            </th>
                          ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePlays.map(({ film, index }) => (
                        <tr
                          key={film.id}
                          ref={currentFilm.id === film.id ? activeReelRef : undefined}
                          className={`${currentFilm.id === film.id ? "activePlayRow" : ""} ${film.status !== "deleting" ? "selectablePlayRow" : ""}`}
                          onClick={(event) => {
                            if (
                              film.status !== "deleting" &&
                              !(event.target as HTMLElement).closest(
                                "button, a, input, select, textarea",
                              )
                            )
                              selectPlay(film.id);
                          }}
                        >
                          <th scope="row">
                            <div className="playListHeading">
                              {coach ? (
                                <button
                                  className="secondary reviewStar"
                                  aria-pressed={markedForReview(film)}
                                  aria-label={`${markedForReview(film) ? "Remove from review" : "Mark for review"}: ${film.title}`}
                                  title="Mark for team review"
                                  disabled={busy || film.status === "deleting"}
                                  onClick={() => toggleReview(film)}
                                >
                                  {markedForReview(film) ? "★" : "☆"}
                                </button>
                              ) : (
                                markedForReview(film) && (
                                  <span className="reviewFlag" title="Marked for team review">
                                    ★
                                  </span>
                                )
                              )}
                              <button
                                className="playListSelect"
                                aria-current={currentFilm.id === film.id ? "true" : undefined}
                                aria-label={`Play ${index + 1}: ${film.title}`}
                                disabled={film.status === "deleting"}
                                onClick={() => selectPlay(film.id)}
                              >
                                <span className="playListNumber">
                                  {currentFilm.id === film.id ? "▶ " : ""}
                                  {index + 1}
                                </span>
                                <strong>{film.title}</strong>
                                {drafts[film.id] && (
                                  <span
                                    className="draftDot"
                                    aria-label="Unsaved changes"
                                    title="Unsaved changes"
                                  >
                                    ●
                                  </span>
                                )}
                              </button>
                            </div>
                            {film.status !== "ready" && film.status !== "original" && (
                              <span className={`statusLabel status-${film.status}`}>
                                {film.status}
                              </span>
                            )}
                            <ConversionProgress film={film} />
                          </th>
                          {columnVisible("Down & Distance") && (
                            <td>
                              {film.down === 0 ? "PAT" : (film.down ?? "—")} &amp;{" "}
                              {film.distance ?? "—"}
                            </td>
                          )}
                          {columnVisible("Formation") && <td>{film.formation || "—"}</td>}
                          {columnVisible("O# Call") && <td>{film.offense_call || "—"}</td>}
                          {columnVisible("D# Call") && <td>{film.defense_call || "—"}</td>}
                          {columnVisible("Result") && <td>{film.result || "—"}</td>}
                          {columnVisible("Tags") && (
                            <td>
                              <div className="playListTags">
                                {film.tags.length
                                  ? film.tags.map((tag) => <span key={tag}>{tag}</span>)
                                  : "—"}
                              </div>
                            </td>
                          )}
                          {columnVisible("Comment") && (
                            <td className="playListComment">{film.comment || "—"}</td>
                          )}
                          {coach && (
                            <td>
                              <div className="playListActions">
                                <button
                                  className="secondary deletePlayButton"
                                  aria-label={`Permanently delete ${film.title}`}
                                  title={
                                    film.status === "processing"
                                      ? "Wait for processing to finish"
                                      : "Permanently delete play and video files"
                                  }
                                  disabled={
                                    busy ||
                                    film.status === "processing" ||
                                    film.status === "deleting"
                                  }
                                  onClick={() => deletePlay(film)}
                                >
                                  {film.status === "deleting" ? "Deleting…" : "Delete"}
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                      {visiblePlays.length === 0 && (
                        <tr>
                          <td
                            colSpan={
                              1 + optionalColumns.filter(columnVisible).length + (coach ? 1 : 0)
                            }
                          >
                            No clips match your search.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      )}
    </main>
  );
}
