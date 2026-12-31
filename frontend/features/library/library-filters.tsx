"use client";
import { useWorkspace } from "../studio/workspaces";
import { useFields, useCustomChips, type CustomValues } from "../studio/fields";
import { useId, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import SegmentedChoice from "../../components/segmented-choice";
import SessionSelect from "../../components/session-select";
import { IconButton } from "../../components/ui";
import { useSessionLabels, matchesSessionDate } from "./session-labels";
import { useLocale } from "../../lib/locale";
import type { Film, Game } from "../../lib/types";
import {
  FilterCount,
  PlayFilters,
  filterGroups,
  type FilterField,
  type LibraryGroup,
} from "./play-filters";
import { matchupName, matchesSessionWeek, sessionTypes } from "./session-form";
import SavedViews from "./saved-views";
import { useFieldChips, ActiveFilters } from "./active-filters";

export type LibraryPlayFilters = {
  query: string;
  custom_fields: CustomValues;
  fields: Partial<Record<FilterField, string>>;
  exact: FilterField[];
  group: keyof typeof filterGroups;
  sessions: string[];
  type: string;
  season: string;
  sessionTags: string[];
  playTags: string[];
};
export const emptyLibraryPlayFilters = (): LibraryPlayFilters => ({
  query: "",
  custom_fields: {},
  fields: {},
  exact: [],
  group: "General",
  sessions: [],
  type: "",
  season: "",
  sessionTags: [],
  playTags: [],
});

type Props = {
  scoped: boolean;
  films: Film[];
  games: Game[];
  filters: LibraryPlayFilters;
  setFilters: React.Dispatch<React.SetStateAction<LibraryPlayFilters>>;
  api: string;
  ownerKey: string;
  teamKey: string;
  canEdit: boolean;
  resultCount: number | null;
  breakdown: boolean;
  onToggleBreakdown: () => void;
};

export default function LibraryFilters({
  scoped,
  films,
  games,
  filters: f,
  setFilters,
  api,
  ownerKey,
  teamKey,
  canEdit,
  resultCount,
  breakdown,
  onToggleBreakdown,
}: Props) {
  const { terms } = useFields();
  const { tools } = useWorkspace();
  const { t, locale } = useLocale();
  const id = useId();
  const [panel, setPanel] = useState<"filters" | "saved" | null>(null);
  const [scope, setScope] = useState<LibraryGroup | null>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const savedButton = useRef<HTMLButtonElement>(null);
  const sessionSearchInput = useRef<HTMLInputElement>(null);
  const [sessionSearch, setSessionSearch] = useState("");
  const set = <K extends keyof LibraryPlayFilters>(
    key: K,
    value: React.SetStateAction<LibraryPlayFilters[K]>,
  ) =>
    setFilters((current) => ({
      ...current,
      [key]:
        typeof value === "function"
          ? (value as (previous: LibraryPlayFilters[K]) => LibraryPlayFilters[K])(current[key])
          : value,
    }));
  const toggle = (key: "sessions" | "sessionTags" | "playTags", value: string) =>
    set(key, (current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  const { names: sessionNames, hints: sessionHints } = useSessionLabels(games);
  const sessionQuery = sessionSearch.trim().toLocaleLowerCase();
  const matchingGames = games.filter(
    (game) =>
      matchesSessionWeek(game.week, sessionQuery) ||
      matchesSessionDate(game.played_on, sessionQuery, locale) ||
      sessionNames.get(game.id)?.toLowerCase().includes(sessionQuery) ||
      `${game.title} ${matchupName(game)}`.toLocaleLowerCase().includes(sessionQuery),
  );
  const showUngrouped =
    films.some((film) => !film.game_id) &&
    t("Ungrouped").toLocaleLowerCase().includes(sessionQuery);
  const matchCount = matchingGames.length + Number(showUngrouped);

  const active = useFieldChips(f.fields, (field) =>
    setFilters((current) => ({
      ...current,
      fields: { ...current.fields, [field]: "" },
      exact: current.exact.filter((item) => item !== field),
    })),
  );
  active.push(...useCustomChips(f.custom_fields, (values) => set("custom_fields", values)));
  for (const session of f.sessions) {
    const name = session
      ? (sessionNames.get(session) ?? `${t("Missing session")}: ${session}`)
      : t("Ungrouped");
    active.push({
      key: "session:" + session,
      label: `${t("Sessions")}: ${name}`,
      remove: () => toggle("sessions", session),
    });
  }
  if (f.season)
    active.push({
      key: "season",
      label: `${t("Season")}: ${f.season}`,
      remove: () => set("season", ""),
    });
  if (f.type) {
    const label = sessionTypes.find((item) => item.value === f.type)?.label;
    active.push({
      key: "type",
      label: `${t("Session type")}: ${label && label !== "PAT" ? t(label) : f.type}`,
      remove: () => set("type", ""),
    });
  }
  for (const key of ["sessionTags", "playTags"] as const) {
    for (const tag of f[key])
      active.push({
        key: key + ":" + tag,
        label: `${t(key === "sessionTags" ? "Session tags" : "Play tags")}: ${tag}`,
        remove: () => toggle(key, tag),
      });
  }
  const sessionCount = f.sessions.length + Number(!!f.type) + Number(!!f.season);
  const tagCount = f.sessionTags.length + f.playTags.length;

  function clear() {
    setFilters(emptyLibraryPlayFilters());
    setScope(null);
    setSessionSearch("");
  }

  return (
    <section
      className="clipFilterRegister"
      aria-label={t("All play filters")}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !panel || event.defaultPrevented) return;
        if (
          event.target instanceof Element &&
          event.target.matches('[role="combobox"][aria-expanded="true"]')
        )
          return;
        event.preventDefault();
        (panel === "filters" ? filterButton : savedButton).current?.focus();
        setPanel(null);
      }}
    >
      <div className="libraryFilterBar">
        <label className="allPlaysSearch">
          <ActionIcon name="search" />
          <input
            type="search"
            aria-label={terms.search}
            value={f.query}
            onChange={(event) => set("query", event.target.value)}
            placeholder={terms.search}
            title={t("Search plays, calls, tags or comments")}
          />
        </label>
        <button
          type="button"
          ref={filterButton}
          className="secondary libraryFilterToggle"
          aria-label={t("Filters")}
          aria-description={active.length ? `${t("Active filters")}: ${active.length}` : undefined}
          title={t("Filters")}
          aria-expanded={panel === "filters"}
          aria-controls={id + "-filters"}
          onClick={() => setPanel(panel === "filters" ? null : "filters")}
        >
          <ActionIcon name="tune" />
          <span>{t("Filters")}</span>
          <FilterCount count={active.length} />
        </button>
        {!scoped && (
          <button
            type="button"
            ref={savedButton}
            className="secondary librarySavedToggle"
            aria-label={t("Filter presets")}
            title={t("Filter presets")}
            aria-expanded={panel === "saved"}
            aria-controls={id + "-saved"}
            onClick={() => setPanel(panel === "saved" ? null : "saved")}
          >
            <ActionIcon name="bookmark" />
            <span>{t("Filter presets")}</span>
          </button>
        )}
        {tools.includes("breakdown") && (
          <button
            type="button"
            className="secondary libraryBreakdownToggle"
            aria-pressed={breakdown}
            aria-label={t("Breakdown")}
            title={t("Breakdown")}
            onClick={onToggleBreakdown}
          >
            <ActionIcon name="breakdown" />
            <span>{t("Breakdown")}</span>
          </button>
        )}
        <span className="libraryResultCount" role="status">
          {resultCount !== null &&
            `${resultCount} ${resultCount === 1 ? (locale === "de" ? "Clip" : "clip") : locale === "de" ? "Clips" : "clips"}`}
        </span>
      </div>
      <ActiveFilters
        noResults={
          resultCount === 0 && films.some((film) => film.status !== "deleting")
            ? t("No plays match your filters.")
            : undefined
        }
        active={active}
        query={f.query}
        clear={clear}
        filterButton={filterButton}
      />
      <div hidden={panel !== "saved"} id={id + "-saved"} className="libraryFilterPanel">
        <SavedViews
          api={api}
          ownerKey={ownerKey}
          active={panel === "saved"}
          teamKey={teamKey}
          canEdit={canEdit}
          filters={f}
          onRestore={(filters) => {
            // Saved v1 views predate the optional season filter.
            setFilters({
              ...filters,
              custom_fields: filters.custom_fields ?? {},
              season: typeof filters.season === "string" ? filters.season : "",
            });
            setSessionSearch("");
            setScope(null);
          }}
        />
      </div>
      <div hidden={panel !== "filters"} id={id + "-filters"} className="libraryFilterPanel">
        {panel === "filters" && (
          <PlayFilters
            films={films}
            fields={f.fields}
            custom={f.custom_fields}
            setCustom={(values) => set("custom_fields", values)}
            setFields={(value) => set("fields", value)}
            exact={f.exact}
            setExact={(value) => set("exact", value)}
            group={f.group}
            setGroup={(value) => set("group", value)}
            library={{
              group: scope,
              setGroup: setScope,
              counts: { Sessions: sessionCount, Tags: tagCount },
              content:
                scope === "Sessions" ? (
                  <>
                    <div className="librarySessionDetails">
                      <label>
                        {t("Season")}
                        <SessionSelect
                          value={f.season}
                          onChange={(event) => set("season", event.target.value)}
                        >
                          <option value="">{t("All seasons")}</option>
                          {[
                            ...new Set(
                              [...games.map((game) => game.season), f.season].filter(Boolean),
                            ),
                          ]
                            .sort()
                            .map((season) => (
                              <option key={season}>{season}</option>
                            ))}
                        </SessionSelect>
                      </label>
                      <fieldset>
                        <legend>{t("Session type")}</legend>
                        <SegmentedChoice
                          label={t("Session type")}
                          showLabel={false}
                          options={[{ value: "", label: "All types" }, ...sessionTypes]}
                          value={f.type}
                          onChange={(next) => set("type", next)}
                        />
                      </fieldset>
                    </div>
                    <fieldset>
                      <legend>{t("Sessions")}</legend>
                      <div className="allPlaysFilterChoices">
                        {matchingGames.map((game) => (
                          <label key={game.id}>
                            <input
                              type="checkbox"
                              checked={f.sessions.includes(game.id)}
                              onChange={() => toggle("sessions", game.id)}
                            />{" "}
                            {sessionNames.get(game.id)}
                            {game.week != null &&
                            sessionHints.get(game.id) !== `${t("Week")} ${game.week}`
                              ? ` · ${t("Week")} ${game.week}`
                              : ""}
                          </label>
                        ))}
                        {f.sessions
                          .filter((id) => id && !sessionNames.has(id))
                          .map((id) => (
                            <label key={id}>
                              <input
                                type="checkbox"
                                checked
                                onChange={() => toggle("sessions", id)}
                              />{" "}
                              {t("Missing session")}: {id}
                            </label>
                          ))}
                        {(showUngrouped || f.sessions.includes("")) && (
                          <label>
                            <input
                              type="checkbox"
                              checked={f.sessions.includes("")}
                              onChange={() => toggle("sessions", "")}
                            />{" "}
                            {t("Ungrouped")}
                          </label>
                        )}
                      </div>
                      <label className="srOnly" htmlFor="find-session">
                        {t("Find session")}
                      </label>
                      <div className="sessionSearch">
                        <ActionIcon name="search" />
                        <input
                          id="find-session"
                          placeholder={t("Find session")}
                          ref={sessionSearchInput}
                          type="search"
                          value={sessionSearch}
                          onChange={(event) => setSessionSearch(event.target.value)}
                        />
                        {sessionSearch && (
                          <IconButton
                            label={t("Clear session search")}
                            onClick={() => {
                              setSessionSearch("");
                              sessionSearchInput.current?.focus();
                            }}
                          >
                            <ActionIcon name="close" />
                          </IconButton>
                        )}
                      </div>
                      <p className="sessionSearchCount" role="status">
                        {matchCount
                          ? locale === "de"
                            ? `${matchCount} passende ${matchCount === 1 ? "Einheit" : "Einheiten"}`
                            : `${matchCount} matching ${matchCount === 1 ? "session" : "sessions"}`
                          : t("No sessions match.")}
                      </p>
                    </fieldset>
                  </>
                ) : scope === "Tags" ? (
                  (["sessionTags", "playTags"] as const).map((key) => {
                    const options =
                      key === "sessionTags"
                        ? games.flatMap((game) => game.tags)
                        : films.flatMap((film) => film.tags);
                    const tags = [...new Set([...options, ...f[key]])].sort();
                    return (
                      <fieldset key={key}>
                        <legend>{t(key === "sessionTags" ? "Session tags" : "Play tags")}</legend>
                        <div className="allPlaysFilterChoices">
                          {tags.map((tag) => (
                            <label key={tag}>
                              <input
                                type="checkbox"
                                checked={f[key].includes(tag)}
                                onChange={() => toggle(key, tag)}
                              />
                              {tag}
                            </label>
                          ))}
                          {!tags.length && <small>{t("No tags yet")}</small>}
                        </div>
                      </fieldset>
                    );
                  })
                ) : null,
            }}
          />
        )}
      </div>
    </section>
  );
}
