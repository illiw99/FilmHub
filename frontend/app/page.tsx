"use client";
import { LearningRoom, LearningButtons } from "../features/studio/learning-room";
import { RosterProvider, RosterButton } from "../features/studio/roster";
import { AddToPlaylist, TeachingRoom, TeachingButton } from "../features/studio/teaching";
import { DeskContext, usePrivateDesk } from "../features/studio/private-desk";
import { fieldKey } from "../lib/play-fields";
import { allowedLocation, resolveWorkspace, WorkspaceContext } from "../features/studio/workspaces";

import { accessKey, useAccessChanges } from "../features/studio/access";
import { UploadDesk, type UploadTarget } from "../features/studio/staff";
import { EmptyState, LibraryLoading, LoadingState } from "../components/content-state";
import { useConfirm, useConfirmationScope } from "../components/confirmation";
import ActionIcon from "../components/action-icon";
import { SessionSort, useSessionSort } from "../features/library/session-sort";
import SessionSelect from "../components/session-select";
import { IconButton } from "../components/ui";
import SessionNavigation, {
  useCompactReview,
  type SessionView,
} from "../features/library/session-navigation";
import {
  FieldContext,
  useFieldCatalog,
  matchesCustom,
  type CustomValues,
  customKey,
  fieldId,
  choiceLabel,
} from "../features/studio/fields";
import SessionClipFilters from "../features/library/session-clip-filters";
import { usePlaylistPosition } from "../features/library/use-playlist-position";
import ColumnPicker from "../features/library/column-picker";
import ProfilePage from "../features/accounts/profile-page";
import { Avatar, memberLabel } from "../features/accounts/profile-avatar";
import SegmentedChoice from "../components/segmented-choice";
import AccountAccess from "../features/accounts/account-access";
import {
  FilterCount,
  markedForReview,
  matchesPlay,
  type FilterField,
  filterGroups,
} from "../features/library/play-filters";
import { SettingsDrafts, type SettingsStore } from "../features/accounts/club-settings";
import OrganizationConsole from "../features/accounts/organization-console";
import AdminConsole from "../features/accounts/admin-console";
import TeamSwitcher, { TeamsPage } from "../features/accounts/team-switcher";
import TeamMembers from "../features/accounts/team-members";
import { apiFetch, apiJson, bindTeam } from "../lib/api-client";
import { validIdentity, validLibrary } from "../lib/library-response";
import { normalizeApiUrl } from "../lib/api-url";
import {
  Fragment,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import SessionForm, {
  matchupName,
  matchesSessionWeek,
  sessionTypes,
} from "../features/library/session-form";
import {
  matchesSessionDate,
  sessionDate,
  useClipNames,
  gameOrder,
  useSessionLabels,
} from "../features/library/session-labels";
import SessionTrash from "../features/library/session-trash";
import SessionDialog from "../features/library/session-dialog";
import {
  compareWeeklySessions,
  indexSessionSeasons,
  normalizeSeasonName,
} from "../features/library/session-order";
import AllPlays from "../features/library/all-plays";
import { emptyLibraryPlayFilters } from "../features/library/library-filters";
import VideoManager from "../features/film/video-manager";
import { useLocale, type TranslationKey } from "../lib/locale";
import LocaleSwitch from "../components/locale-switch";
import ScoutSheet, { useScoutDraftStore } from "../features/library/scout-sheet";
import { offensivePass, passLabels } from "../features/library/play-result";
import GameStats, {
  defaultReport,
  statLabel,
  matchesStat,
  type StatSelection,
} from "../features/library/game-stats";
import ClipActions from "../features/library/clip-actions";
import OrganizePlays from "../features/library/organize-plays";
import { useDrawingAutosave } from "../features/film/use-drawing-autosave";
import type { DrawingDraft, DrawingDrafts } from "../features/film/video-drawings";
import FilmReview, { ControlIcon } from "../features/film/film-review";
import ConversionProgress from "../features/film/conversion-progress";
import { AppearanceMenu, ModeToggle } from "../components/theme-toggle";
import BrandHome from "../components/brand-home";
import PlaybookManager from "../features/playbook/playbook-manager";
import PlayMetadata, { type PlayDraft, withoutAttribution } from "../features/film/play-metadata";
import { CommentDraftNotice, type CommentDraft } from "../features/film/play-comments";
import UploadPlays from "../features/film/upload-plays";
import { readPending, savePending, uploadStorageKey } from "../features/film/upload-recovery";
import {
  accountOrigin,
  accountPath,
  entryPair,
  filmUrl,
  readFilmLocation,
  libraryDepth,
  visitKey,
  type WorkbookGroup,
  type LibraryView,
  type AccountPath,
  writeFilmLocation,
  type FilmLocation,
} from "../features/library/film-navigation";
import type { Film, Game, Identity } from "../lib/types";

const extraColumns: [TranslationKey, (film: Film) => string][] = [
  ["Unit", (film) => film.scout.unit || ""],
  ["Situation", (film) => film.scout.situation || ""],
  ["Distance category", (film) => film.scout.distance_band || ""],
  ["Line to gain", (film) => film.scout.line_to_gain || ""],
  ["Motion", (film) => film.scout.motion || ""],
  ["Side", (film) => film.scout.side || ""],
  ["Play modifier", (film) => film.scout.modifier || ""],
  ["Quarterback", (film) => film.scout.quarterback || ""],
  ["Receiver", (film) => film.scout.receiver || ""],
  ["Receiver position", (film) => film.scout.position || ""],
  ["Defensive alignment", (film) => film.scout.alignment || ""],
  ["Coverage", (film) => film.scout.coverage || ""],
  ["Blitz", (film) => film.scout.blitz || ""],
  ["Assignment", (film) => film.scout.assignment || ""],
  ["Defensive comment", (film) => film.scout.defense_note || ""],
  [
    "Pass outcome",
    (film) => {
      const pass = offensivePass(film);
      return pass ? passLabels[pass] : "";
    },
  ],
  ["Opponent", (film) => film.opponent],
  ["Notes", (film) => film.notes],
];
const baseColumns: TranslationKey[] = [
  "Down & Distance",
  "Formation",
  "O# Call",
  "D# Call",
  "Result",
  "Tags",
  "Comment",
];
function columnText(film: Film, label: string): string {
  switch (label) {
    case "Play":
      return film.title;
    case "Down & Distance":
      return `${film.down === 0 ? "PAT" : (film.down ?? "—")} & ${film.distance ?? "—"}`;
    case "Formation":
      return film.formation;
    case "O# Call":
      return film.offense_call;
    case "D# Call":
      return film.defense_call;
    case "Result":
      return film.result;
    case "Tags":
      return film.tags.join(", ");
    case "Comment":
      return film.comment;
    default:
      return extraColumns.find(([name]) => name === label)?.[1](film) || "";
  }
}

function ProcessingStatusCheck({
  disabled,
  refresh,
}: {
  disabled: boolean;
  refresh: () => Promise<void>;
}) {
  const { t } = useLocale();
  const [state, setState] = useState<"idle" | "checking" | "failed">("idle");
  async function check() {
    setState("checking");
    try {
      await refresh();
      setState("idle");
    } catch {
      setState("failed");
      window.dispatchEvent(new Event("filmhub-access-changed"));
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={disabled || state === "checking"}
        aria-busy={state === "checking"}
        onClick={() => void check()}
      >
        {t("Check status")}
      </button>
      {state === "failed" && <span role="alert">{t("Could not refresh processing status.")}</span>}
    </>
  );
}

export default function Home() {
  const { t } = useLocale();
  const [phase, setPhase] = useState<"idle" | "switching" | "leaving">("idle");
  const leaveTeam = useCallback(() => setPhase("leaving"), []);
  useEffect(() => {
    // Unmount editors and their unload guards before opening a fresh room.
    // No filters, drafts, selections or pending responses cross team boundaries.
    if (phase === "leaving") window.location.replace("/");
  }, [phase]);
  // Until the server accepts the switch, keep drafts mounted but out of view
  // so a failed request can restore the same room and its error message.
  return (
    <>
      {phase !== "idle" && <LibraryLoading label={t("Connecting to Film Hub…")} />}
      {phase !== "leaving" && (
        <FilmRoom
          switching={phase === "switching"}
          onSwitchingChange={(active) => setPhase(active ? "switching" : "idle")}
          leaveTeam={leaveTeam}
        />
      )}
    </>
  );
}

function FilmRoom({
  leaveTeam,
  switching,
  onSwitchingChange,
}: {
  leaveTeam: () => void;
  switching: boolean;
  onSwitchingChange: (active: boolean) => void;
}) {
  const { locale, t } = useLocale();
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
  const [playWrites, setPlayWrites] = useState<ReadonlyMap<string, number>>(() => new Map());
  const locallyEditedFilms = useRef(new Set<string>());
  const reelRef = useRef<HTMLDivElement>(null);
  const activeReelRef = useRef<HTMLTableRowElement>(null);
  const sessionOpener = useRef<HTMLElement | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [authAction, setAuthAction] = useState<"login" | "invite" | "reset">("login");
  const [authToken, setAuthToken] = useState("");
  const [accessRevision, setAccessRevision] = useState(0);
  const [{ page: accountPage, underneath }, setAccount] = useState<{
    page: AccountPath | null;
    underneath?: AccountPath | null;
  }>({ page: null });
  function setAccountPage(page: AccountPath | null) {
    setAccount({ page });
  }
  const profileOpen = accountPage === "/profile";
  const teamsOpen = accountPage === "/teams";
  const teamsFromProfile = teamsOpen && !!window.history.state?.filmhubFromProfile;
  const managementPage = underneath ?? accountPage;
  const adminOpen =
    accountPage === "/profile/admin" || accountPage === "/profile/team" || accountPage === "/clubs";
  const [hasTagDrafts, setHasTagDrafts] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const profileOrigin = useRef<string | null>(null);
  const mountedVisit = useRef<string | null>(null);
  const profileButton = useRef<HTMLButtonElement>(null);
  const focusSortPreference = useRef(false);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [targets, setTargets] = useState<UploadTarget[]>([]);
  const [uploadTarget, setUploadTarget] = useState("");
  useAccessChanges(api, identity, leaveTeam, (workspace) => {
    if (!busy && !pendingUploads) setIdentity((current) => current && { ...current, workspace });
  });
  const [teamChanged, setTeamChanged] = useState(false);
  const [teamPending, setTeamPending] = useState(false);
  // Keep the access snapshot tied to the loaded films and upload targets.
  // Updating team names or preferences must not restart the open menu's fetch.
  const roomAccess = identity?.mode === "accounts" && identity.team_id ? accessKey(identity) : null;
  const leaveIfAccessChanged = useCallback(
    (updated: Identity) => {
      if (!roomAccess || roomAccess === accessKey(updated)) return false;
      leaveTeam();
      return true;
    },
    [leaveTeam, roomAccess],
  );
  const updateTeams = useCallback(
    (updated: Identity) => {
      if (leaveIfAccessChanged(updated)) return;
      setIdentity((current) =>
        current && current.user_id === updated.user_id && current.team_id === updated.team_id
          ? {
              ...current,
              memberships: updated.memberships,
              organizations: updated.organizations,
              default_team_id: updated.default_team_id,
              team_name: updated.team_name,
            }
          : current,
      );
    },
    [leaveIfAccessChanged],
  );
  useEffect(() => {
    if (identity?.mode !== "accounts") return;
    function changed() {
      setTeamChanged(true);
      document.querySelectorAll("video").forEach((video) => video.pause());
    }
    function onStorage(event: StorageEvent) {
      if (event.key === "filmhub-team-changed") leaveTeam();
    }
    window.addEventListener("filmhub-team-changed", changed);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("filmhub-team-changed", changed);
      window.removeEventListener("storage", onStorage);
    };
  }, [identity?.mode]);
  const ownerKey = identity
    ? JSON.stringify([
        identity.mode,
        identity.user_id || identity.email || identity.username,
        identity.team_id,
        ...(identity.staff_access ? [identity.staff_access] : []),
      ])
    : null;
  const uploadOnly = identity?.staff_access?.mode === "upload";
  const personal = usePrivateDesk(api, identity);
  const desk =
    identity?.mode === "accounts" && identity.user_id && identity.team_id && !uploadOnly
      ? personal
      : undefined;
  const coach = identity?.role === "coach" || identity?.role === "manager";
  const workspace = useMemo(() => resolveWorkspace(identity), [identity]);
  const canUpload = coach && workspace.tools.includes("upload");
  const showVideos = coach && workspace.tools.includes("videos");
  const showLibraryClips = workspace.tools.includes("clips");
  const canEditStats = coach || identity?.can_edit_stats === true;
  const organizationAdmin = identity?.organizations?.some((org) => org.is_admin);
  const canManageClubs =
    identity?.mode === "accounts" &&
    !!identity.organizations &&
    (identity.is_maintainer || organizationAdmin || identity.role === "manager");
  const draftOwner = coach || uploadOnly ? (ownerKey ?? "") : "";
  // Keep drafts across in-app history changes, never across accounts or active teams.
  const settingsDrafts = useMemo<SettingsStore>(() => ({ saved: new Map() }), [ownerKey]);
  const latestSettings = useRef(settingsDrafts);
  latestSettings.current = settingsDrafts;
  const commentDrafts = useMemo(() => new Map<string, CommentDraft>(), [ownerKey]);
  const deletingFilms = useMemo(() => new Set<string>(), [ownerKey]);
  const [unavailableCommentDrafts, setUnavailableCommentDrafts] = useState<string[]>([]);
  const scoutDraftStore = useScoutDraftStore(canEditStats ? (ownerKey ?? "") : "");
  const [games, setGames] = useState<Game[]>([]);
  const [films, setFilms] = useState<Film[]>([]);
  useEffect(() => {
    if (!deletingFilms.size && !commentDrafts.size) {
      setUnavailableCommentDrafts((previous) => (previous.length ? [] : previous));
      return;
    }
    const listed = new Map(films.map((film) => [film.id, film.status]));
    for (const id of deletingFilms) if (!listed.has(id)) deletingFilms.delete(id);
    // A valid refresh can remove the composer before the author has copied their text.
    // Use the entire library so filtering or moving a clip never detaches a live draft.
    const unavailable = [...commentDrafts.keys()].filter(
      (id) => !listed.has(id) || listed.get(id) === "deleting",
    );
    setUnavailableCommentDrafts((previous) =>
      previous.length === unavailable.length && previous.every((id, i) => id === unavailable[i])
        ? previous
        : unavailable,
    );
  }, [commentDrafts, deletingFilms, films]);
  const [gameId, setGameId] = useState("");
  const fieldCatalog = useFieldCatalog(
    api,
    identity?.role && !uploadOnly ? ownerKey : null,
    films,
    games,
    gameId,
  );
  const { profile, terms } = fieldCatalog;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  latestGameId.current = gameId;
  latestSelectedId.current = selectedId;
  const [playbookBusy, setPlaybookBusy] = useState(false);
  const [playbookDirty, setPlaybookDirty] = useState(false);
  const [playbookMounted, setPlaybookMounted] = useState(false);
  const [pendingUploads, setPendingUploads] = useState(0);
  const [libraryTab, setLibraryTab] = useState<"games" | "plays" | "playbook" | "videos">("games");
  const [libraryBreakdown, setLibraryBreakdown] = useState(false);
  const [workbookGroup, setWorkbookGroup] = useState<WorkbookGroup>("Overview");
  const [reportSettings, setReportSettings] = useState(defaultReport);
  const confirm = useConfirm();
  async function leavePlaybook() {
    if (playbookBusy) return false;
    if (
      playbookDirty &&
      !(await confirm("Discard preset changes", t("Discard unsaved preset changes?")))
    )
      return false;
    setPlaybookDirty(false);
    setPlaybookMounted(false);
    return true;
  }
  async function chooseLibraryTab(next: typeof libraryTab) {
    if (next === libraryTab) return;
    if (libraryTab === "playbook" && !(await leavePlaybook())) return;
    if (next === "playbook") {
      setPlaybookMounted(true);
      setLibraryTab(next);
    } else openLibraryView(next === "plays" ? "clips" : next === "videos" ? "videos" : undefined);
  }
  function openLibraryView(view?: LibraryView, group: WorkbookGroup = "Overview") {
    writeFilmLocation({ screen: "library", gameId: "", selectedId: null, view, group }, "push");
    setLibraryTab(view === "videos" ? "videos" : view ? "plays" : "games");
    setLibraryBreakdown(view === "breakdown");
    setWorkbookGroup(group);
    profileOrigin.current = null;
  }
  const [libraryPlayFilters, setLibraryPlayFilters] = useState(emptyLibraryPlayFilters);
  const [librarySelectedId, setLibrarySelectedId] = useState<string | null>(null);
  const libraryPosition = useRef(0);
  const libraryOwner = useRef<string | null>(null);
  useEffect(() => {
    if (libraryOwner.current !== null && libraryOwner.current !== ownerKey) {
      libraryPosition.current = 0;
      setLibraryPlayFilters(emptyLibraryPlayFilters());
      setLibrarySelectedId(null);
    }
    libraryOwner.current = ownerKey;
  }, [ownerKey]);
  const [screen, setScreen] = useState<"library" | "watch">("library");
  const [navigationReady, setNavigationReady] = useState(false);
  const [libraryEditor, setLibraryEditor] = useState<"new" | { id: string } | null>(null);
  const creating = libraryEditor === "new";
  const librarySession =
    libraryEditor && !creating ? games.find((item) => item.id === libraryEditor.id) : undefined;
  const [editingGame, setEditingGame] = useState(false);
  const [libraryFiltersOpen, setLibraryFiltersOpen] = useState(false);
  const [gameView, setGameView] = useState<SessionView>("clips");
  const compactScreen = useCompactReview();
  const compact = compactScreen && !focusedEntry;
  const [statFilter, setStatFilter] = useState<StatSelection | null>(null);
  const [actionFilmId, setActionFilmId] = useState<string | null>(null);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [seasonFilter, setSeasonFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const {
    sort: librarySort,
    setSort: setLibrarySort,
    preference: sortPreference,
  } = useSessionSort(identity);
  const [clipSearchKey, setClipSearchKey] = useState(0);
  const [clipTerms, setClipTerms] = useState<string[]>([]);
  const [clipFields, setClipFields] = useState<Partial<Record<FilterField, string>>>({});
  const [customFilters, setCustomFilters] = useState<CustomValues>({});
  const [exactClipFields, setExactClipFields] = useState<FilterField[]>([]);
  const [filterGroup, setFilterGroup] = useState<keyof typeof filterGroups>("General");
  const [clipTag, setClipTag] = useState("");
  // Back/Forward restores the actual filtered reel and report, not only its URL.
  // Never write search terms, player names or report selections to browser history.
  type Visit = {
    gameId: string;
    clipTerms: string[];
    clipFields: typeof clipFields;
    customFilters: CustomValues;
    exactClipFields: FilterField[];
    filterGroup: typeof filterGroup;
    clipTag: string;
    statFilter: StatSelection | null;
    reportSettings: typeof reportSettings;
  };
  const visits = useMemo(() => new Map<string, Visit>(), [ownerKey]);
  useLayoutEffect(() => {
    if (!navigationReady || !ownerKey || accountPage || accountPath()) return;
    const url = readFilmLocation(new URL(window.location.href));
    if (url.screen !== screen || url.gameId !== gameId) return;
    const key = visitKey();
    mountedVisit.current = key;
    if (url.screen !== "watch" || url.view !== gameView) return;
    visits.set(key, {
      gameId,
      clipTerms,
      clipFields,
      customFilters,
      exactClipFields,
      filterGroup,
      clipTag,
      statFilter,
      reportSettings,
    });
    // Browser stacks are finite, and branching can leave unreachable entries.
    if (visits.size > 100) visits.delete(visits.keys().next().value!);
  }, [
    visits,
    navigationReady,
    ownerKey,
    accountPage,
    screen,
    libraryTab,
    libraryBreakdown,
    gameId,
    gameView,
    workbookGroup,
    clipTerms,
    clipFields,
    customFilters,
    exactClipFields,
    filterGroup,
    clipTag,
    statFilter,
    reportSettings,
  ]);
  const [drawingSessions, setDrawingSessions] = useState<Record<string, string>>({});
  const [drawingDrafts, setDrawingDrafts] = useState<DrawingDrafts>({});
  const [drafts, setDrafts] = useState<Record<string, PlayDraft>>({});
  latestDrafts.current = drafts;
  const drawingAutosave = useDrawingAutosave(
    api,
    draftOwner,
    drawingDrafts,
    setDrawingDrafts,
    films,
    drawingSessions,
  );
  const [pickedColumns, setPickedColumns] = useState<string[] | null>(null);
  const baseOrder = profile.football
    ? [...baseColumns, ...extraColumns.map(([label]) => label)]
    : ["Tags", "Comment"];
  const optionalColumns = [...baseOrder, ...profile.fields.map((field) => fieldKey(field.id))];
  const visibleColumns = (
    pickedColumns ??
    (profile.football
      ? ["Down & Distance", "Formation", "Result"]
      : profile.fields.map((field) => fieldKey(field.id)))
  ).filter((key) => optionalColumns.includes(key));
  const [sortColumn, setSortColumn] = useState<{ label: string; direction: "asc" | "desc" } | null>(
    null,
  );
  function columnName(key: string) {
    if (customKey(key)) return profile.byId.get(fieldId(key))?.label ?? t("Unavailable field");
    return key === "Play" ? terms.singular : t(key as TranslationKey);
  }
  function displayValue(film: Film, key: string) {
    if (!customKey(key)) return columnText(film, key);
    const value = film.custom_fields?.[fieldId(key)];
    return value == null ? "" : choiceLabel(profile.byId.get(fieldId(key)), value, locale);
  }
  function updateDraft(id: string, draft?: PlayDraft) {
    setDrafts((items) => {
      const next = { ...items };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }
  // An editor can unmount with a save in flight and reopen before it completes.
  function trackPlayWrite(id: string, active: boolean) {
    setPlayWrites((current) => {
      const next = new Map(current);
      const count = (current.get(id) ?? 0) + (active ? 1 : -1);
      if (count > 0) next.set(id, count);
      else next.delete(id);
      return next;
    });
  }
  function pendingPlayEdit({ id }: Film) {
    return (
      drafts[id] ||
      playWrites.has(id) ||
      id === resettingFilmId ||
      id === remoteSavingFilmId ||
      id === remoteSaveFailedFilmId
    );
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
    const warn = (event: BeforeUnloadEvent) => {
      if (
        !Object.keys(drafts).length &&
        !Object.keys(drawingDrafts).length &&
        !pendingUploads &&
        !personal.dirty &&
        !settingsDrafts.saved.size &&
        !settingsDrafts.current &&
        !commentDrafts.size
      )
        return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [drafts, drawingDrafts, pendingUploads, commentDrafts, settingsDrafts, personal.dirty]);
  const [showUpload, setShowUpload] = useState(false);
  const [loading, setLoading] = useState(true);
  const [startupIssue, setStartupIssue] = useState<"unavailable" | "proxy" | null>(null);
  const [busy, setBusy] = useState(false);
  const [playIntent, setPlayIntent] = useState(false);
  const [manualWide, setManualWide] = useState<boolean | null>(null);
  const savedLayout = desk?.active;
  // A saved layout applies to Clips. Only an explicit video expansion can
  // temporarily cover another panel and return to it when the player shrinks.
  const wideView = manualWide ?? (!focusedEntry && gameView === "clips" && !!savedLayout?.wide);
  const layoutKey = JSON.stringify([ownerKey, savedLayout]);
  const previousLayout = useRef("");
  useEffect(() => {
    // A playback or filter save leaves live column edits alone.
    if (previousLayout.current === layoutKey) return;
    previousLayout.current = layoutKey;
    setPickedColumns(savedLayout?.columns ?? null);
    setManualWide(null);
    setSortColumn(null);
  }, [layoutKey, savedLayout]);
  const lastWatched = desk?.row?.last
    ? films.find((film) => film.id === desk.row?.last && film.status !== "deleting")
    : undefined;
  const [muted, setMuted] = useState(true);
  const [playRequest, setPlayRequest] = useState(0);
  const [error, setError] = useState("");
  const [pollFailed, setPollFailed] = useState(false);
  const [message, setMessage] = useState("");

  const { names: sessionNames, hints: sessionHints } = useSessionLabels(games);
  const game = games.find((item) => item.id === gameId);
  const gameKind = game ? sessionTypes.find((item) => item.value === game.session_type)?.label : "";
  const matchup = game && matchupName(game);
  const sessionSummary = game
    ? [
        sessionHints.get(game.id)?.startsWith("#") ? sessionHints.get(game.id) : "",
        game.played_on ? sessionDate(game.played_on, locale) : "",
        game.season,
        game.week != null ? `${t("Week")} ${game.week}` : "",
        game.event,
        (matchup || game.participants) !== game.title ? matchup || game.participants : "",
        ...game.tags,
        game.notes,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const plays = useMemo(
    () => films.filter((film) => (film.game_id || "") === gameId).sort(gameOrder),
    [films, gameId],
  );
  const clipName = useClipNames(plays, terms.singular);
  const visiblePlays = plays
    .map((film, index) => ({ film, index }))
    .filter(
      ({ film }) =>
        matchesPlay(film, clipTerms, clipFields, exactClipFields, profile) &&
        matchesCustom(film, customFilters),
    )
    .filter(
      ({ film }) =>
        film.status !== "deleting" &&
        (!statFilter || matchesStat(film, statFilter, profile)) &&
        (!clipTag || film.tags.includes(clipTag)),
    );
  const displayedPlays = sortColumn
    ? [...visiblePlays].sort((a, b) => {
        if (sortColumn.label === "Down & Distance") {
          for (const key of ["down", "distance"] as const) {
            const left = a.film[key],
              right = b.film[key];
            if (left === null || right === null) {
              if (left !== right) return left === null ? 1 : -1;
            } else if (left !== right) {
              return sortColumn.direction === "asc" ? left - right : right - left;
            }
          }
          return a.index - b.index;
        }
        const sortKey = sortColumn.label;
        if (customKey(sortKey)) {
          const left = a.film.custom_fields?.[fieldId(sortKey)];
          const right = b.film.custom_fields?.[fieldId(sortKey)];
          if (typeof left === "number" && typeof right === "number") {
            return (
              (sortColumn.direction === "asc" ? left - right : right - left) || a.index - b.index
            );
          }
        }
        const left = displayValue(a.film, sortColumn.label);
        const right = displayValue(b.film, sortColumn.label);
        if (!left || !right) return left ? -1 : right ? 1 : a.index - b.index;
        const comparison = left.localeCompare(right, locale, {
          numeric: true,
          sensitivity: "base",
        });
        return (sortColumn.direction === "asc" ? comparison : -comparison) || a.index - b.index;
      })
    : visiblePlays;
  const selectedIndex = visiblePlays.findIndex(({ film }) => film.id === selectedId);
  const currentIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const currentFilm = visiblePlays[currentIndex]?.film;
  const [previewId, choosePreview] = useState<string>();
  const [previewFailed, failPreview] = useState<string>();
  const canWatchPreview =
    !!currentFilm && currentFilm.status !== "deleting" && currentFilm.preview_status === "ready";
  // Full-quality processing and its retries do not change the selected preview stream.
  const watchingPreview = canWatchPreview && previewId === currentFilm.id;
  useEffect(() => {
    choosePreview(undefined);
    failPreview(undefined);
  }, [currentFilm?.id]);
  useConfirmationScope(
    JSON.stringify([
      ownerKey,
      identity?.role,
      identity?.is_maintainer,
      screen,
      accountPage,
      libraryTab,
      gameId,
      currentFilm?.id,
    ]),
  );
  const canPrevious = currentIndex > 0;
  const canNext = currentIndex + 1 < visiblePlays.length;
  // Zero and false are active conditions. A missing custom key means no filter.
  const activeClipFilters =
    Object.keys(customFilters).length > 0 ||
    [...Object.values(clipFields), ...clipTerms, clipTag, statFilter].some(Boolean);
  const actionFilm = plays.find((film) => film.id === actionFilmId && film.status !== "deleting");
  const uploadKey = uploadStorageKey(draftOwner, uploadOnly ? uploadTarget : gameId);
  function discardUploads() {
    if (pendingUploads) savePending(uploadKey, []);
  }
  const missingSession = !!gameId && !game;
  const hasPending = films.some(
    (film) =>
      film.status === "queued" ||
      film.status === "processing" ||
      film.status === "deleting" ||
      film.preview_status === "queued" ||
      film.preview_status === "processing",
  );

  function applyLocation(location: FilmLocation, restore = false) {
    if (identity && !accountPath()) {
      const allowed = allowedLocation(location, workspace);
      if (allowed !== location) {
        location = allowed;
        writeFilmLocation(location, "replace");
      }
    }
    profileOrigin.current = null;
    setAccountPage(accountPath());
    setLibraryEditor(null);
    setEditingGame(false);
    // The test-only manager has no public URL. A history traversal may
    // uncover a mounted draft, but a URL must never open the manager.
    if (
      location.screen === "library" &&
      !(restore && libraryTab === "playbook" && playbookMounted)
    ) {
      setLibraryTab(location.view === "videos" ? "videos" : location.view ? "plays" : "games");
      setLibraryBreakdown(location.view === "breakdown");
    }
    setWorkbookGroup(location.group ?? "Overview");
    setGameView(location.screen === "watch" ? (location.view ?? "clips") : "clips");
    setManualWide(null);
    setActionFilmId(null);
    setScreen(location.screen);
    setGameId(location.gameId);
    setSelectedId(location.selectedId);
    setPlayIntent(false);
    setShowUpload(false);
    setMessage("");
    const saved =
      restore && location.screen === "watch" ? visits.get(history.state?.filmhubVisit) : undefined;
    if (saved && saved.gameId === location.gameId) {
      setClipSearchKey((key) => key + 1);
      setClipTerms(saved.clipTerms);
      setClipFields(saved.clipFields);
      setCustomFilters(saved.customFilters);
      setExactClipFields(saved.exactClipFields);
      setFilterGroup(saved.filterGroup);
      setClipTag(saved.clipTag);
      setStatFilter(saved.statFilter);
      setReportSettings(saved.reportSettings);
    } else {
      clearClipFilters();
      setReportSettings(defaultReport);
    }
  }

  function clearClipFilters() {
    setStatFilter(null);
    setClipSearchKey((key) => key + 1);
    setClipTerms([]);
    setClipFields({});
    setCustomFilters({});
    setExactClipFields([]);
    setFilterGroup("General");
    setClipTag("");
  }

  function statDisplay(selection: StatSelection) {
    if (selection.field === "subset") return selection.value;
    const key = selection.field;
    if (customKey(key)) {
      const field = fieldCatalog.fields.find((item) => item.id === fieldId(key));
      return (
        (field?.label ?? t("Unavailable field")) +
        ": " +
        (selection.value ? choiceLabel(field, selection.value, locale) : t("Unlogged"))
      );
    }
    const label = statLabel(selection);
    const localized =
      !selection.value ||
      selection.field === "highlight" ||
      selection.field === "pass_outcome" ||
      selection.field === "unit"
        ? t(label as TranslationKey)
        : label;
    if (selection.field === "catches") return `${t("Catches by receiver")}: ${localized}`;
    return selection.unit
      ? `${t(selection.unit === "O" ? "Offense" : "Defense")} · ${localized}`
      : localized;
  }

  async function toggleReview(film: Film) {
    if (!canEditStats || busy || film.status === "deleting") return;
    const marked = markedForReview(film);
    if (!marked && film.tags.length >= 20) {
      setError(t("Remove a tag before marking this play for review (20 tags maximum)."));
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
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not update review mark."));
    } finally {
      setBusy(false);
    }
  }

  function openProfile(preferences = false) {
    if (teamsFromProfile) return window.history.back();
    focusSortPreference.current = preferences;
    // Keep the live room mounted so uploads, playback position and drafts survive Back.
    const current = new URL(window.location.href);
    const origin = accountPage ? accountOrigin() : filmUrl(readFilmLocation(current), current);
    if (!accountPage) profileOrigin.current = origin;
    window.history.pushState(
      { filmhubProfile: origin, filmhubManagement: accountPage },
      "",
      preferences ? "/profile?tab=preferences" : "/profile",
    );
    setAccount({ page: "/profile", underneath: accountPage });
  }

  function openTeams() {
    if (underneath === "/teams") return closeAccountPage();
    const current = new URL(window.location.href);
    const origin = profileOpen ? accountOrigin() : filmUrl(readFilmLocation(current), current);
    if (!profileOpen) profileOrigin.current = origin;
    window.history.pushState(
      { filmhubProfile: origin, filmhubFromProfile: profileOpen, filmhubManagement: underneath },
      "",
      "/teams",
    );
    setAccount({ page: "/teams", underneath });
  }

  function showRoom(replacingAccount = false) {
    const current = new URL(window.location.href);
    const room = readFilmLocation(current);
    setFocusedEntry(current.searchParams.get("entry") === "play");
    setEntryPairId(entryPair(current));
    // An older Profile entry may point at a different room than the one
    // currently mounted (e.g. Stats → Profile → Home → Back). The same URL
    // can even have two different filtered reels. Compare actual visits.
    const stillMounted = replacingAccount
      ? profileOrigin.current === filmUrl(room, current)
      : mountedVisit.current && mountedVisit.current === history.state?.filmhubVisit;
    if (accountPage && stillMounted) {
      profileOrigin.current = null;
      setAccountPage(null);
      profileButton.current?.focus({ preventScroll: true });
    } else {
      // A hard reload has no mounted room to reveal; restore it from the actual URL.
      applyLocation(room, true);
    }
  }

  function closeAccountPage() {
    if (teamsFromProfile || (profileOpen && (underneath || window.history.state?.filmhubProfile))) {
      const steps = 1 + (profileOpen ? (history.state?.filmhubProfileTabs ?? 0) : 0);
      if (Number.isSafeInteger(steps) && steps > 0 && steps < history.length) {
        window.history.go(-steps);
        return;
      }
    }
    window.history.replaceState(null, "", accountOrigin());
    showRoom(true);
  }

  useEffect(() => {
    if (!accountPage) return;
    setProfileError("");
    setPlayIntent(false);
    document.querySelectorAll("video").forEach((video) => video.pause());
    window.scrollTo({ top: 0 });
    if (focusSortPreference.current) {
      focusSortPreference.current = false;
      document.getElementById("default-session-sort")?.focus();
    }
  }, [accountPage]);

  useEffect(() => {
    if (!identity || (!adminOpen && !teamsOpen)) return;
    const allowed = teamsOpen
      ? identity.mode === "accounts" && !!identity.memberships
      : accountPage === "/clubs"
        ? canManageClubs
        : accountPage === "/profile/admin"
          ? identity.is_maintainer
          : identity.mode === "accounts" && coach && identity.team_id;
    if (!allowed) {
      window.history.replaceState(null, "", "/profile");
      setAccountPage("/profile");
    }
  }, [accountPage, adminOpen, teamsOpen, identity, coach, canManageClubs]);

  const restoreLocation = useEffectEvent(() => {
    const account = accountPath();
    const source = window.history.state?.filmhubManagement;
    // Back/Forward cannot be cancelled like beforeunload. Keep a draft in
    // memory when its editor is about to unmount. Profile and My teams
    // detours keep that same editor mounted below them instead.
    const store = latestSettings.current;
    const draft = store.current;
    if (
      draft &&
      (account !== draft.workspace || (account === "/clubs" && accountPage === "/clubs")) &&
      !((account === "/profile" || account === "/teams") && source === draft.workspace)
    ) {
      store.saved.set(draft.scope, draft.value);
    }
    if (!account) return showRoom();
    // Preserve a management form only while the matching page is still mounted.
    setAccount((previous) => ({
      page: account,
      underneath:
        (account === "/profile" || account === "/teams") &&
        source &&
        source === (previous.underneath ?? previous.page)
          ? source
          : null,
    }));
  });
  useEffect(() => {
    restoreLocation();
    setNavigationReady(true);
    window.addEventListener("popstate", restoreLocation);
    return () => window.removeEventListener("popstate", restoreLocation);
  }, []);

  useEffect(() => {
    if (!navigationReady || !identity || accountPage || uploadOnly) return;
    const current = readFilmLocation(new URL(window.location.href));
    const allowed = allowedLocation(current, workspace);
    if (current !== allowed) {
      writeFilmLocation(allowed, "replace");
      if (allowed.screen === "library") {
        setLibraryTab("games");
        setLibraryBreakdown(false);
      } else setGameView("clips");
    }
    if (!canUpload) setShowUpload(false);
  }, [
    navigationReady,
    identity,
    accountPage,
    screen,
    libraryTab,
    gameView,
    workspace,
    canUpload,
    uploadOnly,
  ]);

  useEffect(() => {
    if (!accountPage && libraryTab === "playbook") setPlaybookMounted(true);
  }, [accountPage, libraryTab]);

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
      } else if (data.type === "selection" && typeof data.gameId === "string" && !accountPath()) {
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
    if (!currentFilm && activeClipFilters && plays.some((film) => film.id === selectedId)) return;
    const nextId = currentFilm?.id || null;
    // On short screens scroll anchoring can leave the replacement composer
    // in view while the previous play's recovered draft is above the viewport.
    if (
      selectedId &&
      selectedId !== nextId &&
      commentDrafts.has(selectedId) &&
      !films.some((film) => film.id === selectedId && film.status !== "deleting")
    )
      window.scrollTo({ top: 0 });
    if (
      selectedId &&
      selectedId !== nextId &&
      !activeClipFilters &&
      !plays.some((item) => item.id === selectedId)
    ) {
      setMessage(
        t(
          currentFilm
            ? "That play is unavailable. Showing the first available play."
            : "That play is unavailable.",
        ),
      );
      setPlayIntent(false);
    }
    if (selectedId !== nextId) setSelectedId(nextId);
    writeFilmLocation({ ...location, selectedId: nextId }, "replace");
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
    activeClipFilters,
  ]);

  const reviewView =
    (gameView !== "clips" && gameView !== "data" && !workspace.tools.includes(gameView)) ||
    (compact && wideView) ||
    ((gameView === "data" || gameView === "comments") && (!compact || !currentFilm))
      ? "clips"
      : gameView;
  const showClips = reviewView === "clips";
  const showPlayer = compact || showClips;
  usePlaylistPosition(
    reelRef,
    activeReelRef,
    screen === "watch" && showClips ? currentFilm?.id : undefined,
    displayedPlays.findIndex(({ film }) => film.id === currentFilm?.id),
  );

  useEffect(() => {
    function expired() {
      if (identity?.mode !== "accounts") return;
      revision.current += 1;
      bindTeam();
      setTeamChanged(false);
      setIdentity(null);
      profileOrigin.current = null;
      setFilms([]);
      setGames([]);
      setDrafts({});
      setDrawingDrafts({});
      setDrawingSessions({});
      setAccountPage(null);
      setNeedsLogin(true);
      setAuthAction("login");
      setAuthToken("");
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
  function chooseSessionView(view: SessionView, group: WorkbookGroup = "Overview") {
    setManualWide(null);
    if (view === gameView && (view !== "breakdown" || group === workbookGroup)) {
      return;
    }
    writeFilmLocation({ screen: "watch", gameId, selectedId, view, group }, "push");
    if (!compact && view !== "clips") setPlayIntent(false);
    setGameView(view);
    setWorkbookGroup(group);
    if (view === "stats") setReportSettings(defaultReport);
  }
  function selectPlay(id: string, start = true, fromSheet?: "clips" | "data") {
    if (accountPath()) return;
    writeFilmLocation(
      {
        screen: "watch",
        gameId,
        selectedId: id,
        view: fromSheet ?? gameView,
        group: workbookGroup,
      },
      fromSheet ? "push" : "replace",
    );
    setSelectedId(id);
    if (!receivingEntrySync.current)
      entryChannel.current?.postMessage({ type: "selection", gameId, filmId: id });
    setPlayIntent(start);
    setPlayRequest((value) => value + 1);
    setMessage("");
  }
  async function goHome() {
    const dirtySettings = document.querySelector(".adminConsole [data-color-dirty=true]");
    if (
      dirtySettings &&
      !(await confirm(
        "Discard",
        t(
          dirtySettings.closest(".teamIdentity")
            ? "Discard unsaved team changes?"
            : "Discard unsaved club changes?",
        ),
      ))
    )
      return;
    if (
      pendingUploads &&
      !(await confirm("Discard uploads", t("Discard pending uploads and return to Sessions?")))
    )
      return;
    if (playbookMounted && !(await leavePlaybook())) return;

    discardUploads();
    // Home always opens Sessions, unlike Back, which can return to the main Clips tab.
    // Replace an in-app profile detour so Back restores the original room.
    const home: FilmLocation = { screen: "library", gameId: "", selectedId: null };
    writeFilmLocation(home, profileOpen && profileOrigin.current ? "replace" : "push");
    profileOrigin.current = null;
    applyLocation(home);
    setLibraryTab("games");
    window.scrollTo({ top: 0 });
  }
  function showLibrary() {
    const depth = libraryDepth();
    if (depth) {
      window.history.go(-depth);
      return;
    }
    const location: FilmLocation = { screen: "library", gameId: "", selectedId: null };
    writeFilmLocation(location, "push");
    applyLocation(location);
  }
  function nextPlay() {
    const next = visiblePlays[currentIndex + 1]?.film;
    if (next) selectPlay(next.id);
    else setPlayIntent(false);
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
      bindTeam();
      setTeamChanged(false);
      setIdentity(null);
      setFilms([]);
      setGames([]);
      if (status.mode === "accounts") {
        setAccountPage(null);
        setNeedsLogin(true);
        return;
      }
      setStartupIssue(status.mode === "proxy" ? "proxy" : "unavailable");
      return;
    }
    if (!meResponse.ok) throw new Error(t("Could not check your account. Please try again."));
    const me: Identity = await meResponse.json();
    if (!validIdentity(me)) throw new Error(t("Could not check your account. Please try again."));
    if (leaveIfAccessChanged(me)) return;
    bindTeam(me.mode === "accounts" && me.memberships ? (me.team_id ?? "") : undefined);
    if (me.mode === "accounts" && !me.team_id) {
      // Only a fresh landing, never an explicit profile or Teams link.
      if (
        !identity &&
        location.pathname === "/" &&
        me.organizations &&
        (me.is_maintainer || me.organizations.some((org) => org.is_admin))
      ) {
        const path = me.is_maintainer ? "/profile/admin" : "/clubs";
        history.replaceState(null, "", path);
        setAccountPage(path);
      }
      setIdentity(me);
      setNeedsLogin(false);
      setFilms([]);
      setGames([]);
      return;
    }
    if (me.staff_access?.mode === "upload") {
      const next = await apiJson<UploadTarget[]>(base + "/api/games");
      if (
        !Array.isArray(next) ||
        !next.every(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.title === "string" &&
            me.staff_access?.game_ids.includes(item.id),
        )
      )
        throw new Error(t("Could not load session access."));
      if (snapshot === revision.current) {
        setIdentity(me);
        setNeedsLogin(false);
        setPollFailed(false);
        setTargets(next);
        setGames([]);
        setFilms([]);
      }
      return;
    }
    setTargets([]);
    const responses = await Promise.all(
      ["films", "games"].map((path) => apiFetch(`${base}/api/${path}`)),
    );
    if (me.mode === "accounts" && responses.some((response) => response.status === 401)) {
      setAccountPage(null);
      setNeedsLogin(true);
      return;
    }
    if (responses.some((response) => !response.ok))
      throw new Error(t("Could not load the library. Check the API and database migrations."));
    const [nextFilms, nextGames]: [Film[], Game[]] = await Promise.all([
      responses[0].json(),
      responses[1].json(),
    ]);
    const allowed = me.staff_access ? new Set(me.staff_access.game_ids) : null;
    if (
      !validLibrary(nextFilms, nextGames) ||
      (allowed &&
        (!nextGames.every((item) => allowed.has(item.id)) ||
          !nextFilms.every((item) => item.game_id && allowed.has(item.game_id))))
    )
      throw new Error(t("Could not load the library. Check the API and database migrations."));
    if (snapshot === revision.current) {
      // Honor direct links and browser history. The team default applies to a fresh landing only.
      if (!identity && location.pathname === "/" && !location.search && !location.hash) {
        const { start } = resolveWorkspace(me);
        if (start !== "sessions") {
          const next: FilmLocation = {
            screen: "library",
            gameId: "",
            selectedId: null,
            view: start,
          };
          writeFilmLocation(next, "replace");
          applyLocation(next);
        }
      }
      // Only reveal the signed-in workspace once both collections are usable.
      setIdentity(me);
      setNeedsLogin(false);
      setPollFailed(false);
      setFilms(nextFilms);
      setGames(nextGames);
    }
  }

  async function initialize(refresh = false) {
    setLoading(true);
    setStartupIssue(null);
    try {
      const response = await apiFetch("/config");
      if (!response.ok) throw new Error(t("Could not load API configuration."));
      const configuration = await response.json();
      const apiUrl = normalizeApiUrl(configuration.apiUrl, location.hostname, location.origin);
      setApi(apiUrl);
      const fragment = new URLSearchParams(location.hash.slice(1));
      const token = fragment.get("invite") || fragment.get("reset");
      if (token) {
        setAuthAction(fragment.has("invite") ? "invite" : "reset");
        setAuthToken(token);
        history.replaceState(null, "", location.pathname + location.search);
        setAccountPage(null);
        setNeedsLogin(true);
        return;
      }
      await load(apiUrl);
    } catch {
      // Keep existing work mounted on a failed manual refresh. Never display
      // the response body, URL or native parser errors from an upstream proxy.
      if (refresh) setError(t("Could not refresh the library. Please try again."));
      else setStartupIssue("unavailable");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void initialize();
  }, []);
  useEffect(() => {
    function accessLink() {
      const fragment = new URLSearchParams(location.hash.slice(1));
      const token = fragment.get("invite") || fragment.get("reset");
      if (!token) return;
      // A new link in this tab must not reuse a completed form or a revealed password.
      setAccessRevision((value) => value + 1);
      setAuthAction(fragment.has("invite") ? "invite" : "reset");
      setAuthToken(token);
      history.replaceState(null, "", location.pathname + location.search);
      setAccountPage(null);
      setNeedsLogin(true);
    }
    window.addEventListener("hashchange", accessLink);
    return () => window.removeEventListener("hashchange", accessLink);
  }, []);

  useEffect(() => {
    setPollFailed(false);
    if (!api || !hasPending || needsLogin || !ownerKey) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const snapshot = revision.current;
      try {
        const response = await apiFetch(`${api}/api/films`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const updated: Film[] = response.ok ? await response.json() : [];
        if (!controller.signal.aborted && snapshot === revision.current) {
          const valid = response.ok && validLibrary(updated, []);
          if (valid) setFilms(updated);
          setPollFailed(!valid);
        }
      } catch {
        // Keep the last valid library and action errors while the status poll retries.
        if (!controller.signal.aborted && snapshot === revision.current) setPollFailed(true);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
    }
    timer = setTimeout(poll, 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, hasPending, needsLogin, ownerKey]);

  function saveSession(session: Game) {
    revision.current += 1;
    const previous = games.find((item) => item.id === session.id);
    if (previous && previous.season !== session.season) {
      // The server removes season-specific attributions in the same transaction.
      // Ignore late saves and keep unrelated edits in the local draft.
      for (const film of films)
        if (film.game_id === session.id) {
          playSaveTokens.current.delete(film.id);
          const draft = latestDrafts.current[film.id];
          if (draft) updateDraft(film.id, withoutAttribution(draft));
        }
      setFilms((items) =>
        items.map((film) => (film.game_id === session.id ? { ...film, player_links: {} } : film)),
      );
    }
    setGames((items) =>
      items.some((item) => item.id === session.id)
        ? items.map((item) => (item.id === session.id ? session : item))
        : [session, ...items],
    );
  }
  function removeSession(id: string) {
    revision.current += 1;
    setGames((items) => items.filter((item) => item.id !== id));
    setFilms((items) => items.filter((film) => film.game_id !== id));
    setLibraryPlayFilters((filters) => ({
      ...filters,
      sessions: filters.sessions.filter((sessionId) => sessionId !== id),
    }));
    if (films.some((film) => film.id === librarySelectedId && film.game_id === id))
      setLibrarySelectedId(null);
    setLibraryEditor(null);
    if (latestGameId.current === id && !accountPath()) {
      const home: FilmLocation = { screen: "library", gameId: "", selectedId: null };
      writeFilmLocation(home, "replace");
      applyLocation(home);
      setLibraryTab("games");
      window.scrollTo({ top: 0 });
    }
    setError("");
  }
  function sessionBlocked(id: string, clips: Film[]) {
    return !!(
      (gameId === id && pendingUploads) ||
      readPending(uploadStorageKey(draftOwner, id)).length ||
      scoutDraftStore.drafts[id] ||
      clips.some(
        (film) =>
          scoutDraftStore.pending.has(film.id) ||
          drafts[film.id] ||
          drawingDrafts[film.id] ||
          commentDrafts.has(film.id),
      )
    );
  }
  function trashOptions(session: Game) {
    const clips = films.filter((film) => film.game_id === session.id);
    return {
      filmIds: clips.map((film) => film.id),
      blocked: sessionBlocked(session.id, clips),
      onComplete: () => {
        removeSession(session.id);
        setMessage(t("Session moved to Trash") + " · " + sessionNames.get(session.id));
      },
    };
  }
  async function sessionRestored(title: string) {
    revision.current += 1;
    setError("");
    setMessage(t("Session restored") + " · " + title);
    try {
      await load();
    } catch {
      setError(t("Could not refresh the library. Please try again."));
    }
  }
  function assignedPlays(moved: Film[]) {
    const byId = new Map(moved.map((film) => [film.id, film]));
    revision.current += 1;
    setFilms((items) => items.map((film) => byId.get(film.id) || film));
  }

  async function retry(film: Film, previewOnly = false) {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(
        `${api}/api/films/${film.id}/${previewOnly ? "preview/" : ""}retry`,
        { method: "POST" },
      );
      if (previewOnly && response.status === 409) {
        // A second tab may have already repaired the same file.
        await load();
        failPreview(undefined);
        return;
      }
      if (!response.ok)
        throw new Error(t("Could not queue this video. Refresh and check your coach access."));
      const updated: Film = await response.json();
      if (previewOnly) failPreview(undefined);
      revision.current += 1;
      setFilms((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Retry failed."));
    } finally {
      setBusy(false);
    }
  }

  async function deletePlay(film: Film) {
    if (busy || !coach || film.status === "processing" || film.status === "deleting") return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${film.id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(
          typeof payload.detail === "string" ? payload.detail : t("Could not delete this play."),
        );
      }
      const updated: Film = await response.json();
      updateDraft(film.id);
      updateDrawingDraft(film.id);
      revision.current += 1;
      setFilms((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      if (currentFilm?.id === film.id && !accountPath()) {
        const nextId =
          visiblePlays[currentIndex + 1]?.film.id ||
          visiblePlays[currentIndex - 1]?.film.id ||
          null;
        writeFilmLocation(
          { screen: "watch", gameId, selectedId: nextId, view: gameView, group: workbookGroup },
          "replace",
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

  function hasMemberDraft() {
    return (
      !!document.querySelector(".adminConsole [data-color-dirty=true]") ||
      Array.from(
        document.querySelectorAll<HTMLInputElement>(
          ".adminConsole form input:is([name=email], [name=password], [name=name])",
        ),
      ).some((input) => input.value !== input.defaultValue)
    );
  }

  async function canLeaveTeam() {
    if (busy || photoBusy || profileSaving || playbookBusy || scoutDraftStore.pending.size)
      return false;
    if (
      playbookDirty ||
      hasTagDrafts ||
      settingsDrafts.saved.size ||
      hasMemberDraft() ||
      personal.dirty ||
      pendingUploads ||
      commentDrafts.size ||
      Object.keys(drafts).length ||
      Object.keys(drawingDrafts).length ||
      Object.keys(scoutDraftStore.drafts).length ||
      document.querySelector(".profileEditor")
    ) {
      return confirm(
        "Switch team",
        t("Discard unsaved edits and pending uploads and change teams?"),
      );
    }
    return true;
  }

  async function signOut() {
    if (playbookBusy) return;
    const otherPending = !!(
      personal.dirty ||
      settingsDrafts.saved.size ||
      document.querySelector(".adminConsole [data-color-dirty=true]") ||
      commentDrafts.size ||
      Object.keys(drafts).length ||
      Object.keys(drawingDrafts).length ||
      pendingUploads
    );
    if (otherPending || playbookDirty) {
      const message = otherPending
        ? locale === "de"
          ? "Ungespeicherte Eingaben und ausstehende Uploads verwerfen und abmelden?"
          : "Discard unsaved edits and pending uploads and sign out?"
        : "";
      const presetMessage = playbookDirty ? t("Discard unsaved preset changes?") : "";
      if (!(await confirm("Log out", [message, presetMessage].filter(Boolean).join("\n\n"))))
        return;
    }
    setBusy(true);
    setError("");
    try {
      await apiJson(`${api}/auth/logout`, { method: "POST" });
      discardUploads();
      revision.current += 1;
      bindTeam();
      setTeamChanged(false);
      setIdentity(null);
      profileOrigin.current = null;
      setPlaybookDirty(false);
      setPlaybookMounted(false);
      setLibraryTab("games");
      setFilms([]);
      setGames([]);
      setDrafts({});
      setDrawingDrafts({});
      setDrawingSessions({});
      writeFilmLocation({ screen: "library", gameId: "", selectedId: null }, "replace");
      setScreen("library");
      setAuthAction("login");
      setAuthToken("");
      setAccountPage(null);
      setNeedsLogin(true);
    } catch (e) {
      setProfileError(e instanceof Error ? e.message : t("Could not sign out."));
    } finally {
      setBusy(false);
    }
  }

  const sessionFilterCount = Number(!!typeFilter) + Number(!!seasonFilter) + tagFilters.length;
  const hasSessionFilters = sessionFilterCount > 0;
  const hasLibrary = games.length > 0 || films.length > 0;
  function clearSessionFilters() {
    setLibraryQuery("");
    setSeasonFilter("");
    setTypeFilter("");
    setTagFilters([]);
    document.getElementById("library-search")?.focus({ preventScroll: true });
  }
  function refreshLibrary() {
    setError("");
    void initialize(true);
  }
  function returnToSessions() {
    void chooseLibraryTab("games");
    document.getElementById("library-tab-games")?.focus();
  }
  const tagSuggestions = [
    ...new Map(
      [...games.flatMap((item) => item.tags || []), ...tagFilters].map((tag) => [
        tag.toLowerCase(),
        tag,
      ]),
    ).values(),
  ].sort((a, b) => a.localeCompare(b));
  const { sessionIssues, hasUngrouped } = useMemo(() => {
    const sessionIssues = new Map<string, { failed: number; pending: number }>();
    let hasUngrouped = false;
    for (const film of films) {
      const id = film.game_id || "";
      if (!id) hasUngrouped = true;
      if (film.status !== "failed" && film.status !== "queued" && film.status !== "processing")
        continue;
      const issues = sessionIssues.get(id) ?? { failed: 0, pending: 0 };
      if (film.status === "failed") issues.failed++;
      else issues.pending++;
      sessionIssues.set(id, issues);
    }
    return { sessionIssues, hasUngrouped };
  }, [films]);
  const sortByWeek = librarySort === "week-asc" || librarySort === "week-desc";
  const { byGame: seasonByGame, options: seasonOptions } = useMemo(
    () => indexSessionSeasons(games, seasonFilter),
    [games, seasonFilter],
  );
  const seasonQuery = normalizeSeasonName(libraryQuery).toLowerCase();
  const entries = [
    ...games,
    {
      id: "",
      title: t("Ungrouped uploads"),
      opponent: "",
      home_team: "",
      away_team: "",
      created_at: "",
      season: "",
      week: null,
      session_type: "other" as const,
      event: "",
      participants: "",
      played_on: null,
      notes: "",
      tags: [] as string[],
    },
  ]
    .filter((item) => item.id || hasUngrouped)
    .filter(
      (item) =>
        matchesSessionWeek(item.week, libraryQuery) ||
        matchesSessionDate(item.played_on, libraryQuery.trim().toLowerCase(), locale) ||
        sessionHints.get(item.id)?.toLowerCase().includes(libraryQuery.toLowerCase()) ||
        (seasonQuery && seasonByGame.get(item.id)?.name.toLowerCase().includes(seasonQuery)) ||
        `${item.title} ${item.opponent} ${matchupName(item)} ${item.season || ""} ${item.event} ${item.participants} ${item.tags.join(" ")} ${item.notes}`
          .toLowerCase()
          .includes(libraryQuery.toLowerCase()),
    )
    .filter((item) => !seasonFilter || seasonByGame.get(item.id)?.name === seasonFilter)
    .filter((item) => !typeFilter || (!!item.id && item.session_type === typeFilter))
    .filter((item) =>
      tagFilters.every((tag) =>
        item.tags.some((value) => value.toLowerCase() === tag.toLowerCase()),
      ),
    )
    .sort((a, b) => {
      if (librarySort === "title") return a.title.localeCompare(b.title);
      if (sortByWeek) return compareWeeklySessions(a, b, seasonByGame, librarySort === "week-asc");
      const dateOrder = (a.played_on || a.created_at).localeCompare(b.played_on || b.created_at);
      return librarySort === "oldest" ? dateOrder : -dateOrder;
    });
  // Another coach may have retried this play. Revalidate identity and the
  // library once, keeping the player and any unsaved editors mounted.
  const processingCheck = currentFilm?.status === "failed" && (
    <ProcessingStatusCheck key={currentFilm.id} disabled={busy} refresh={load} />
  );
  const transport = (
    <div className="replayBar" aria-label={t("Step through plays")}>
      <button
        type="button"
        className="secondary"
        disabled={!canPrevious}
        onClick={previousPlay}
        aria-label={terms.previous}
        title={terms.previous}
      >
        <ControlIcon name="previous" />
      </button>
      <button
        type="button"
        className="secondary"
        disabled={!canNext}
        onClick={nextPlay}
        aria-label={terms.next}
        title={terms.next}
      >
        <ControlIcon name="next" />
      </button>
    </div>
  );

  if (needsLogin)
    return (
      <AccountAccess
        key={accessRevision}
        api={api}
        action={authAction}
        token={authToken}
        onSignedIn={() => {
          applyLocation(readFilmLocation(new URL(window.location.href)));
          bindTeam();
          setTeamChanged(false);
          setIdentity(null);
          setFilms([]);
          setGames([]);
          setNeedsLogin(false);
          setAuthAction("login");
          setAuthToken("");
          setError("");
          void initialize();
        }}
      />
    );

  const createSession = coach && (
    <button
      type="button"
      className="primary libraryNewSession"
      aria-label={t("New session")}
      title={t("New session")}
      aria-expanded={creating}
      onClick={(event) => {
        sessionOpener.current = event.currentTarget;
        setLibraryEditor("new");
      }}
    >
      <ActionIcon name="add" />
      {!hasLibrary && <span>{t("New session")}</span>}
    </button>
  );
  const editSession = coach && game && (
    <button
      type="button"
      className={compact ? "secondary uploadIconButton" : "gameOptions"}
      aria-expanded={editingGame}
      onClick={(event) => {
        sessionOpener.current = event.currentTarget;
        setEditingGame(true);
      }}
      aria-label={t("Edit session details")}
      title={t("Edit session details")}
    >
      <ActionIcon name="rename" />
    </button>
  );
  const sessionNavigation = !missingSession && (
    <SessionNavigation
      compact={compact}
      current={!!currentFilm}
      view={reviewView}
      grouped={!!game}
      onSelect={(view) => {
        if (view !== reviewView) chooseSessionView(view);
      }}
    >
      {!compact && editSession}
    </SessionNavigation>
  );
  // Only an explicit report drill-down should move the page. A normal playback
  // advance must keep the current scroll position in the film room.
  function revealReportPlayer() {
    requestAnimationFrame(() => {
      const room = document.querySelector<HTMLElement>(".watchScreen .reviewWorkspace");
      if (!room) return;
      const top = room.getBoundingClientRect().top;
      const header = document.querySelector(".appTopbar")?.getBoundingClientRect().bottom ?? 0;
      if (top < header) window.scrollBy(0, top - header - 8);
    });
  }
  const report =
    reviewView === "breakdown" && game ? (
      <ScoutSheet
        workbookGroup={workbookGroup}
        onGroup={(group) => chooseSessionView("breakdown", group)}
        key={game.id}
        api={api}
        films={plays.filter((film) => film.status !== "deleting")}
        gameId={game.id}
        canEdit={canEditStats}
        canUpload={canUpload}
        draftStore={scoutDraftStore}
        pendingPlayIds={new Set(plays.filter(pendingPlayEdit).map((film) => film.id))}
        onUpdated={assignedPlays}
        onSelect={(id, resolveDraft) => {
          clearClipFilters();
          const target = resolveDraft && compact ? "data" : "clips";
          if (resolveDraft) setManualWide(false);
          setGameView(target);
          selectPlay(id, !resolveDraft, target);
          revealReportPlayer();
        }}
      />
    ) : reviewView === "stats" && game ? (
      <GameStats
        edit={canEditStats}
        api={api}
        selected={visiblePlays.map(({ film }) => film.id)}
        settings={reportSettings}
        onSettings={setReportSettings}
        key={game.id}
        films={films}
        game={game}
        games={games}
        onSelect={(target, selection) => {
          const first = films
            .filter(
              (film) =>
                film.game_id === target &&
                matchesStat(film, selection, fieldCatalog.profileFor(target)),
            )
            .sort(gameOrder)[0];
          if (first) {
            const location: FilmLocation = {
              screen: "watch",
              gameId: target,
              selectedId: first.id,
            };
            writeFilmLocation(location, "push");
            applyLocation(location);
            setStatFilter(selection);
            revealReportPlayer();
          }
        }}
      />
    ) : null;
  const supportsTeams = identity?.mode === "accounts" && !!identity.memberships;
  const hasTeamMenu = supportsTeams && !!identity.memberships?.length;
  const activeMembership = identity?.memberships?.find((item) => item.team_id === identity.team_id);
  const activeClub = identity?.organizations?.find(
    (club) => club.id === activeMembership?.organization_id,
  );
  const teamActions = {
    disabled:
      busy ||
      playbookBusy ||
      photoBusy ||
      profileSaving ||
      !!scoutDraftStore.pending.size ||
      teamChanged ||
      teamPending,
    onUpdate: updateTeams,
    onPendingChange: setTeamPending,
    canLeave: canLeaveTeam,
    onSwitchingChange,
    onSwitch: () => {
      discardUploads();
      try {
        localStorage.setItem("filmhub-team-changed", String(Date.now()));
      } catch {
        /* The API also rejects stale tabs. */
      }
      leaveTeam();
    },
  };
  async function openManagement(
    path: "/profile/team" | "/profile/admin" | "/clubs",
    clubId?: string,
    invitations = false,
  ) {
    if (accountPage === path) return;
    if (profileOpen && underneath === path) return closeAccountPage();
    // A maintainer can reach either workspace from the same profile. Returning
    // to the one already underneath keeps its form; opening the other replaces it.
    if (
      ((underneath !== path && (hasTagDrafts || hasMemberDraft())) ||
        document.querySelector(".profileEditor")) &&
      !(await confirm(
        "Discard",
        locale === "de" ? "Ungespeicherte Eingaben verwerfen?" : "Discard unsaved changes?",
      ))
    )
      return;
    if (playbookMounted && !(await leavePlaybook())) return;
    if (accountPath() !== accountPage) return;
    const url = new URL(location.href);
    const origin = accountPage ? accountOrigin() : filmUrl(readFilmLocation(url), url);
    if (!accountPage) profileOrigin.current = origin;
    const target = new URL(path, location.origin);
    if (clubId) target.searchParams.set("club", clubId);
    if (invitations) target.searchParams.set("section", "invitations");
    window.history.pushState({ filmhubProfile: origin }, "", target);
    setAccountPage(path);
  }
  const topbar = (
    <div className="appTopbar">
      <div className={hasTeamMenu ? "teamNavigation" : "brandOnly"}>
        <BrandHome
          team={identity && !supportsTeams ? identity.team_name || t("Team library") : undefined}
          onHome={identity ? goHome : undefined}
          disabled={busy || playbookBusy || teamPending}
        />
        {hasTeamMenu && (
          <TeamSwitcher key={ownerKey} api={api} identity={identity} {...teamActions} />
        )}
      </div>
      <div className="accountActions">
        {(identity || startupIssue) && (
          <LocaleSwitch compact={(hasTeamMenu || !!canManageClubs) && compact} />
        )}
        {identity ? <ModeToggle /> : startupIssue && <AppearanceMenu />}
        {canManageClubs && (
          <button
            type="button"
            className="adminShortcut organizationButton"
            disabled={teamPending || profileSaving || photoBusy}
            title={t("Club management")}
            aria-label={t("Club management")}
            aria-current={accountPage === "/clubs" ? "page" : undefined}
            onClick={() => void openManagement("/clubs")}
          >
            <ActionIcon name="huddle" />
          </button>
        )}
        {identity?.mode === "accounts" && identity.is_maintainer && (
          <button
            type="button"
            className="adminShortcut platformButton"
            disabled={teamPending || profileSaving || photoBusy}
            title={t("Platform administration")}
            aria-label={t("Platform administration")}
            aria-current={accountPage === "/profile/admin" ? "page" : undefined}
            onClick={() => void openManagement("/profile/admin")}
          >
            <ActionIcon name="shield" />
          </button>
        )}
        {identity && (
          <button
            type="button"
            ref={profileButton}
            className="profileButton"
            aria-label={t("My profile")}
            title={t("My profile")}
            aria-current={profileOpen ? "page" : undefined}
            disabled={teamPending}
            onClick={profileOpen ? closeAccountPage : () => openProfile()}
          >
            <Avatar api={api} identity={identity} />
          </button>
        )}
      </div>
    </div>
  );

  if (!identity) {
    if (!startupIssue && screen === "library")
      return <LibraryLoading label={t("Connecting to Film Hub…")} />;
    return (
      <main className="filmApp startupScreen">
        {topbar}
        {startupIssue ? (
          <section className="accessCard startupCard" aria-labelledby="startup-title">
            <div role="alert">
              <span className="startupIcon">
                <ActionIcon name="unavailable" />
              </span>
              <h1 id="startup-title">{t("Film Hub is unavailable")}</h1>
              <p>
                {t(
                  startupIssue === "proxy"
                    ? "Sign in through your team’s film address to access the library."
                    : "Check your connection and try again. If the problem continues, contact your team administrator.",
                )}
              </p>
            </div>
            <button
              type="button"
              className="primary labelledTool"
              onClick={() => void initialize()}
            >
              <ActionIcon name="refresh" /> {t("Retry")}
            </button>
          </section>
        ) : (
          <LoadingState label={t("Connecting to Film Hub…")} kind="watch" />
        )}
      </main>
    );
  }

  const room = (
    <main
      hidden={switching}
      onPlayingCapture={(event) => {
        if (!accountPage && event.target instanceof HTMLVideoElement && event.target.dataset.filmId)
          desk?.save({ last: event.target.dataset.filmId });
      }}
      className={`filmApp ${!accountPage && screen === "watch" ? "watchScreen" : "libraryScreen"}${focusedEntry && !accountPage ? " focusedPlayEntry" : ""}`}
      onPointerUpCapture={(event) =>
        (event.target as Element).closest<HTMLButtonElement>("button")?.blur()
      }
    >
      {focusedEntry && !accountPage && (
        <p className="entryCurrentClip" role="status">
          {t("Current clip")}:{" "}
          <strong>{currentFilm ? clipName(currentFilm) : t("No clip selected")}</strong>
          {game ? ` · ${sessionNames.get(game.id)}` : ""}
        </p>
      )}
      {topbar}
      {fieldCatalog.failed && !accountPage && (
        <div role="alert" className="notice error">
          {t("Could not load team fields.")}{" "}
          <button type="button" className="secondary" onClick={fieldCatalog.retry}>
            {t("Retry")}
          </button>
        </div>
      )}
      {teamChanged && (
        <div role="alert" className="notice error">
          {t("Your active team changed. Reload to continue.")}
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              if (await canLeaveTeam()) {
                discardUploads();
                leaveTeam();
              }
            }}
          >
            {t("Reload Film Hub")}
          </button>
        </div>
      )}
      {teamsOpen && supportsTeams && (
        <TeamsPage
          api={api}
          identity={identity}
          {...teamActions}
          fromProfile={teamsFromProfile}
          onOrganizations={canManageClubs ? () => void openManagement("/clubs") : undefined}
          onClose={closeAccountPage}
          onRoster={
            coach && identity.team_id ? () => void openManagement("/profile/team") : undefined
          }
        />
      )}
      {(profileOpen || teamsFromProfile || photoBusy || profileSaving) && identity && (
        <div hidden={!profileOpen}>
          <ProfilePage
            sortPreference={sortPreference}
            key={identity.user_id ?? identity.username}
            api={api}
            identity={identity}
            busy={busy || playbookBusy || teamPending}
            error={profileError}
            saving={profileSaving}
            onSavingChange={setProfileSaving}
            teamActions={teamActions}
            onTeams={openTeams}
            onProfileChange={(updated) => {
              if (leaveIfAccessChanged(updated)) return;
              setIdentity((current) => {
                if (current?.mode !== "accounts" || current.user_id !== updated.user_id)
                  return current;
                // Keep independently updated role, team and photo state.
                return {
                  ...current,
                  username: updated.username,
                  email: updated.email,
                  first_name: updated.first_name,
                  last_name: updated.last_name,
                  jersey_number: updated.jersey_number,
                  position: updated.position,
                };
              });
            }}
            photoBusy={photoBusy}
            onPhotoBusyChange={setPhotoBusy}
            onPhotoChange={(version) => {
              setIdentity((current) => {
                if (
                  !current ||
                  current.mode !== identity.mode ||
                  (current.user_id ?? current.username) !== (identity.user_id ?? identity.username)
                )
                  return current;
                return { ...current, avatar_version: version };
              });
            }}
            onClose={closeAccountPage}
            onSignOut={signOut}
            onManage={
              !supportsTeams &&
              !identity.is_maintainer &&
              identity.mode === "accounts" &&
              coach &&
              identity.team_id
                ? () => void openManagement("/profile/team")
                : undefined
            }
          />
        </div>
      )}
      <SettingsDrafts.Provider value={settingsDrafts}>
        <div hidden={!adminOpen}>
          {managementPage === "/clubs" && canManageClubs && (
            <OrganizationConsole
              key={ownerKey}
              api={api}
              identity={identity}
              onChanged={() => load()}
              onClose={closeAccountPage}
              onActiveRemoved={teamActions.onSwitch}
              onRoster={() => void openManagement("/profile/team")}
            />
          )}
          {managementPage === "/profile/admin" && identity.is_maintainer && (
            <AdminConsole
              key={ownerKey}
              actorId={identity.user_id ?? ""}
              onOrganizations={
                canManageClubs
                  ? (id, invitations) => void openManagement("/clubs", id, invitations)
                  : undefined
              }
              onActiveChanged={teamActions.onSwitch}
              onTagDraftsChange={setHasTagDrafts}
              api={api}
              onClose={closeAccountPage}
              onChanged={() => {
                void load().catch((e) => setError(e.message));
              }}
            />
          )}
          {managementPage === "/profile/team" &&
            identity.mode === "accounts" &&
            coach &&
            identity.role &&
            identity.team_id && (
              <TeamMembers
                key={ownerKey}
                api={api}
                role={identity.role}
                teamId={identity.team_id}
                membership={activeMembership}
                club={activeClub}
                onChanged={() => load()}
                teamName={identity.team_name || t("Team library")}
                onClose={closeAccountPage}
              />
            )}
        </div>
      </SettingsDrafts.Provider>
      <div hidden={!!accountPage}>
        {unavailableCommentDrafts.map((id) => {
          const draft = commentDrafts.get(id);
          return (
            draft && (
              <CommentDraftNotice
                key={id}
                draft={draft}
                onDiscard={() => {
                  commentDrafts.delete(id);
                  setUnavailableCommentDrafts((ids) => ids.filter((item) => item !== id));
                }}
              />
            )
          );
        })}
        {pollFailed && hasPending && (
          <p className="notice" role="status">
            {t("Could not refresh processing status.")}
          </p>
        )}
        {identity.mode === "accounts" && !identity.team_id ? (
          <section className="accessCard">
            <h1>{t("Your account is ready")}</h1>
            {!!identity.organizations?.length && (
              <strong>{identity.organizations.map((org) => org.name).join(" · ")}</strong>
            )}
            <p>
              {t(
                supportsTeams
                  ? identity.organizations?.length
                    ? "Your club manager can assign a team, or you can join using a team code."
                    : "Join with a private code from your club manager."
                  : "You don’t have a team membership yet. Contact your maintainer for access to the library.",
              )}
            </p>
            {supportsTeams && (
              <button type="button" className="primary labelledTool" onClick={openTeams}>
                <ActionIcon name="team" /> {t("My teams")}
              </button>
            )}
          </section>
        ) : uploadOnly ? (
          <UploadDesk
            games={targets}
            api={api}
            ownerKey={draftOwner}
            gameId={gameId}
            busy={busy}
            pending={pendingUploads}
            onBusyChange={setBusy}
            onPendingChange={setPendingUploads}
            onTarget={setUploadTarget}
          />
        ) : screen === "library" ? (
          <>
            <nav
              aria-label={t("Library sections")}
              className="libraryTabs playLogTabs"
              role="tablist"
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                const tabs = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    '[role="tab"]:not(:disabled)',
                  ),
                );
                const index = tabs.indexOf(event.target as HTMLButtonElement);
                if (index < 0 || !tabs.length) return;
                event.preventDefault();
                const next =
                  tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
                next.focus();
                next.click();
              }}
            >
              <button
                type="button"
                role="tab"
                id="library-tab-games"
                aria-controls="library-panel-games"
                tabIndex={libraryTab === "games" ? 0 : -1}
                disabled={playbookBusy || busy}
                aria-selected={libraryTab === "games"}
                onClick={() => chooseLibraryTab("games")}
              >
                {t("Sessions")}
              </button>
              {showLibraryClips && (
                <button
                  type="button"
                  role="tab"
                  id="library-tab-plays"
                  aria-controls="library-panel-plays"
                  tabIndex={libraryTab === "plays" ? 0 : -1}
                  className="allPlaysTab"
                  disabled={playbookBusy || busy}
                  aria-selected={libraryTab === "plays"}
                  onClick={() => chooseLibraryTab("plays")}
                >
                  {t("Clips")}
                </button>
              )}
              {showVideos && (
                <button
                  type="button"
                  role="tab"
                  id="library-tab-videos"
                  aria-controls="library-panel-videos"
                  tabIndex={libraryTab === "videos" ? 0 : -1}
                  className="manageVideosTab"
                  disabled={playbookBusy || busy}
                  aria-selected={libraryTab === "videos"}
                  aria-label={t("Manage videos")}
                  title={t("Manage videos")}
                  onClick={() => chooseLibraryTab("videos")}
                >
                  <ActionIcon name="film" />
                  <span className="toolLabel">{t("Manage videos")}</span>
                </button>
              )}
            </nav>
            <div
              role="tabpanel"
              id="library-panel-plays"
              aria-labelledby="library-tab-plays"
              hidden={libraryTab !== "plays"}
            >
              {showLibraryClips && libraryTab === "plays" && (
                <AllPlays
                  desk={desk}
                  scoped={!!identity.staff_access}
                  breakdown={libraryBreakdown && workspace.tools.includes("breakdown")}
                  setBreakdown={(active) => openLibraryView(active ? "breakdown" : "clips")}
                  workbookGroup={workbookGroup}
                  onGroup={(group) => openLibraryView("breakdown", group)}
                  key={ownerKey}
                  ownerKey={ownerKey ?? "local"}
                  teamKey={
                    identity?.mode === "accounts" ? `team:${identity.team_id}` : "legacy:local"
                  }
                  canEdit={coach}
                  api={api}
                  films={films}
                  games={games}
                  filters={libraryPlayFilters}
                  setFilters={setLibraryPlayFilters}
                  canEditStats={canEditStats}
                  draftStore={scoutDraftStore}
                  onUpdated={assignedPlays}
                  playlistPosition={libraryPosition}
                  selectedId={librarySelectedId}
                  setSelectedId={setLibrarySelectedId}
                  loading={loading}
                  error={error}
                  onSessions={returnToSessions}
                  onRetry={refreshLibrary}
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
              )}
            </div>
            <div
              role="tabpanel"
              id="library-panel-games"
              aria-labelledby="library-tab-games"
              hidden={libraryTab !== "games"}
            >
              {libraryTab === "games" && (
                <>
                  <TeachingButton /> <RosterButton /> <LearningButtons />
                  {lastWatched && (
                    <button
                      type="button"
                      className="secondary resumeFilm"
                      onClick={() => {
                        const next: FilmLocation = {
                          screen: "watch",
                          gameId: lastWatched.game_id ?? "",
                          selectedId: lastWatched.id,
                        };
                        writeFilmLocation(next, "push", true);
                        applyLocation(next);
                        window.scrollTo({ top: 0 });
                      }}
                    >
                      {t("Resume last clip")} ·{" "}
                      {lastWatched.game_id
                        ? sessionNames.get(lastWatched.game_id)
                        : t("Ungrouped uploads")}{" "}
                      · {lastWatched.title}
                    </button>
                  )}
                  {error && (
                    <div className="notice error" role="alert">
                      {error}{" "}
                      <button className="secondary" disabled={busy} onClick={refreshLibrary}>
                        {t("Refresh library")}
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
                      {(creating || librarySession) && (
                        <SessionDialog
                          title={t(creating ? "New session" : "Edit session")}
                          fallbackFocusId="library-search"
                          busy={busy}
                          returnFocus={sessionOpener.current}
                          onClose={() => setLibraryEditor(null)}
                        >
                          <SessionForm
                            key={librarySession?.id}
                            session={librarySession}
                            trash={librarySession ? trashOptions(librarySession) : undefined}
                            api={api}
                            onCancel={() => setLibraryEditor(null)}
                            suggestions={tagSuggestions}
                            disabled={busy || loading}
                            onBusyChange={setBusy}
                            onSaved={(session) => {
                              saveSession(session);
                              if (librarySession) {
                                setLibraryEditor(null);
                                return;
                              }
                              selectGame(session.id);
                              setShowUpload(canUpload);
                              setMessage("");
                            }}
                          />
                        </SessionDialog>
                      )}
                      {hasUngrouped && (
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
                      {t("Search library")}
                    </label>
                    <input
                      id="library-search"
                      type="search"
                      placeholder={t("Search sessions")}
                      value={libraryQuery}
                      onChange={(event) => setLibraryQuery(event.target.value)}
                    />
                    <SessionSort value={librarySort} onChange={setLibrarySort} />
                    <button
                      type="button"
                      className="secondary libraryFilterButton"
                      aria-label={t("Filters")}
                      aria-description={
                        hasSessionFilters
                          ? `${t("Active filters")}: ${sessionFilterCount}`
                          : undefined
                      }
                      title={t("Filters")}
                      aria-expanded={libraryFiltersOpen}
                      aria-controls="session-filters"
                      onClick={() => setLibraryFiltersOpen(!libraryFiltersOpen)}
                    >
                      <ActionIcon name="filter" />
                      <FilterCount count={sessionFilterCount} />
                    </button>
                    {coach && (
                      <SessionTrash
                        api={api}
                        disabled={busy || loading}
                        onBusyChange={setBusy}
                        onRestored={sessionRestored}
                      />
                    )}
                    {hasLibrary && createSession}
                  </div>
                  {libraryFiltersOpen && (
                    <div className="sessionFilters" id="session-filters">
                      <label>
                        {t("Season")}
                        <SessionSelect
                          value={seasonFilter}
                          onChange={(e) => setSeasonFilter(e.target.value)}
                        >
                          <option value="">{t("All seasons")}</option>
                          {seasonOptions.map((season) => (
                            <option key={season.id}>{season.name}</option>
                          ))}
                        </SessionSelect>
                      </label>
                      <SegmentedChoice
                        label={t("Session type")}
                        options={[{ value: "", label: "All types" }, ...sessionTypes]}
                        value={typeFilter}
                        onChange={setTypeFilter}
                      />
                      <div className="sessionFilterExtras">
                        {tagSuggestions.length > 0 && (
                          <div className="sessionFilterTags">
                            <span>{t("Tags")}</span>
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
                            </div>
                          </div>
                        )}
                        <p className="sessionSortHint">
                          {t("Set your default order in")}{" "}
                          <a
                            href="/profile?tab=preferences"
                            onClick={(event) => {
                              if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
                                return;
                              event.preventDefault();
                              openProfile(true);
                            }}
                          >
                            {t("Profile")} → {t("Preferences")}
                          </a>
                        </p>
                        {hasSessionFilters && entries.length > 0 && (
                          <button
                            type="button"
                            className="secondary labelledTool"
                            onClick={clearSessionFilters}
                          >
                            <ActionIcon name="reset" /> {t("Clear filters")}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {loading && hasLibrary && (
                    <p role="status" className="srOnly">
                      {t("Loading library…")}
                    </p>
                  )}
                  {loading && !hasLibrary ? (
                    <LoadingState label={t("Loading library…")} />
                  ) : (
                    <nav className="gameList" aria-label={t("Sessions")}>
                      {entries.map((item, index) => {
                        const week = item.week ?? null;
                        const season = sortByWeek ? seasonByGame.get(item.id) : undefined;
                        const previous = entries[index - 1];
                        const startsSeason =
                          season && (!previous || season !== seasonByGame.get(previous.id));
                        const startsWeek = startsSeason || week !== (previous?.week ?? null);
                        const weekId = season && `${season.id}-week-${week ?? "none"}`;
                        const issues = sessionIssues.get(item.id);
                        const teams = matchupName(item) || item.opponent;
                        const kindLabel = sessionTypes.find(
                          (t) => t.value === item.session_type,
                        )?.label;
                        const row = (
                          <div
                            className={
                              sortByWeek && !item.id
                                ? "gameListEntry standaloneUploads"
                                : "gameListEntry"
                            }
                          >
                            <button
                              type="button"
                              className="gameRow"
                              aria-describedby={season ? `${season.id} ${weekId}` : undefined}
                              disabled={busy}
                              onClick={() => selectGame(item.id)}
                            >
                              <span className="gameGlyph" aria-hidden="true">
                                <ControlIcon name="play" />
                              </span>
                              <span className="gameRowTitle">
                                <strong>
                                  {sessionHints.has(item.id) && sessionHints.get(item.id) + " · "}
                                  {item.title}
                                </strong>
                                <small>
                                  {item.played_on
                                    ? sessionDate(item.played_on, locale)
                                    : item.id
                                      ? t("Date not set")
                                      : t("Assign to a session")}
                                  {!sortByWeek &&
                                    week != null &&
                                    sessionHints.get(item.id) !== `${t("Week")} ${week}` && (
                                      <>
                                        {" "}
                                        ·{" "}
                                        <span className="gameRowWeek">
                                          {t("Week")} {week}
                                        </span>
                                      </>
                                    )}
                                  {teams && teams !== item.title ? ` · ${teams}` : ""}
                                </small>
                                {issues && (
                                  <small className="gameRowStatus">
                                    {issues.failed > 0 && (
                                      <span>
                                        {locale === "de"
                                          ? `${issues.failed} fehlgeschlagen`
                                          : `${issues.failed} failed`}
                                      </span>
                                    )}
                                    {issues.pending > 0 && (
                                      <span>
                                        {locale === "de"
                                          ? `${issues.pending} in Bearbeitung`
                                          : `${issues.pending} processing`}
                                      </span>
                                    )}
                                  </small>
                                )}
                              </span>
                              {item.id && kindLabel && (
                                <span className="gameRowKind">
                                  {t(kindLabel as TranslationKey)}
                                </span>
                              )}
                              <span aria-hidden="true" className="gameRowEnd">
                                {coach && item.id ? null : "›"}
                              </span>
                            </button>
                            {coach && item.id && (
                              <IconButton
                                label={t("Edit session details")}
                                className="gameRowEdit"
                                aria-description={sessionNames.get(item.id)}
                                aria-haspopup="dialog"
                                aria-expanded={librarySession?.id === item.id}
                                disabled={busy || loading}
                                onClick={(event) => {
                                  sessionOpener.current = event.currentTarget;
                                  setLibraryEditor({ id: item.id });
                                }}
                              >
                                <ActionIcon name="rename" />
                              </IconButton>
                            )}
                          </div>
                        );
                        return (
                          <Fragment key={item.id || "ungrouped"}>
                            {startsSeason && (
                              <h2 className="gameSeasonHeading" id={season.id}>
                                {season.name || t("No season")}
                              </h2>
                            )}
                            {weekId && startsWeek && (
                              <h3 className="gameWeekHeading" id={weekId}>
                                {week == null ? t("No week") : `${t("Week")} ${week}`}
                              </h3>
                            )}
                            {row}
                          </Fragment>
                        );
                      })}
                      {!entries.length &&
                        !error &&
                        (hasLibrary ? (
                          <EmptyState
                            icon="search"
                            title={t("No sessions match your search or filters.")}
                          >
                            <button
                              type="button"
                              className="secondary"
                              onClick={clearSessionFilters}
                            >
                              <ActionIcon name="reset" /> {t("Clear filters")}
                            </button>
                          </EmptyState>
                        ) : (
                          <EmptyState
                            title={t("No sessions yet.")}
                            hint={t(
                              coach
                                ? "Create a session to add your first clips."
                                : "Your team’s sessions will appear here.",
                            )}
                          >
                            {createSession}
                          </EmptyState>
                        ))}
                    </nav>
                  )}
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <header className="watchHeader">
              <div className="watchHeaderTitle">
                <div className="watchTitleLine">
                  {gameKind && (
                    <span className="watchKindBadge">{t(gameKind as TranslationKey)}</span>
                  )}
                  <h1>{game?.title || t(gameId ? "Session unavailable" : "Ungrouped uploads")}</h1>
                  {sessionSummary && (
                    <p className="watchSessionSummary" title={sessionSummary}>
                      {sessionSummary}
                    </p>
                  )}
                </div>
              </div>
              <div className="watchHeaderActions">
                {compact && editSession}
                {canUpload && (plays.length > 0 || !!report || missingSession) && (
                  <button
                    className="secondary uploadIconButton"
                    disabled={!api || loading || busy || missingSession}
                    aria-label={t("Add clips")}
                    title={t("Add clips")}
                    aria-controls="add-plays-panel"
                    onClick={() => setShowUpload(true)}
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
                    <span className="toolLabel">{t("Add clips")}</span>
                  </button>
                )}
                <button
                  className="secondary uploadIconButton"
                  disabled={busy}
                  onClick={showLibrary}
                  aria-label={t("← Library")}
                  title={t("← Library")}
                >
                  <ActionIcon name="back" />
                </button>
              </div>
            </header>
            {(!compact || !currentFilm) && sessionNavigation}
            {coach && editingGame && game && (
              <SessionDialog
                title={t("Edit session")}
                busy={busy}
                returnFocus={sessionOpener.current}
                fallbackFocusId="library-search"
                onClose={() => setEditingGame(false)}
              >
                <SessionForm
                  key={game.id}
                  api={api}
                  onCancel={() => setEditingGame(false)}
                  session={game}
                  trash={trashOptions(game)}
                  transfer={
                    identity.mode === "accounts" &&
                    identity.team_id &&
                    (identity.role === "manager" || identity.is_maintainer || activeClub?.is_admin)
                      ? {
                          sessionHint: sessionHints.get(game.id),
                          source: {
                            id: identity.team_id,
                            name: identity.team_name || t("Team library"),
                          },
                          blocked: sessionBlocked(game.id, plays),
                          onComplete: (action, destination) => {
                            if (action === "move") removeSession(game.id);
                            else setEditingGame(false);
                            setMessage(
                              t(action === "move" ? "Session moved" : "Session copied") +
                                " · " +
                                destination.name,
                            );
                          },
                        }
                      : undefined
                  }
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
            {canUpload && !missingSession && (
              <section
                id="add-plays-panel"
                className="libraryDetails watchUpload"
                hidden={!showUpload}
                aria-labelledby="add-plays-heading"
              >
                <h2 id="add-plays-heading" className="srOnly">
                  {sessionNames.get(gameId) || t("Ungrouped uploads")}
                </h2>
                <UploadPlays
                  key={uploadKey}
                  storageKey={uploadKey}
                  api={api}
                  gameId={gameId}
                  onPendingChange={setPendingUploads}
                  onClose={() => setShowUpload(false)}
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
            {loading && !plays.length ? (
              <LoadingState label={t("Loading clips…")} kind="watch" />
            ) : missingSession ? (
              <div className="empty">
                <strong>{t("Session unavailable.")}</strong>
                <p>
                  {t("This session may have been removed or may not be available to your team.")}
                </p>
                <button className="secondary" onClick={showLibrary}>
                  {t("Return to library")}
                </button>
              </div>
            ) : !plays.length ? (
              (report ??
              (!showUpload && (
                <EmptyState
                  title={t(
                    canUpload
                      ? "No clips yet. Add clips to start watching."
                      : "No clips in this session yet.",
                  )}
                >
                  {canUpload ? (
                    <button
                      type="button"
                      className="primary"
                      aria-controls="add-plays-panel"
                      disabled={!api || busy}
                      onClick={() => setShowUpload(true)}
                    >
                      <ActionIcon name="add" /> {t("Add clips")}
                    </button>
                  ) : (
                    <button type="button" className="secondary" onClick={showLibrary}>
                      <ActionIcon name="back" /> {t("Return to library")}
                    </button>
                  )}
                </EmptyState>
              )))
            ) : plays.every((film) => film.status === "deleting") ? (
              (report ?? <EmptyState title={t("All clips are pending deletion.")} />)
            ) : (
              <>
                {currentFilm && showPlayer && (
                  <div className={`reviewWorkspace${wideView ? " wideVideoView" : ""}`}>
                    <section className="cinemaPlayer" aria-label={t("Selected play")}>
                      {currentFilm.status === "ready" ||
                      currentFilm.status === "original" ||
                      watchingPreview ? (
                        <FilmReview
                          api={api}
                          film={currentFilm}
                          preview={watchingPreview}
                          previewError={previewFailed === currentFilm.id}
                          preparePreview={
                            coach && !busy ? () => void retry(currentFilm, true) : undefined
                          }
                          retryProcessing={coach ? () => void retry(currentFilm) : undefined}
                          processingCheck={processingCheck}
                          onQuality={(usePreview) => {
                            choosePreview(usePreview ? currentFilm.id : undefined);
                            failPreview(undefined);
                          }}
                          onPreviewError={() => {
                            failPreview(currentFilm.id);
                            choosePreview(undefined);
                          }}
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
                          onToggleWideView={() => setManualWide(!wideView)}
                          canNext={canNext}
                          canPrevious={canPrevious}
                          canEdit={coach}
                          drawingAuthor={
                            identity ? memberLabel(identity.username, identity.user_id) : ""
                          }
                          autoPlay={playIntent}
                          playRequest={playRequest}
                          onFinished={nextPlay}
                          playNumber={currentIndex + 1}
                          totalPlays={visiblePlays.length}
                          forReview={markedForReview(currentFilm)}
                          reviewDisabled={busy}
                          onToggleReview={
                            canEditStats ? () => toggleReview(currentFilm) : undefined
                          }
                          onNext={nextPlay}
                          onPrevious={previousPlay}
                        />
                      ) : (
                        <>
                          <div className="processingPlayer" role="status">
                            <h2>{clipName(currentFilm)}</h2>
                            <p>
                              {currentFilm.status === "failed"
                                ? t(
                                    "Full-quality processing failed. Check the original file and free space.",
                                  )
                                : currentFilm.status === "deleting"
                                  ? t("Permanently deleting this play and its video files…")
                                  : currentFilm.status === "processing"
                                    ? t("Preparing this play for playback…")
                                    : t("Waiting for video processing…")}
                            </p>
                            <ConversionProgress film={currentFilm} />
                            {currentFilm.status !== "deleting" &&
                              (previewFailed === currentFilm.id ||
                                currentFilm.preview_status === "failed") && (
                                <p>
                                  {t(
                                    currentFilm.status === "failed"
                                      ? "Preview unavailable."
                                      : "Preview unavailable. Normal playback is still preparing.",
                                  )}
                                </p>
                              )}
                            {canWatchPreview && (
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => {
                                  failPreview(undefined);
                                  choosePreview(currentFilm.id);
                                }}
                              >
                                {t(
                                  previewFailed === currentFilm.id
                                    ? "Retry preview"
                                    : "Watch mobile preview",
                                )}
                              </button>
                            )}
                            {canWatchPreview && previewFailed === currentFilm.id && coach && (
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy}
                                onClick={() => void retry(currentFilm, true)}
                              >
                                {t("Rebuild missing preview")}
                              </button>
                            )}
                            {currentFilm.status === "failed" &&
                              !canWatchPreview &&
                              (currentFilm.preview_status === "queued" ||
                              currentFilm.preview_status === "processing" ? (
                                <p>{t("Preparing mobile preview…")}</p>
                              ) : (
                                coach && (
                                  <>
                                    {currentFilm.preview_status === "skipped" && (
                                      <p>
                                        {t("Preview skipped. Check clip length and free space.")}
                                      </p>
                                    )}
                                    <button
                                      type="button"
                                      className="secondary"
                                      disabled={busy}
                                      onClick={() => void retry(currentFilm, true)}
                                    >
                                      {t(
                                        currentFilm.preview_status
                                          ? "Retry preview"
                                          : "Prepare mobile preview",
                                      )}
                                    </button>
                                  </>
                                )
                              ))}
                            {playIntent &&
                              currentFilm.status !== "failed" &&
                              currentFilm.status !== "deleting" && (
                                <p>{t("The sequence will continue when this play is ready.")}</p>
                              )}
                            {processingCheck}
                            {currentFilm.status === "failed" && coach && (
                              <button
                                className="secondary"
                                disabled={busy}
                                onClick={() => retry(currentFilm)}
                              >
                                {t("Retry processing")}
                              </button>
                            )}
                            {currentFilm.status === "failed" && !coach && (
                              <p>
                                {t("Ask your coach to retry processing, or select the next play.")}
                              </p>
                            )}
                          </div>
                          {transport}
                        </>
                      )}
                    </section>
                    {compact && sessionNavigation}
                    <div
                      className="reviewDetails"
                      hidden={compact && reviewView !== "data" && reviewView !== "comments"}
                    >
                      {currentFilm.status !== "deleting" && (
                        <PlayMetadata
                          readOnlyDiscussion={!!identity.staff_access}
                          key={JSON.stringify([ownerKey, currentFilm.id])}
                          commentDrafts={commentDrafts}
                          commentLabel={[sessionNames.get(gameId), clipName(currentFilm)]
                            .filter(Boolean)
                            .join(" · ")}
                          deletingFilms={deletingFilms}
                          api={api}
                          film={currentFilm}
                          films={films}
                          focusedEntry={focusedEntry}
                          compactPanel={
                            compact ? (reviewView === "comments" ? "comments" : "data") : undefined
                          }
                          canEdit={canEditStats}
                          canManageOptions={coach}
                          disabled={busy || resettingFilmId === currentFilm.id}
                          resetBlocked={remoteSavingFilmId === currentFilm.id}
                          remoteSaveFailed={remoteSaveFailedFilmId === currentFilm.id}
                          onSavingChange={(active, failed) => {
                            trackPlayWrite(currentFilm.id, active);
                            entryChannel.current?.postMessage({
                              type: "saving",
                              filmId: currentFilm.id,
                              active,
                              failed,
                            });
                          }}
                          onResetPendingChange={(active) => {
                            trackPlayWrite(currentFilm.id, active);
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
                            const pair = entryPairId || crypto.randomUUID();
                            const url = new URL(window.location.href);
                            url.searchParams.set("play", currentFilm.id);
                            url.searchParams.delete("view");
                            url.searchParams.delete("group");
                            url.searchParams.set("entry", "play");
                            url.searchParams.set("entryPair", pair);
                            const popup = window.open(
                              url.toString(),
                              "filmhub-play-entry",
                              "popup,width=520,height=820",
                            );
                            if (!popup)
                              setMessage(
                                t(
                                  "The entry window was blocked. Allow popups for Film Hub and try again.",
                                ),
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
                                if (accountPath()) {
                                  // The popup can close while the room is hidden under an account page.
                                  const origin = new URL(accountOrigin(), current.origin);
                                  origin.searchParams.delete("entryPair");
                                  profileOrigin.current = origin.pathname + origin.search;
                                  window.history.replaceState(
                                    {
                                      ...window.history.state,
                                      filmhubProfile: profileOrigin.current,
                                    },
                                    "",
                                  );
                                  return;
                                }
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
                  </div>
                )}
                {report}
                <section
                  hidden={!showClips}
                  className="clipBrowser"
                  aria-label={t("Session clips")}
                >
                  <SessionClipFilters
                    films={plays}
                    fields={clipFields}
                    custom={customFilters}
                    setCustom={setCustomFilters}
                    setFields={setClipFields}
                    exact={exactClipFields}
                    setExact={setExactClipFields}
                    group={filterGroup}
                    setGroup={setFilterGroup}
                    searchKey={clipSearchKey}
                    terms={clipTerms}
                    onTerms={setClipTerms}
                    tag={clipTag}
                    onTag={setClipTag}
                    stat={statFilter ? statDisplay(statFilter) : ""}
                    onRemoveStat={() => setStatFilter(null)}
                    onClear={clearClipFilters}
                    resultCount={visiblePlays.length}
                  >
                    {currentFilm && <AddToPlaylist compact films={[currentFilm]} />}
                    <ColumnPicker
                      columns={optionalColumns}
                      visible={visibleColumns}
                      label={columnName}
                      desk={desk}
                      wide={wideView}
                      onWide={setManualWide}
                      onChange={(next) => {
                        setPickedColumns(next);
                        setSortColumn(null);
                      }}
                    />
                  </SessionClipFilters>
                  <div
                    ref={reelRef}
                    hidden={!visiblePlays.length}
                    className="playListScroll"
                    tabIndex={0}
                    role="region"
                    aria-label={t("Session clips in playback order")}
                  >
                    <table className="clipMetadataTable">
                      <thead>
                        <tr>
                          {["Play", ...visibleColumns, ...(coach ? ["Actions"] : [])].map(
                            (label) => (
                              <th
                                scope="col"
                                key={label}
                                aria-label={columnName(label)}
                                aria-sort={
                                  sortColumn?.label === label
                                    ? sortColumn.direction === "asc"
                                      ? "ascending"
                                      : "descending"
                                    : undefined
                                }
                              >
                                {label === "Actions" ? (
                                  t("Actions")
                                ) : (
                                  <button
                                    type="button"
                                    className="columnSort"
                                    aria-label={`${t("Sort by")} ${columnName(label)}`}
                                    onClick={() =>
                                      setSortColumn((current) => ({
                                        label,
                                        direction:
                                          current?.label === label && current.direction === "asc"
                                            ? "desc"
                                            : "asc",
                                      }))
                                    }
                                  >
                                    {columnName(label)}
                                    <span className="columnSortIndicator" aria-hidden="true">
                                      {sortColumn?.label === label &&
                                        (sortColumn.direction === "asc" ? "↑" : "↓")}
                                    </span>
                                  </button>
                                )}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {displayedPlays.map(({ film, index }) => (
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
                                {canEditStats ? (
                                  <button
                                    className="secondary reviewStar"
                                    aria-pressed={markedForReview(film)}
                                    aria-label={`${t(markedForReview(film) ? "Remove from review" : "Mark for review")}: ${clipName(film)}`}
                                    title={t("Mark for team review")}
                                    disabled={busy || film.status === "deleting"}
                                    onClick={() => toggleReview(film)}
                                  >
                                    <ActionIcon name="star" />
                                  </button>
                                ) : (
                                  markedForReview(film) && (
                                    <span
                                      className="reviewFlag"
                                      role="img"
                                      aria-label={t("Marked for team review")}
                                      title={t("Marked for team review")}
                                    >
                                      <ActionIcon name="star" />
                                    </span>
                                  )
                                )}
                                <button
                                  className="playListSelect"
                                  aria-current={currentFilm?.id === film.id ? "true" : undefined}
                                  aria-label={`${terms.singular} ${index + 1}: ${film.title}`}
                                  aria-describedby={
                                    drafts[film.id] ? `draft-${film.id}` : undefined
                                  }
                                  disabled={film.status === "deleting"}
                                  onClick={() => selectPlay(film.id)}
                                >
                                  <span className="playListNumber">
                                    {currentFilm?.id === film.id && <ControlIcon name="play" />}
                                    {index + 1}
                                  </span>
                                  <strong>{film.title}</strong>
                                  <span className="draftMarker">
                                    {drafts[film.id] && (
                                      <span
                                        id={`draft-${film.id}`}
                                        className="draftDot"
                                        aria-label={t("Unsaved changes")}
                                        title={t("Unsaved changes")}
                                      >
                                        ●
                                      </span>
                                    )}
                                  </span>
                                </button>
                              </div>
                              {film.status !== "ready" && film.status !== "original" && (
                                <span className={`statusLabel status-${film.status}`}>
                                  {t(film.status)}
                                </span>
                              )}
                              <ConversionProgress film={film} />
                            </th>
                            {visibleColumns.map((key) => {
                              const text = displayValue(film, key);
                              if (key === "Tags")
                                return (
                                  <td key={key}>
                                    <div className="playListTags">
                                      {film.tags.length
                                        ? film.tags.map((tag) => <span key={tag}>{tag}</span>)
                                        : "—"}
                                    </div>
                                  </td>
                                );
                              return (
                                <td
                                  key={key}
                                  className={key === "Comment" ? "playListComment" : undefined}
                                >
                                  {key === "Pass outcome" && text
                                    ? t(text as TranslationKey)
                                    : text || "—"}
                                </td>
                              );
                            })}
                            {coach && (
                              <td>
                                <button
                                  className="secondary clipOptions"
                                  disabled={busy || film.status === "deleting"}
                                  aria-label={
                                    locale === "de"
                                      ? `${clipName(film)} verwalten`
                                      : `Manage ${clipName(film)}`
                                  }
                                  title={t("Video actions")}
                                  onClick={() => setActionFilmId(film.id)}
                                >
                                  <ActionIcon name="more" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </div>
      {playbookMounted && (
        <div
          hidden={
            !!accountPage ||
            screen !== "library" ||
            libraryTab !== "playbook" ||
            (identity?.mode === "accounts" && !identity.team_id)
          }
        >
          <PlaybookManager
            api={api}
            canEdit={coach}
            onBusyChange={setPlaybookBusy}
            onDirtyChange={setPlaybookDirty}
          />
        </div>
      )}
      {showVideos && (
        <div
          role="tabpanel"
          id="library-panel-videos"
          aria-labelledby="library-tab-videos"
          hidden={
            !!accountPage ||
            screen !== "library" ||
            libraryTab !== "videos" ||
            (identity?.mode === "accounts" && !identity.team_id)
          }
        >
          <VideoManager
            api={api}
            films={films}
            games={games}
            busy={busy}
            loading={loading}
            onSessions={returnToSessions}
            onRetry={refreshLibrary}
            error={error}
            message={message}
            onBusyChange={setBusy}
            onChanged={assignedPlays}
            onDeleted={(film) => {
              updateDraft(film.id);
              updateDrawingDraft(film.id);
              assignedPlays([film]);
            }}
            onDelete={(film) => void deletePlay(film)}
          />
        </div>
      )}
    </main>
  );
  return (
    <WorkspaceContext.Provider value={workspace}>
      <FieldContext.Provider value={fieldCatalog}>
        <DeskContext.Provider value={desk}>
          <RosterProvider
            api={api}
            user={identity?.mode === "accounts" ? identity.user_id : null}
            leaveRoom={leaveTeam}
            coach={coach}
            owner={identity?.role && !uploadOnly && !accountPage && !switching ? ownerKey : null}
            films={films}
            games={games}
            update={assignedPlays}
            reload={() => load()}
          >
            <LearningRoom
              library={screen === "library" && libraryTab === "games"}
              enabled={
                !!identity?.role && !uploadOnly && !switching && !focusedEntry && !accountPage
              }
              account={
                identity?.mode === "accounts" &&
                identity.user_id &&
                identity.team_id &&
                !identity.staff_access
                  ? { owner: identity.user_id, team_id: identity.team_id }
                  : undefined
              }
              edit={canEditStats}
            >
              <TeachingRoom
                owner={ownerKey}
                api={api}
                films={films}
                games={games}
                enabled={
                  !!identity?.role &&
                  !identity.staff_access &&
                  !accountPage &&
                  !focusedEntry &&
                  !switching
                }
                edit={coach}
                accounts={identity?.mode === "accounts"}
                openSession={selectGame}
                refreshSources={load}
              >
                {room}
              </TeachingRoom>
            </LearningRoom>
          </RosterProvider>
        </DeskContext.Provider>
      </FieldContext.Provider>
    </WorkspaceContext.Provider>
  );
}
