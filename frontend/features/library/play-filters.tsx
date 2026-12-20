"use client";

import { useId, type ReactNode } from "react";
import ActionIcon from "../../components/action-icon";
import SegmentedChoice, { playChoices, isPlayChoice } from "../../components/segmented-choice";

import SearchableChoice from "../../components/searchable-choice";
import type { Film, ScoutData } from "../../lib/types";
import { useLocale, type TranslationKey } from "../../lib/locale";

type PlayGroup = "General" | "Offense" | "Defense";
export type LibraryGroup = "Sessions" | "Tags";

export type FilterField =
  | "review"
  | "down"
  | "distance"
  | "formation"
  | "offense_call"
  | "result"
  | "comment"
  | keyof ScoutData;
export const filterGroups: Record<PlayGroup, [FilterField, TranslationKey][]> = {
  General: [
    ["situation", "Situation"],
    ["unit", "O/D"],
    ["down", "Down"],
    ["distance", "Distance"],
    ["line_to_gain", "Distance to"],
    ["review", "For review"],
  ],
  Offense: [
    ["formation", "Formation"],
    ["motion", "Motion"],
    ["side", "Strong side"],
    ["offense_call", "Play"],
    ["modifier", "Add"],
    ["result", "Result"],
    ["quarterback", "Quarterback"],
    ["receiver", "Receiver"],
    ["position", "Position"],
    ["comment", "Offense comment"],
  ],
  Defense: [
    ["alignment", "Alignment"],
    ["blitz", "Blitz"],
    ["assignment", "Assignment"],
    ["defense_note", "Defense comment"],
  ],
};
export function markedForReview(film: Film) {
  return film.tags.some((tag) => tag.toLowerCase() === "review");
}

export function filterValue(film: Film, field: FilterField): string {
  if (field === "review") return markedForReview(film) ? "Review" : "";
  if (field === "down" || field === "distance")
    return film[field] === null ? "" : String(film[field]);
  if (
    field === "formation" ||
    field === "offense_call" ||
    field === "result" ||
    field === "comment"
  )
    return film[field];
  return film.scout?.[field] ?? "";
}
export function matchesPlay(
  film: Film,
  query: string | readonly string[],
  fields: Partial<Record<FilterField, string>>,
  exact: FilterField[],
) {
  const terms = typeof query === "string" ? [query] : query;
  const search = [
    film.title,
    film.down === 0 ? "PAT" : film.down,
    film.distance,
    film.formation,
    film.offense_call,
    film.defense_call,
    film.result,
    ...Object.values(film.scout || {}),
    ...film.tags,
    film.comment,
  ]
    .join(" ")
    .toLowerCase();
  return (
    terms.every((term) => search.includes(term.toLowerCase())) &&
    Object.entries(fields).every(([key, value]) => {
      if (!value) return true;
      const field = key as FilterField;
      const actual = filterValue(film, field);
      return field === "comment" || field === "defense_note"
        ? actual.toLowerCase().includes(value.toLowerCase())
        : exact.includes(field) || ["down", "unit", "line_to_gain", "side"].includes(field)
          ? actual === value
          : actual.toLowerCase().includes(value.toLowerCase());
    })
  );
}

// Buttons expose the full count in their accessible name or description.
export function FilterCount({ count, tab = false }: { count: number; tab?: boolean }) {
  if (!count) return null;
  return (
    <span
      className={tab ? "filterCount" : "libraryFilterCount"}
      aria-hidden="true"
      title={String(count)}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function PlayFilters({
  films,
  fields,
  setFields,
  setExact,
  group,
  setGroup,
  library,
  children,
}: {
  films: Film[];
  fields: Partial<Record<FilterField, string>>;
  setFields: React.Dispatch<React.SetStateAction<Partial<Record<FilterField, string>>>>;
  exact: FilterField[];
  setExact: React.Dispatch<React.SetStateAction<FilterField[]>>;
  group: PlayGroup;
  setGroup: (group: PlayGroup) => void;
  library?: {
    group: LibraryGroup | null;
    setGroup: (group: LibraryGroup | null) => void;
    counts: Record<LibraryGroup, number>;
    content: ReactNode;
  };
  children?: ReactNode;
}) {
  const { t } = useLocale();
  const id = useId();
  const active = library?.group ?? group;
  const tabs: (PlayGroup | LibraryGroup)[] = ["General", "Offense", "Defense"];
  if (library) tabs.push("Sessions", "Tags");

  function selectTab(name: PlayGroup | LibraryGroup) {
    if (name === "Sessions" || name === "Tags") library?.setGroup(name);
    else {
      library?.setGroup(null);
      setGroup(name);
    }
  }

  return (
    <>
      <div className="playLogHeader">
        <div className="playLogTabs" role="tablist" aria-label={t("Clip filter sections")}>
          {tabs.map((name, index) => {
            const count =
              name === "Sessions" || name === "Tags"
                ? (library?.counts[name] ?? 0)
                : filterGroups[name].filter(([field]) => fields[field]).length;
            return (
              <button
                type="button"
                key={name}
                id={`${id}-${name}`}
                role="tab"
                aria-label={count ? `${t(name)} (${count})` : undefined}
                aria-selected={active === name}
                aria-controls={id}
                tabIndex={active === name ? 0 : -1}
                onClick={() => selectTab(name)}
                onKeyDown={(event) => {
                  let next;
                  switch (event.key) {
                    case "ArrowLeft":
                      next = (index + tabs.length - 1) % tabs.length;
                      break;
                    case "ArrowRight":
                      next = (index + 1) % tabs.length;
                      break;
                    case "Home":
                      next = 0;
                      break;
                    case "End":
                      next = tabs.length - 1;
                      break;
                    default:
                      return;
                  }
                  event.preventDefault();
                  selectTab(tabs[next]);
                  document.getElementById(`${id}-${tabs[next]}`)?.focus();
                }}
              >
                <span className="filterTabLabel">
                  {t(name)}
                  <FilterCount count={count} tab />
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div
        id={id}
        role="tabpanel"
        aria-labelledby={`${id}-${active}`}
        className={library?.group ? "allPlaysFilters" : "playMetadataFields"}
      >
        {library?.group ? (
          library.content
        ) : (
          <>
            {filterGroups[group].map(([field, label]) => {
              const change = (next: string) => {
                setExact((current) => current.filter((item) => item !== field));
                setFields((current) => ({ ...current, [field]: next }));
              };
              if (field === "review")
                return (
                  <button
                    key={field}
                    type="button"
                    className="secondary reviewFilter"
                    aria-pressed={!!fields.review}
                    onClick={() => change(fields.review ? "" : "Review")}
                  >
                    <ActionIcon name="star" /> {t("For review")}
                  </button>
                );
              const options = [
                ...new Set(
                  films
                    .filter((film) => film.status !== "deleting")
                    .map((film) => filterValue(film, field))
                    .filter(Boolean),
                ),
              ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
              if (isPlayChoice(field))
                return (
                  <SegmentedChoice
                    key={field}
                    label={t(label)}
                    options={playChoices[field]}
                    value={fields[field] ?? ""}
                    onChange={change}
                    historical={options}
                    className={`filterChoice-${field}`}
                  />
                );
              if (field !== "comment" && field !== "defense_note")
                return (
                  <SearchableChoice
                    key={field}
                    label={t(label)}
                    value={fields[field] ?? ""}
                    options={options}
                    onChange={change}
                    onSelect={(next) => {
                      setFields((current) => ({ ...current, [field]: next }));
                      setExact((current) => [...current.filter((item) => item !== field), field]);
                    }}
                  />
                );
              return (
                <label key={field}>
                  {t(label)}
                  <input
                    type="search"
                    value={fields[field] ?? ""}
                    onChange={(event) => change(event.target.value)}
                  />
                </label>
              );
            })}
            {children}
          </>
        )}
      </div>
    </>
  );
}
