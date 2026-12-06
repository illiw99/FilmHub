"use client";
import AccountAccess from "./account-access";
import SearchableChoice from "./searchable-choice";
import { filterValue, matchesPlay, type FilterField, filterGroups } from "./play-filters";
import AdminConsole from "./admin-console";
import { apiFetch, apiJson } from "./api-client";
import { normalizeApiUrl } from "./api-url";
import { useEffect, useRef, useState } from "react";
import SessionForm, { sessionDate, sessionTypes } from "./session-form";
import SessionDialog from "./session-dialog";
import AllPlays, { emptyLibraryPlayFilters } from "./all-plays";
import VideoManager from "./video-manager";
import { useLocale } from "./locale";
import ScoutSheet, { useScoutDraftStore } from "./scout-sheet";
import GameStats, { statLabel, matchesStat, type StatSelection } from "./game-stats";
import ClipActions from "./clip-actions";
import OrganizePlays from "./organize-plays";
import { useDrawingAutosave } from "./use-drawing-autosave";
import type { DrawingDraft, DrawingDrafts } from "./video-drawings";
import FilmReview, { ControlIcon } from "./film-review";
import ConversionProgress from "./conversion-progress";
import ThemeToggle from "./theme-toggle";
import PlaybookManager from "./playbook-manager";
import PlayMetadata, { type PlayDraft } from "./play-metadata";
import UploadPlays from "./upload-plays";
import { readFilmLocation, writeFilmLocation, type FilmLocation } from "./film-navigation";
import type { Film, Game, Identity } from "./types";

export default function Home() {
  const { locale, setLocale, t } = useLocale();
  const [api, setApi] = useState("");
  const revision = useRef(0);
  const entryChannel = useRef<BroadcastChannel | null>(null);
  const receivingEntrySync = useRef(false);
  const [focusedEntry, setFocusedEntry] = useState(false);
  const [entryPairId, setEntryPairId] = useState("");
  const latestDrafts = useRef<Record<string, PlayDraft>>({});
  const latestGameId = useRef("");
  const latestSelectedId = useRef<string | null>(null);
  const playSaveTokens = useRef(new Map<string, symbol>());
  const [resettingFilmId, setResettingFilmId] = useState<string | null>(null);
  const [remoteSavingFilmId, setRemoteSavingFilmId] = useState<string | null>(null);
  const [remoteSaveFailedFilmId, setRemoteSaveFailedFilmId] = useState<string | null>(null);
  const locallyEditedFilms = useRef(new Set<string>());
  const reelRef = useRef<HTMLDivElement>(null);
  const activeReelRef = useRef<HTMLTableRowElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const sessionOpener = useRef<HTMLElement | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [authAction, setAuthAction] = useState<"login" | "invite" | "reset">("login");
  const [authToken, setAuthToken] = useState("");
  const [adminOpen, setAdminOpen] = useState(false);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const scoutDraftStore = useScoutDraftStore(
    identity?.role === "coach"
      ? JSON.stringify([identity.mode, identity.email || identity.username, identity.team_id])
      : "",
  );
  const [games, setGames] = useState<Game[]>([]);
  const [films, setFilms] = useState<Film[]>([]);
  const [gameId, setGameId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  latestGameId.current = gameId;
  latestSelectedId.current = selectedId;
  const [playbookBusy, setPlaybookBusy] = useState(false);
  const [managerPending, setManagerPending] = useState(0);
  const [libraryTab, setLibraryTab] = useState<"games" | "plays" | "playbook" | "videos">("games");
  const [libraryPlayFilters, setLibraryPlayFilters] = useState(emptyLibraryPlayFilters);
  const [librarySelectedId, setLibrarySelectedId] = useState<string | null>(null);
  const [screen, setScreen] = useState<"library" | "watch">("library");
  const [navigationReady, setNavigationReady] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editingGame, setEditingGame] = useState(false);
  const [libraryFiltersOpen, setLibraryFiltersOpen] = useState(false);
  const [gameView, setGameView] = useState<"clips" | "breakdown" | "stats">("clips");
  const [statFilter, setStatFilter] = useState<StatSelection | null>(null);
  const [actionFilmId, setActionFilmId] = useState<string | null>(null);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [seasonFilter, setSeasonFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [librarySort, setLibrarySort] = useState("recent");
  const [clipQuery, setClipQuery] = useState("");
  const [clipFields, setClipFields] = useState<Partial<Record<FilterField, string>>>({});
  const [exactClipFields, setExactClipFields] = useState<FilterField[]>([]);
  const [filterGroup, setFilterGroup] = useState<keyof typeof filterGroups>("General");
  const [clipTag, setClipTag] = useState("");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [drawingSessions, setDrawingSessions] = useState<Record<string, string>>({});
  const [drawingDrafts, setDrawingDrafts] = useState<DrawingDrafts>({});
  const [drafts, setDrafts] = useState<Record<string, PlayDraft>>({});
  latestDrafts.current = drafts;
  const drawingAutosave = useDrawingAutosave(
    api,
    identity?.role === "coach" ? identity.username + ":" + (identity.team_id ?? "") : "",
    drawingDrafts,
    setDrawingDrafts,
    films,
    drawingSessions,
  );
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([
    "O# Call",
    "D# Call",
    "Tags",
    "Comment",
  ]);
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
    if (!Object.keys(drafts).length && !Object.keys(drawingDrafts).length && !managerPending)
      return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [drafts, drawingDrafts, managerPending]);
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
  const gameKind = game ? sessionTypes.find((item) => item.value === game.session_type)?.label : "";
  const sessionSummary = game
    ? [
        game.season,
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
        a.position - b.position ||
        a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id),
    );
  const visiblePlays = plays
    .map((film, index) => ({ film, index }))
    .filter(({ film }) => matchesPlay(film, clipQuery, clipFields, exactClipFields))
    .filter(
      ({ film }) =>
        film.status !== "deleting" &&
        (!statFilter || matchesStat(film, statFilter)) &&
        (!clipTag || film.tags.includes(clipTag)) &&
        (!reviewOnly || markedForReview(film)),
    );
  const selectedIndex = visiblePlays.findIndex(({ film }) => film.id === selectedId);
  const currentIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const currentFilm = visiblePlays[currentIndex]?.film;
  const canPrevious = currentIndex > 0;
  const canNext = currentIndex + 1 < visiblePlays.length;
  const activeClipFilters = [...Object.values(clipFields), clipTag, reviewOnly, statFilter].filter(
    Boolean,
  ).length;
  const actionFilm = plays.find((film) => film.id === actionFilmId && film.status !== "deleting");
  const missingSession = !!gameId && !game;
  const hasPending = films.some(
    (film) =>
      film.status === "queued" || film.status === "processing" || film.status === "deleting",
  );

  function applyLocation(location: FilmLocation) {
    setCreating(false);
    setEditingGame(false);
    setGameView("clips");
    setActionFilmId(null);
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
    setStatFilter(null);
    setClipQuery("");
    setClipFields({});
    setExactClipFields([]);
    setFilterGroup("General");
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
    setFocusedEntry(new URL(window.location.href).searchParams.get("entry") === "play");
    setEntryPairId(new URL(window.location.href).searchParams.get("entryPair") || "");
  }, []);

  useEffect(() => {
    if (!entryPairId || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`filmhub-play-entry:${entryPairId}`);
    entryChannel.current = channel;
    channel.onmessage = ({ data }) => {
      if (!data || typeof data !== "object") return;
      if (data.type === "ready") {
        channel.postMessage({
          type: "selection",
          gameId: latestGameId.current,
          filmId: latestSelectedId.current,
        });
        if (latestSelectedId.current)
          channel.postMessage({
            type: "draft",
            filmId: latestSelectedId.current,
            draft: latestDrafts.current[latestSelectedId.current],
          });
        return;
      }
      receivingEntrySync.current = true;
      if (data.type === "saving" && typeof data.filmId === "string") {
        setRemoteSavingFilmId(data.active ? data.filmId : null);
        setRemoteSaveFailedFilmId(data.failed ? data.filmId : null);
      } else if (data.type === "resetting" && typeof data.filmId === "string") {
        setResettingFilmId(data.active ? data.filmId : null);
      } else if (data.type === "selection" && typeof data.gameId === "string") {
        const location: FilmLocation = {
          screen: "watch",
          gameId: data.gameId,
          selectedId: data.filmId || null,
        };
        writeFilmLocation(location, "replace");
        applyLocation(location);
        setGameView("clips");
      } else if (data.type === "draft" && typeof data.filmId === "string") {
        locallyEditedFilms.current.delete(data.filmId);
        setRemoteSaveFailedFilmId(null);
        setDrafts((items) => {
          const next = { ...items };
          if (data.draft) next[data.filmId] = data.draft;
          else delete next[data.filmId];
          return next;
        });
      } else if (data.type === "film" && data.film?.id) {
        setFilms((items) => items.map((item) => (item.id === data.film.id ? data.film : item)));
      }
      queueMicrotask(() => {
        receivingEntrySync.current = false;
      });
    };
    return () => {
      channel.close();
      entryChannel.current = null;
    };
  }, [entryPairId]);

  useEffect(() => {
    if (entryPairId) entryChannel.current?.postMessage({ type: "ready" });
  }, [entryPairId, identity, films.length]);

  useEffect(() => {
    if (!entryPairId || focusedEntry || !navigationReady) return;
    entryChannel.current?.postMessage({ type: "selection", gameId, filmId: selectedId });
  }, [entryPairId, focusedEntry, navigationReady, gameId, selectedId]);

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
    if (
      !currentFilm &&
      (activeClipFilters || clipQuery) &&
      plays.some((film) => film.id === selectedId)
    )
      return;
    const nextId = currentFilm?.id || null;
    if (
      selectedId &&
      selectedId !== nextId &&
      !activeClipFilters &&
      !clipQuery &&
      !plays.some((item) => item.id === selectedId)
    ) {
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
    if (!receivingEntrySync.current)
      entryChannel.current?.postMessage({ type: "selection", gameId, filmId: id });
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
    const next = visiblePlays[currentIndex + 1]?.film;
    if (next) selectPlay(next.id);
    else {
      setPlayIntent(false);
      setMessage("End of clips.");
    }
  }
  function previousPlay() {
    const previous = visiblePlays[currentIndex - 1]?.film;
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
      const apiUrl = normalizeApiUrl(configuration.apiUrl, location.hostname, location.origin);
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
        locale === "de"
          ? `„${film.title}“ dauerhaft löschen? Originalvideo, bearbeitete Kopie, Segmente und Kommentare werden entfernt. Dies kann nicht rückgängig gemacht werden.`
          : `Permanently delete “${film.title}”? Its original video, processed copy, saved segments and comments will be removed. This cannot be undone.`,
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
        const nextId =
          visiblePlays[currentIndex + 1]?.film.id ||
          visiblePlays[currentIndex - 1]?.film.id ||
          null;
        writeFilmLocation(
          { screen: "watch", gameId, selectedId: nextId },
          "replace",
          !!window.history.state?.filmhubFromLibrary,
        );
        setSelectedId(nextId);
        setPlayIntent(false);
      }
      setMessage(
        t(
          "Permanent deletion queued. The play will disappear when its video files and discussion have been removed.",
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not delete this play."));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (
      (Object.keys(drafts).length || Object.keys(drawingDrafts).length || managerPending) &&
      !window.confirm(
        locale === "de"
          ? "Ungespeicherte Eingaben und ausstehende Uploads verwerfen und abmelden?"
          : "Discard unsaved edits and pending uploads and sign out?",
      )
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
      season: "",
      count: films.filter((film) => !film.game_id).length,
      session_type: "other",
      event: "",
      participants: "",
      played_on: null,
      notes: "",
      tags: [] as string[],
    },
  ]
    .filter((item) => item.id || item.count)
    .filter((item) =>
      `${item.title} ${item.opponent} ${item.season || ""} ${item.event} ${item.participants} ${item.tags.join(" ")} ${item.notes}`
        .toLowerCase()
        .includes(libraryQuery.toLowerCase()),
    )
    .filter((item) => !seasonFilter || item.season === seasonFilter)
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
  const clipTags = [...new Set(plays.flatMap((film) => film.tags))].sort((a, b) =>
    a.localeCompare(b),
  );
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
      className={`filmApp ${screen === "watch" ? "watchScreen" : "libraryScreen"}${focusedEntry ? " focusedPlayEntry" : ""}`}
      onPointerUpCapture={(event) =>
        (event.target as Element).closest<HTMLButtonElement>("button")?.blur()
      }
    >
      {focusedEntry && (
        <p className="entryCurrentClip" role="status">
          Current clip: <strong>{currentFilm?.title || "No clip selected"}</strong>
          {game?.title ? ` · ${game.title}` : ""}
        </p>
      )}
      <div className="appTopbar">
        <div className="teamBrand">
          <span className="brandMark" aria-hidden="true">
            ▶
          </span>
          <strong>Film Hub</strong>
          {identity && <span>{identity.team_name || "Team library"}</span>}
        </div>
        <div className="accountActions">
          <label className="localeSwitch">
            Language / Sprache
            <select
              aria-label="Language / Sprache"
              value={locale}
              onChange={(event) => setLocale(event.target.value as "en" | "de")}
            >
              <option value="en">EN</option>
              <option value="de">DE</option>
            </select>
          </label>
          <ThemeToggle />
          {identity && (
            <details className="teamMenu">
              <summary aria-label="Team menu" title="Team menu">
                ⋯
              </summary>
              <div>
                <span>
                  {identity.username} · {identity.role}
                </span>
                {identity.is_maintainer && (
                  <button
                    className="secondary"
                    onClick={(e) => {
                      e.currentTarget.closest("details")?.removeAttribute("open");
                      setAdminOpen(!adminOpen);
                    }}
                  >
                    {adminOpen ? "Back to film" : "Admin console"}
                  </button>
                )}
                {identity.mode === "accounts" && (
                  <button className="secondary" disabled={busy} onClick={signOut}>
                    Log out
                  </button>
                )}
              </div>
            </details>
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
          <nav aria-label={t("Library sections")} className="libraryTabs">
            <button
              type="button"
              disabled={playbookBusy || busy}
              aria-current={libraryTab === "games" ? "page" : undefined}
              onClick={() => setLibraryTab("games")}
            >
              {t("Sessions")}
            </button>
            <button
              type="button"
              disabled={playbookBusy || busy}
              aria-current={libraryTab === "plays" ? "page" : undefined}
              onClick={() => setLibraryTab("plays")}
            >
              {t("All plays")}
            </button>
            <button
              type="button"
              disabled={playbookBusy || busy}
              aria-current={libraryTab === "playbook" ? "page" : undefined}
              onClick={() => setLibraryTab("playbook")}
            >
              {t("Playbook")}
            </button>
            {coach && (
              <button
                type="button"
                disabled={playbookBusy || busy}
                aria-current={libraryTab === "videos" ? "page" : undefined}
                aria-label={t("Manage videos")}
                title={t("Manage videos")}
                onClick={() => setLibraryTab("videos")}
              >
                ▤
              </button>
            )}
          </nav>
          {libraryTab === "videos" ? null : libraryTab === "plays" ? (
            <AllPlays
              api={api}
              films={films}
              games={games}
              filters={libraryPlayFilters}
              setFilters={setLibraryPlayFilters}
              selectedId={librarySelectedId}
              setSelectedId={setLibrarySelectedId}
              loading={loading}
              error={error}
              onOpen={(film) => {
                const location: FilmLocation = {
                  screen: "watch",
                  gameId: film.game_id || "",
                  selectedId: film.id,
                };
                writeFilmLocation(location, "push", true);
                applyLocation(location);
                window.scrollTo({ top: 0 });
              }}
            />
          ) : libraryTab === "playbook" ? (
            <PlaybookManager api={api} canEdit={coach} onBusyChange={setPlaybookBusy} />
          ) : (
            <>
              <header className="libraryHeading">
                <h1>{t("Sessions")}</h1>
                {coach && (
                  <button
                    className="primary"
                    aria-expanded={creating}
                    onClick={(event) => {
                      sessionOpener.current = event.currentTarget;
                      setCreating(true);
                    }}
                  >
                    <span aria-hidden="true">+</span> {t("New session")}
                  </button>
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
                  {creating && (
                    <SessionDialog
                      title={t("New session")}
                      busy={busy}
                      returnFocus={sessionOpener.current}
                      onClose={() => setCreating(false)}
                    >
                      <SessionForm
                        api={api}
                        onCancel={() => setCreating(false)}
                        suggestions={tagSuggestions}
                        disabled={busy || loading}
                        onBusyChange={setBusy}
                        onSaved={(session) => {
                          saveSession(session);
                          selectGame(session.id);
                          setShowUpload(true);
                          setMessage("");
                        }}
                      />
                    </SessionDialog>
                  )}
                  {films.some((film) => !film.game_id) && (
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
                  )}
                </>
              )}
              <div className="libraryFilters">
                <label className="srOnly" htmlFor="library-search">
                  Search library
                </label>
                <input
                  id="library-search"
                  type="search"
                  placeholder="Search sessions"
                  value={libraryQuery}
                  onChange={(event) => setLibraryQuery(event.target.value)}
                />
                <button
                  className="secondary"
                  aria-expanded={libraryFiltersOpen}
                  onClick={() => setLibraryFiltersOpen(!libraryFiltersOpen)}
                >
                  Filters{typeFilter || seasonFilter || tagFilters.length ? " •" : ""}
                </button>
              </div>
              {libraryFiltersOpen && (
                <div className="sessionFilters">
                  {" "}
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
                  <label>
                    Season
                    <select value={seasonFilter} onChange={(e) => setSeasonFilter(e.target.value)}>
                      <option value="">All seasons</option>
                      {[...new Set(games.map((game) => game.season).filter(Boolean))]
                        .sort()
                        .map((season) => (
                          <option key={season}>{season}</option>
                        ))}
                    </select>
                  </label>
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
                  {(typeFilter || seasonFilter || tagFilters.length > 0) && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setSeasonFilter("");
                        setTypeFilter("");
                        setTagFilters([]);
                      }}
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              )}
              {loading ? (
                <p role="status">Loading library…</p>
              ) : (
                <nav className="gameList" aria-label="Sessions">
                  {entries.map((item) => {
                    const clips = films.filter((film) => (film.game_id || "") === item.id);
                    const failed = clips.filter((film) => film.status === "failed").length;
                    const pending = clips.filter((film) =>
                      ["queued", "processing"].includes(film.status),
                    ).length;
                    const kindLabel = sessionTypes.find(
                      (t) => t.value === item.session_type,
                    )?.label;
                    return (
                      <button
                        key={item.id || "ungrouped"}
                        className="gameRow"
                        disabled={busy}
                        onClick={() => selectGame(item.id)}
                      >
                        <span className="gameGlyph" aria-hidden="true">
                          ▷
                        </span>
                        <span className="gameRowTitle">
                          <strong>{item.title}</strong>
                          <small>
                            {item.played_on
                              ? sessionDate(item.played_on)
                              : item.id
                                ? "Date not set"
                                : "Assign to a session"}
                            {item.opponent && item.opponent !== item.title
                              ? ` · ${item.opponent}`
                              : ""}
                          </small>
                        </span>
                        <span className="gameRowKindSlot">
                          {item.id && kindLabel && <span className="gameRowKind">{kindLabel}</span>}
                        </span>
                        <span className="gameRowCount">
                          {item.count} {item.count === 1 ? "clip" : "clips"}
                          {failed > 0 && <small>{failed} failed</small>}
                          {pending > 0 && <small>{pending} processing</small>}
                        </span>
                        <span aria-hidden="true">›</span>
                      </button>
                    );
                  })}
                  {entries.length === 0 && (
                    <p className="empty">
                      {games.length || films.length
                        ? "No sessions match your search or filters."
                        : "No sessions yet."}
                    </p>
                  )}
                </nav>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <header className="watchHeader">
            <div className="watchHeaderTitle">
              <div className="watchTitleLine">
                {gameKind && <span className="watchKindBadge">{gameKind}</span>}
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
                  aria-label="Add clips"
                  title="Add clips"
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
                  </svg>{" "}
                  Add clips
                </button>
              )}
              <button className="secondary" disabled={busy} onClick={showLibrary}>
                ← Library
              </button>
            </div>
          </header>
          {!missingSession && (
            <div className="gameViews">
              <button aria-pressed={gameView === "clips"} onClick={() => setGameView("clips")}>
                Clips
              </button>
              {coach && game && (
                <button
                  aria-pressed={gameView === "breakdown"}
                  onClick={() => {
                    setGameView("breakdown");
                    setPlayIntent(false);
                  }}
                >
                  Breakdown
                </button>
              )}
              {game && (
                <button
                  aria-pressed={gameView === "stats"}
                  onClick={() => {
                    setGameView("stats");
                    setPlayIntent(false);
                  }}
                >
                  Stats
                </button>
              )}
              {coach && game && (
                <button
                  className="gameOptions"
                  aria-expanded={editingGame}
                  onClick={(event) => {
                    sessionOpener.current = event.currentTarget;
                    setEditingGame(true);
                  }}
                  aria-label="Edit session details"
                >
                  ⋯
                </button>
              )}
            </div>
          )}
          {coach && editingGame && game && (
            <SessionDialog
              title={t("Edit session")}
              busy={busy}
              returnFocus={sessionOpener.current}
              onClose={() => setEditingGame(false)}
            >
              <SessionForm
                key={game.id}
                api={api}
                onCancel={() => setEditingGame(false)}
                session={game}
                suggestions={tagSuggestions}
                disabled={busy}
                onBusyChange={setBusy}
                onSaved={(updated) => {
                  saveSession(updated);
                  setEditingGame(false);
                }}
              />
            </SessionDialog>
          )}
          {coach && (
            <section
              id="add-plays-panel"
              className="libraryDetails watchUpload"
              hidden={!showUpload}
              aria-labelledby="add-plays-heading"
            >
              <div className="dialogHeading">
                <h2 id="add-plays-heading">Add clips to {game?.title || "ungrouped uploads"}</h2>
                <button
                  className="secondary"
                  aria-label="Close upload panel"
                  onClick={() => setShowUpload(false)}
                >
                  ×
                </button>
              </div>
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
          {coach && actionFilm && (
            <ClipActions
              key={actionFilm.id}
              api={api}
              film={actionFilm}
              games={games}
              plays={plays}
              onSave={assignedPlays}
              onClose={() => setActionFilmId(null)}
              onDelete={() => void deletePlay(actionFilm)}
            />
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
          ) : gameView === "breakdown" && game && coach ? (
            <ScoutSheet
              key={game.id}
              api={api}
              films={plays.filter((film) => film.status !== "deleting")}
              gameId={game.id}
              draftStore={scoutDraftStore}
              onUpdated={assignedPlays}
              onSelect={(id) => {
                clearClipFilters();
                setGameView("clips");
                selectPlay(id);
              }}
            />
          ) : gameView === "stats" && game ? (
            <GameStats
              key={game.id}
              films={films}
              game={game}
              games={games}
              onSelect={(target, selection) => {
                if (target !== gameId) selectGame(target);
                clearClipFilters();
                setStatFilter(selection);
                setGameView("clips");
                setPlayIntent(false);
                const first = films
                  .filter((film) => film.game_id === target && matchesStat(film, selection))
                  .sort(
                    (a, b) =>
                      a.position - b.position ||
                      a.created_at.localeCompare(b.created_at) ||
                      a.id.localeCompare(b.id),
                  )[0];
                if (first) {
                  writeFilmLocation(
                    { screen: "watch", gameId: target, selectedId: first.id },
                    "replace",
                    !!window.history.state?.filmhubFromLibrary,
                  );
                  setSelectedId(first.id);
                }
              }}
            />
          ) : !plays.length ? (
            <p className="empty">
              {coach
                ? "No clips yet. Add clips to start watching."
                : "No clips in this session yet."}
            </p>
          ) : (
            <>
              {currentFilm && (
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
                        totalPlays={visiblePlays.length}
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
                      focusedEntry={focusedEntry}
                      canEdit={coach}
                      disabled={busy || resettingFilmId === currentFilm.id}
                      resetBlocked={remoteSavingFilmId === currentFilm.id}
                      remoteSaveFailed={remoteSaveFailedFilmId === currentFilm.id}
                      onSavingChange={(active, failed) => {
                        entryChannel.current?.postMessage({
                          type: "saving",
                          filmId: currentFilm.id,
                          active,
                          failed,
                        });
                      }}
                      onResetPendingChange={(active) => {
                        entryChannel.current?.postMessage({
                          type: "resetting",
                          filmId: currentFilm.id,
                          active,
                        });
                      }}
                      draft={drafts[currentFilm.id]}
                      autosaveEnabled={
                        !entryPairId || locallyEditedFilms.current.has(currentFilm.id)
                      }
                      beginSave={() => {
                        const id = currentFilm.id;
                        const token = Symbol();
                        playSaveTokens.current.set(id, token);
                        return () => playSaveTokens.current.get(id) === token;
                      }}
                      currentDraft={() => latestDrafts.current[currentFilm.id]}
                      onDraftChange={(draft) => {
                        locallyEditedFilms.current.add(currentFilm.id);
                        updateDraft(currentFilm.id, draft);
                        if (!receivingEntrySync.current)
                          entryChannel.current?.postMessage({
                            type: "draft",
                            filmId: currentFilm.id,
                            draft,
                          });
                      }}
                      onOpenEntry={() => {
                        if (!coach) return;
                        const pair = entryPairId || crypto.randomUUID();
                        const url = new URL(window.location.href);
                        url.searchParams.set("play", currentFilm.id);
                        url.searchParams.set("entry", "play");
                        url.searchParams.set("entryPair", pair);
                        const popup = window.open(
                          url.toString(),
                          "filmhub-play-entry",
                          "popup,width=520,height=820",
                        );
                        if (!popup)
                          setMessage(
                            "The entry window was blocked. Allow popups for Film Hub and try again.",
                          );
                        else {
                          setEntryPairId(pair);
                          window.history.replaceState(
                            window.history.state,
                            "",
                            (() => {
                              const parentUrl = new URL(window.location.href);
                              parentUrl.searchParams.delete("entry");
                              parentUrl.searchParams.set("entryPair", pair);
                              return `${parentUrl.pathname}${parentUrl.search}`;
                            })(),
                          );
                          const monitor = window.setInterval(() => {
                            if (!popup.closed) return;
                            window.clearInterval(monitor);
                            setEntryPairId("");
                            setRemoteSavingFilmId(null);
                            setRemoteSaveFailedFilmId(null);
                            setResettingFilmId(null);
                            const current = new URL(window.location.href);
                            current.searchParams.delete("entryPair");
                            window.history.replaceState(
                              window.history.state,
                              "",
                              `${current.pathname}${current.search}`,
                            );
                          }, 1000);
                        }
                      }}
                      onBusyChange={setBusy}
                      onSaved={(film, advance) => {
                        revision.current += 1;
                        setFilms((items) =>
                          items.map((item) => (item.id === film.id ? film : item)),
                        );
                        entryChannel.current?.postMessage({ type: "film", film });
                        if (
                          advance &&
                          canNext &&
                          readFilmLocation(new URL(window.location.href)).selectedId === film.id
                        )
                          selectPlay(visiblePlays[currentIndex + 1].film.id, false);
                      }}
                    />
                  )}
                </div>
              )}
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
                <section className="clipFilterRegister" aria-label="Clip filters">
                  <div className="playLogHeader">
                    <div className="playLogTabs" role="tablist" aria-label="Clip filter sections">
                      {(Object.keys(filterGroups) as (keyof typeof filterGroups)[]).map((group) => {
                        const count = filterGroups[group].filter(
                          ([field]) => clipFields[field],
                        ).length;
                        return (
                          <button
                            type="button"
                            key={group}
                            role="tab"
                            aria-selected={filterGroup === group}
                            onClick={() => setFilterGroup(group)}
                          >
                            {group}
                            <span className="filterCount" aria-hidden={!count}>
                              {count ? ` (${count})` : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="playMetadataFields">
                    {filterGroups[filterGroup].map(([field, label]) => {
                      const value = clipFields[field] ?? "";
                      const change = (next: string) => {
                        setExactClipFields((current) => current.filter((item) => item !== field));
                        setClipFields((current) => ({ ...current, [field]: next }));
                      };
                      const options = [
                        ...new Set(
                          plays
                            .filter((film) => film.status !== "deleting")
                            .map((film) => filterValue(film, field))
                            .filter(Boolean),
                        ),
                      ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
                      if (
                        ![
                          "down",
                          "unit",
                          "line_to_gain",
                          "side",
                          "comment",
                          "defense_note",
                        ].includes(field)
                      )
                        return (
                          <SearchableChoice
                            key={field}
                            label={label}
                            value={value}
                            options={options}
                            onChange={change}
                            onSelect={(next) => {
                              setClipFields((current) => ({ ...current, [field]: next }));
                              setExactClipFields((current) => [
                                ...current.filter((item) => item !== field),
                                field,
                              ]);
                            }}
                          />
                        );
                      return (
                        <label key={field}>
                          {label}
                          {field === "comment" || field === "defense_note" ? (
                            <input
                              type="search"
                              aria-label={label}
                              value={value}
                              onChange={(event) => change(event.target.value)}
                            />
                          ) : (
                            <select
                              aria-label={label}
                              value={value}
                              onChange={(event) => change(event.target.value)}
                            >
                              <option value="">All</option>
                              {options.map((option) => (
                                <option key={option} value={option}>
                                  {field === "down" && option === "0"
                                    ? "PAT"
                                    : field === "unit" && option === "O"
                                      ? "Offense"
                                      : field === "unit" && option === "D"
                                        ? "Defense"
                                        : field === "line_to_gain" && option === "FD"
                                          ? "First down"
                                          : field === "line_to_gain" && option === "GL"
                                            ? "Goal"
                                            : option}
                                </option>
                              ))}
                            </select>
                          )}
                        </label>
                      );
                    })}
                    <label>
                      Tag
                      <select
                        aria-label="Tag"
                        value={clipTag}
                        onChange={(event) => setClipTag(event.target.value)}
                      >
                        <option value="">All tags</option>
                        {clipTags.map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                      </select>
                    </label>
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
                  {(clipQuery || activeClipFilters > 0) && (
                    <p className="muted">
                      {statFilter ? statLabel(statFilter) + " · " : ""}Showing {visiblePlays.length}{" "}
                      of {plays.length} clips.
                      <button className="secondary" onClick={clearClipFilters}>
                        Clear filters
                      </button>
                    </p>
                  )}
                </section>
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
                          ref={currentFilm?.id === film.id ? activeReelRef : undefined}
                          className={`${currentFilm?.id === film.id ? "activePlayRow" : ""} ${film.status !== "deleting" ? "selectablePlayRow" : ""}`}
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
                                aria-current={currentFilm?.id === film.id ? "true" : undefined}
                                aria-label={`Play ${index + 1}: ${film.title}`}
                                aria-describedby={drafts[film.id] ? `draft-${film.id}` : undefined}
                                disabled={film.status === "deleting"}
                                onClick={() => selectPlay(film.id)}
                              >
                                <span className="playListNumber">
                                  {currentFilm?.id === film.id ? "▶ " : ""}
                                  {index + 1}
                                </span>
                                <strong>{film.title}</strong>
                                <span className="draftMarker">
                                  {drafts[film.id] && (
                                    <span
                                      id={`draft-${film.id}`}
                                      className="draftDot"
                                      aria-label="Unsaved changes"
                                      title="Unsaved changes"
                                    >
                                      ●
                                    </span>
                                  )}
                                </span>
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
                              <button
                                className="secondary clipOptions"
                                disabled={busy || film.status === "deleting"}
                                aria-label={`Manage ${film.title}`}
                                onClick={() => setActionFilmId(film.id)}
                              >
                                ⋯
                              </button>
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
      {coach && (
        <div
          hidden={
            screen !== "library" ||
            libraryTab !== "videos" ||
            adminOpen ||
            (identity?.mode === "accounts" && !identity.team_id)
          }
        >
          <VideoManager
            api={api}
            films={films}
            games={games}
            busy={busy}
            loading={loading}
            error={error}
            message={message}
            onBusyChange={setBusy}
            onPendingChange={setManagerPending}
            onChanged={assignedPlays}
            onDelete={(film) => void deletePlay(film)}
            onUploaded={(film) => {
              revision.current += 1;
              setFilms((items) => [film, ...items.filter((item) => item.id !== film.id)]);
            }}
          />
        </div>
      )}
    </main>
  );
}
