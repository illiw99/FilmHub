"use client";

import ActionIcon from "../../components/action-icon";
import SegmentedChoice, { playChoices, isPlayChoice } from "../../components/segmented-choice";

import SearchableChoice from "../../components/searchable-choice";
import type { Film, ScoutData } from "../../lib/types";
import { useLocale, type TranslationKey } from "../../lib/locale";

export type FilterField =
  | "review"
  | "down"
  | "distance"
  | "formation"
  | "offense_call"
  | "result"
  | "comment"
  | keyof ScoutData;
export const filterGroups: Record<"General" | "Offense" | "Defense", [FilterField, string][]> = {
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
  query: string,
  fields: Partial<Record<FilterField, string>>,
  exact: FilterField[],
) {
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
    search.includes(query.toLowerCase()) &&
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

export function PlayFilters({
  films,
  fields,
  setFields,
  setExact,
  group,
  setGroup,
  children,
}: {
  films: Film[];
  fields: Partial<Record<FilterField, string>>;
  setFields: React.Dispatch<React.SetStateAction<Partial<Record<FilterField, string>>>>;
  exact: FilterField[];
  setExact: React.Dispatch<React.SetStateAction<FilterField[]>>;
  group: keyof typeof filterGroups;
  setGroup: React.Dispatch<React.SetStateAction<keyof typeof filterGroups>>;
  children?: React.ReactNode;
}) {
  const { t } = useLocale();
  return (
    <>
      <div className="playLogHeader">
        <div className="playLogTabs" role="tablist" aria-label={t("Clip filter sections")}>
          {(Object.keys(filterGroups) as (keyof typeof filterGroups)[]).map((name) => (
            <button
              type="button"
              key={name}
              role="tab"
              aria-selected={group === name}
              onClick={() => setGroup(name)}
            >
              {t(name)}
              <span className="filterCount">
                {filterGroups[name].filter(([field]) => fields[field]).length
                  ? ` (${filterGroups[name].filter(([field]) => fields[field]).length})`
                  : ""}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="playMetadataFields">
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
                label={t(label as TranslationKey)}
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
                label={t(label as TranslationKey)}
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
              {t(label as TranslationKey)}
              <input
                type="search"
                value={fields[field] ?? ""}
                onChange={(event) => change(event.target.value)}
              />
            </label>
          );
        })}
        {children}
      </div>
    </>
  );
}
