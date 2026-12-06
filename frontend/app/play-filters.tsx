"use client";

import SearchableChoice from "./searchable-choice";
import type { Film, ScoutData } from "./types";
import { useLocale, type TranslationKey } from "./locale";

export type FilterField =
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
  ],
  Offense: [
    ["formation", "Formation"],
    ["motion", "Motion"],
    ["side", "Strong side"],
    ["offense_call", "Play"],
    ["modifier", "Add"],
    ["result", "Result"],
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
export function filterValue(film: Film, field: FilterField): string {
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
          const options = [
            ...new Set(
              films
                .filter((film) => film.status !== "deleting")
                .map((film) => filterValue(film, field))
                .filter(Boolean),
            ),
          ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          if (field === "down")
            return (
              <div key={field} className="playToggleField downToggle">
                <span>{t("Down")}</span>
                <div role="group" aria-label={t("Down")} className="playToggle">
                  {(["1st", "2nd", "3rd", "4th", "PAT"] as const).map((label, index) => {
                    const value = index === 4 ? "0" : String(index + 1);
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={fields.down === value}
                        onClick={() => change(fields.down === value ? "" : value)}
                      >
                        {label === "PAT" ? label : t(label)}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          if (!["down", "unit", "line_to_gain", "side", "comment", "defense_note"].includes(field))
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
              {field === "comment" || field === "defense_note" ? (
                <input
                  type="search"
                  aria-label={t(label as TranslationKey)}
                  value={fields[field] ?? ""}
                  onChange={(event) => change(event.target.value)}
                />
              ) : (
                <select
                  aria-label={t(label as TranslationKey)}
                  value={fields[field] ?? ""}
                  onChange={(event) => change(event.target.value)}
                >
                  <option value="">{t("All")}</option>
                  {options.map((option) => (
                    <option key={option} value={option}>
                      {field === "unit" && option === "O"
                        ? "Offense"
                        : field === "unit" && option === "D"
                          ? "Defense"
                          : field === "line_to_gain" && option === "FD"
                            ? t("First down")
                            : field === "line_to_gain" && option === "GL"
                              ? t("Goal")
                              : option}
                    </option>
                  ))}
                </select>
              )}
            </label>
          );
        })}
        {children}
      </div>
    </>
  );
}
