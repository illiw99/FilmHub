"use client";
import { useCustomChips } from "../studio/fields";
import { useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import ActionIcon from "../../components/action-icon";
import { useLocale } from "../../lib/locale";
import { ActiveFilters, useFieldChips } from "./active-filters";
import ClipSearch from "./clip-search";
import { FilterCount, PlayFilters } from "./play-filters";
import "./session-review.css";

type Props = Omit<ComponentProps<typeof PlayFilters>, "children" | "library"> & {
  searchKey: number;
  terms: string[];
  onTerms: (terms: string[]) => void;
  tag: string;
  onTag: (tag: string) => void;
  stat: string;
  onRemoveStat: () => void;
  onClear: () => void;
  resultCount: number;
  children: ReactNode;
};

export default function SessionClipFilters({
  searchKey,
  terms,
  onTerms,
  tag,
  onTag,
  stat,
  onRemoveStat,
  onClear,
  resultCount,
  children,
  ...play
}: Props) {
  const { t, locale } = useLocale();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const chips = useFieldChips(play.fields, (field) => {
    play.setFields((current) => ({ ...current, [field]: "" }));
    play.setExact((current) => current.filter((key) => key !== field));
  });
  chips.push(...useCustomChips(play.custom, play.setCustom));
  for (const term of terms) {
    chips.push({
      key: "search:" + term,
      label: t("Search") + ": " + term,
      remove: () => onTerms(terms.filter((item) => item !== term)),
    });
  }
  if (tag) chips.push({ key: "tag", label: t("Tag") + ": " + tag, remove: () => onTag("") });
  if (stat) chips.push({ key: "stat", label: stat, remove: onRemoveStat });
  const tags = expanded
    ? [
        ...new Set(
          play.films
            .flatMap((film) => film.tags)
            .concat(tag)
            .filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b))
    : [];

  return (
    <section className="clipFilterRegister sessionClipFilters" aria-label={t("Clip filters")}>
      <div className="libraryFilterBar sessionClipBar">
        <ClipSearch
          films={play.films}
          key={searchKey}
          terms={terms}
          fields={play.fields}
          tag={tag}
          onSelect={({ field, value }) => {
            if (field === "search") onTerms([...terms, value]);
            else if (field === "tag") onTag(value);
            else {
              play.setFields((current) => ({ ...current, [field]: value }));
              play.setExact((current) => [...current.filter((item) => item !== field), field]);
            }
          }}
        />
        <button
          ref={filterButton}
          type="button"
          className="secondary libraryFilterToggle"
          aria-label={t("Filters")}
          title={t("Filters")}
          aria-expanded={expanded}
          aria-controls={id}
          aria-description={chips.length ? t("Active filters") + ": " + chips.length : undefined}
          onClick={() => setExpanded(!expanded)}
        >
          <ActionIcon name="tune" />
          <span>{t("Filters")}</span>
          <FilterCount count={chips.length} />
        </button>
        <div className="sessionColumnTools">
          {children}
          <span
            className="libraryResultCount"
            role="status"
            style={{ width: `${2 * String(play.films.length).length + 1}ch` }}
          >
            <span aria-hidden="true">
              {resultCount}/{play.films.length}
            </span>
            <span className="srOnly">
              {locale === "de"
                ? `${resultCount} von ${play.films.length} Clips angezeigt.`
                : `Showing ${resultCount} of ${play.films.length} clips.`}
            </span>
          </span>
        </div>
      </div>
      <ActiveFilters
        noResults={resultCount === 0 ? t("No clips match your search or filters.") : undefined}
        active={chips}
        clear={onClear}
        filterButton={filterButton}
      />
      <div
        className="sessionFilterPanel"
        id={id}
        hidden={!expanded}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          if (
            event.target instanceof Element &&
            event.target.matches('[role="combobox"][aria-expanded="true"]')
          )
            return;
          event.preventDefault();
          setExpanded(false);
          filterButton.current?.focus({ preventScroll: true });
        }}
      >
        {expanded && (
          <PlayFilters {...play}>
            <label>
              {t("Tag")}
              <select
                aria-label={t("Tag")}
                value={tag}
                onChange={(event) => onTag(event.target.value)}
              >
                <option value="">{t("All tags")}</option>
                {tags.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </PlayFilters>
        )}
      </div>
    </section>
  );
}
