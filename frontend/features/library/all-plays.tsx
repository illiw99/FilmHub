"use client";
import { AddToPlaylist } from "../studio/teaching";
import type { PersonalDesk } from "../studio/private-desk";
import { PrivateFilters } from "../studio/private-controls";
import { useWorkspace } from "../studio/workspaces";
import { FieldManager, useFields, matchesCustom } from "../studio/fields";
import { useExportCheck } from "../studio/access";
import { exportPlays } from "../studio/csv";
import { EmptyState, LoadingState } from "../../components/content-state";
import { useEffect, useMemo, useRef, useState, type RefObject, type ReactNode } from "react";
import type { WorkbookGroup } from "./film-navigation";
import ScoutSheet, { type ScoutDraftStore } from "./scout-sheet";
import { usePlaylistPosition } from "./use-playlist-position";
import FilmReview, { ControlIcon, ShortcutHelp } from "../film/film-review";
import { matchesPlay } from "./play-filters";
import type { Film, Game } from "../../lib/types";
import { useClipNames, useSessionLabels } from "./session-labels";
import { useLocale } from "../../lib/locale";
import LibraryFilters, { type LibraryPlayFilters } from "./library-filters";

export default function AllPlays({
  desk,
  scoped,
  breakdown,
  setBreakdown,
  workbookGroup,
  onGroup,
  films,
  api,
  games,
  filters: f,
  setFilters,
  loading,
  error,
  onSessions,
  onRetry,
  onOpen,
  selectedId,
  setSelectedId,
  canEditStats,
  draftStore,
  onUpdated,
  playlistPosition,
  ownerKey,
  teamKey,
  canEdit,
}: {
  desk?: PersonalDesk;
  scoped: boolean;
  breakdown: boolean;
  setBreakdown: (active: boolean) => void;
  workbookGroup: WorkbookGroup;
  onGroup: (group: WorkbookGroup) => void;
  films: Film[];
  api: string;
  games: Game[];
  filters: LibraryPlayFilters;
  setFilters: React.Dispatch<React.SetStateAction<LibraryPlayFilters>>;
  loading: boolean;
  error: string;
  onSessions: () => void;
  onRetry: () => void;
  onOpen: (film: Film) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  canEditStats: boolean;
  draftStore: ScoutDraftStore;
  onUpdated: (films: Film[]) => void;
  playlistPosition: RefObject<number>;
  ownerKey: string;
  teamKey: string;
  canEdit: boolean;
}) {
  const { t } = useLocale();
  const authorize = useExportCheck(api);
  const { tools } = useWorkspace();
  const { fields, ready, profileFor, terms } = useFields();
  const [mediaErrorId, setMediaErrorId] = useState<string | null>(null);
  const [playIntent, setPlayIntent] = useState(false);
  const [playRequest, setPlayRequest] = useState(0);
  useEffect(() => {
    if (breakdown) setPlayIntent(false);
  }, [breakdown]);
  const { names: sessionNames } = useSessionLabels(games);
  const clipName = useClipNames(films, terms.singular);
  const gamesById = useMemo(() => new Map(games.map((game) => [game.id, game])), [games]);
  const hasClips = films.some((film) => film.status !== "deleting");
  const visible = films.filter((film) => {
    const game = gamesById.get(film.game_id || "");
    return (
      film.status !== "deleting" &&
      matchesPlay(film, f.query, f.fields, f.exact, profileFor(film.game_id)) &&
      matchesCustom(film, f.custom_fields) &&
      (!f.sessions.length || f.sessions.includes(film.game_id || "")) &&
      (!f.type || game?.session_type === f.type) &&
      (!f.season || game?.season === f.season) &&
      f.sessionTags.every((tag) => game?.tags.includes(tag)) &&
      f.playTags.every((tag) => film.tags.includes(tag))
    );
  });
  const selected = visible.find((film) => film.id === selectedId) || visible[0];
  const selectedIndex = selected ? visible.findIndex((film) => film.id === selected.id) : -1;
  const list = useRef<HTMLUListElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  usePlaylistPosition(
    list,
    active,
    breakdown ? undefined : selected?.id,
    selectedIndex,
    playlistPosition,
  );
  useEffect(() => {
    if ((selected?.id || null) !== selectedId) {
      setSelectedId(selected?.id || null);
      setPlayIntent(false);
      setMediaErrorId(null);
    }
  }, [selected?.id, selectedId, setSelectedId]);
  function choose(film: Film, autoplay: boolean) {
    setMediaErrorId(null);
    setPlayIntent(autoplay);
    setSelectedId(film.id);
    setPlayRequest((value) => value + 1);
  }
  function move(offset: number, autoplay = true) {
    const film = visible[selectedIndex + offset];
    if (film) choose(film, autoplay);
    else setPlayIntent(false);
  }
  const positionLabel = terms.position(selectedIndex + 1, visible.length);
  const previewAvailable =
    selected &&
    (selected.status === "original" || selected.status === "ready") &&
    mediaErrorId !== selected.id;
  const playerHeader = (toggle?: ReactNode) =>
    selected && (
      <div className="sectionTitle allPlaysHeader">
        <h3>
          <span>{sessionNames.get(selected.game_id || "") || t("Ungrouped")}</span>
          {" · "}
          {clipName(selected)}
        </h3>
        <div className="playTitleMeta">
          <AddToPlaylist compact films={[selected]} />
          {toggle}
          <small className="playPosition" aria-label={positionLabel} title={positionLabel}>
            {selectedIndex + 1} / {visible.length}
          </small>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              if (list.current) playlistPosition.current = list.current.scrollTop;
              onOpen(selected);
            }}
          >
            {t("Open in session")}
          </button>
          {previewAvailable && <ShortcutHelp />}
        </div>
      </div>
    );
  return (
    <section className="allPlays">
      <LibraryFilters
        scoped={scoped}
        films={films}
        games={games}
        filters={f}
        setFilters={setFilters}
        api={api}
        ownerKey={ownerKey}
        teamKey={teamKey}
        canEdit={canEdit}
        resultCount={loading && !hasClips ? null : visible.length}
        breakdown={breakdown}
        onToggleBreakdown={() => {
          if (list.current) playlistPosition.current = list.current.scrollTop;
          setPlayIntent(false);
          setBreakdown(!breakdown);
        }}
      />
      <div className="studioTools">
        {desk && <PrivateFilters desk={desk} value={f} apply={setFilters} />}
        {canEdit && <FieldManager />}
        {tools.includes("export") && (
          <button
            type="button"
            className="secondary"
            disabled={!visible.length || !ready || loading || authorize.busy}
            onClick={() =>
              void authorize.run(visible, () => exportPlays(visible, fields, profileFor))
            }
          >
            {t("Export clips as CSV")}
          </button>
        )}
        {tools.includes("export") && authorize.error && <p role="alert">{authorize.error}</p>}
      </div>
      {error && (
        <div role="alert" className="notice error">
          {error}{" "}
          <button type="button" disabled={loading} className="secondary" onClick={onRetry}>
            {t("Refresh library")}
          </button>
        </div>
      )}
      {loading && hasClips && (
        <p role="status" className="srOnly">
          {t("Loading plays…")}
        </p>
      )}
      {loading && !hasClips ? (
        <LoadingState label={t("Loading plays…")} kind="watch" />
      ) : !hasClips && !error ? (
        <EmptyState
          title={t("No clips yet.")}
          hint={t(
            canEdit && tools.includes("upload")
              ? "Open a session to add clips."
              : "Your team’s clips will appear here.",
          )}
        >
          <button type="button" className="secondary" onClick={onSessions}>
            {t("Back to Sessions")}
          </button>
        </EmptyState>
      ) : !visible.length ? null : breakdown ? (
        <ScoutSheet
          workbookGroup={workbookGroup}
          onGroup={onGroup}
          films={visible}
          allFilms={films}
          games={games}
          api={api}
          canEdit={canEditStats}
          canUpload={canEdit && tools.includes("upload")}
          draftStore={draftStore}
          onUpdated={onUpdated}
          onSelect={(id) => {
            const item = visible.find((film) => film.id === id);
            if (!item) return;
            choose(item, false);
            setBreakdown(false);
            requestAnimationFrame(() => active.current?.focus({ preventScroll: true }));
          }}
        />
      ) : (
        <div className="allPlaysWorkspace">
          <section className="cinemaPlayer allPlaysViewer" aria-label={t("Selected play")}>
            {selected && (
              <>
                {!previewAvailable ? (
                  <>
                    {playerHeader()}
                    <div className="allPlaysUnavailable">
                      <p role="status">{t("Preview unavailable.")}</p>
                      <div className="allPlaysTransport">
                        <button
                          type="button"
                          className="secondary"
                          disabled={selectedIndex <= 0}
                          onClick={() => move(-1)}
                          aria-label={terms.previous}
                          title={terms.previous}
                        >
                          <ControlIcon name="previous" />
                        </button>
                        {mediaErrorId === selected.id && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => choose(selected, false)}
                          >
                            {t("Retry playback")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary"
                          disabled={selectedIndex >= visible.length - 1}
                          onClick={() => move(1)}
                          aria-label={terms.next}
                          title={terms.next}
                        >
                          <ControlIcon name="next" />
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <FilmReview
                    playRequest={playRequest}
                    api={api}
                    film={selected}
                    focusMode
                    playerHeader={playerHeader}
                    canPrevious={selectedIndex > 0}
                    canNext={selectedIndex < visible.length - 1}
                    autoPlay={playIntent && selected.id === selectedId}
                    onPrevious={() => move(-1)}
                    onNext={() => move(1)}
                    onFinished={() => move(1)}
                    onPlaybackError={() => {
                      setPlayIntent(false);
                      setMediaErrorId(selected.id);
                    }}
                  />
                )}
              </>
            )}
          </section>
          <ul
            ref={list}
            onScroll={(event) => {
              playlistPosition.current = event.currentTarget.scrollTop;
            }}
            className="allPlaysList"
            aria-label={t("Clips")}
          >
            {visible.map((film) => {
              return (
                <li key={film.id}>
                  <button
                    type="button"
                    className="secondary"
                    aria-pressed={selected?.id === film.id}
                    ref={selected?.id === film.id ? active : undefined}
                    aria-current={selected?.id === film.id ? "true" : undefined}
                    onClick={() => choose(film, false)}
                  >
                    <strong>{clipName(film)}</strong>
                    <span>
                      {sessionNames.get(film.game_id || "") || t("Ungrouped")} · {t(film.status)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
