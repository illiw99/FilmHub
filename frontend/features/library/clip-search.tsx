"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useFields } from "../studio/fields";
import { normalizeName } from "../studio/templates";
import { useLocale } from "../../lib/locale";
import type { Film } from "../../lib/types";
import { fieldLabel } from "./active-filters";
import { filterGroups, filterValue, type FilterField } from "./play-filters";

type Suggestion = { field: FilterField | "tag" | "search"; value: string; label: string };
type Props = {
  films: Film[];
  terms: string[];
  fields: Partial<Record<FilterField, string>>;
  tag: string;
  onSelect: (option: Suggestion) => void;
};

function sessionOptions(films: Film[], t: ReturnType<typeof useLocale>["t"], football: boolean) {
  const options: Suggestion[] = [];
  const clips = films.filter((film) => film.status !== "deleting");
  for (const [field, label] of Object.values(filterGroups).flat()) {
    // Comments are searchable as text, not discrete values to suggest.
    if (!football && field !== "review") continue;
    if (field === "comment" || field === "defense_note") continue;
    const values = new Set(clips.map((film) => filterValue(film, field)));
    for (const value of values) {
      if (value) options.push({ field, value, label: fieldLabel(field, label, value, t) });
    }
  }
  for (const value of new Set(clips.flatMap((film) => film.tags))) {
    // The General "For review" filter already represents this tag, in any casing.
    if (value && value.toLowerCase() !== "review")
      options.push({ field: "tag", value, label: t("Tag") + ": " + value });
  }
  return options;
}

function suggestions(
  options: Suggestion[],
  query: string,
  { tag, fields, terms }: Props,
  search: string,
) {
  const value = query.trim();
  const text = normalizeName(value);
  let duplicate = terms.some((term) => normalizeName(term) === text);
  const general: Suggestion = { field: "search", value, label: search + ": " + value };
  const exact: Suggestion[] = [];
  const prefix: Suggestion[] = [];
  const partial: Suggestion[] = [];
  for (const option of options) {
    const raw = normalizeName(option.value);
    const label = normalizeName(option.label);
    const match = raw === text || label === text || label.endsWith(": " + text);
    const current =
      option.field === "tag" ? tag : option.field !== "search" && fields[option.field];
    if (current) {
      if (match && current === option.value) duplicate = true;
      continue;
    }
    if (match) exact.push(option);
    else if (raw.startsWith(text)) prefix.push(option);
    else if (raw.includes(text) || label.includes(text)) partial.push(option);
  }
  // Enter narrows to a field only for a unique exact hit. A partial or ambiguous
  // search keeps its current meaning unless the user chooses a specific value.
  if (!duplicate) exact.splice(exact.length === 1 ? 1 : 0, 0, general);
  // A repeated term has no default action. Keep other fields available for
  // explicit selection, even if they happen to have the very same value.
  return { choices: [...exact, ...prefix, ...partial].slice(0, 7), duplicate };
}

export default function ClipSearch(props: Props) {
  const { films, onSelect } = props;
  // Draft text only drives suggestions; the player sees committed filters only.
  const [query, setQuery] = useState("");
  const { t } = useLocale();
  const {
    profile: { football },
    terms,
  } = useFields();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState<number | null>(null);
  const searching = !!query.trim();
  const options = useMemo(
    () => (searching ? sessionOptions(films, t, football) : []),
    [searching, films, t, football],
  );
  const { choices, duplicate } = searching
    ? suggestions(options, query, props, t("Search"))
    : { choices: [], duplicate: false };
  const expanded = open && choices.length > 0;
  const active = index !== null && index < choices.length ? index : duplicate ? -1 : 0;

  // The search bar often sits just under a tall player. Use the visible
  // viewport, including the space taken by a phone's on-screen keyboard.
  useLayoutEffect(() => {
    const control = input.current;
    const menu = list.current;
    if (!expanded || !control || !menu) return;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = control.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const above = rect.top - top - 12;
      const below = top + (viewport?.height ?? window.innerHeight) - rect.bottom - 12;
      const opensAbove = below < menu.scrollHeight && above > below;
      menu.classList.toggle("opensAbove", opensAbove);
      menu.style.maxHeight = Math.max(0, opensAbove ? above : below) + "px";
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [expanded, query, choices.length]);

  useLayoutEffect(() => {
    const menu = list.current;
    const option = menu?.children[active];
    if (!menu || !(option instanceof HTMLElement)) return;
    // Do not scroll the page or the player when navigating suggestions.
    const bottom = option.offsetTop + option.offsetHeight;
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (bottom > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = bottom - menu.clientHeight;
  }, [expanded, query, active]);

  function select(choice: Suggestion) {
    onSelect(choice);
    setQuery("");
    setOpen(false);
    setIndex(null);
    input.current?.focus({ preventScroll: true });
  }

  return (
    <div className="allPlaysSearch">
      <ActionIcon name="search" />
      <input
        ref={input}
        id="clip-search"
        type="search"
        role="combobox"
        aria-label={t("Search clips")}
        aria-description={
          duplicate ? t("Filter already applied") : t("Press Enter to add a filter")
        }
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-activedescendant={expanded && active >= 0 ? id + "-" + active : undefined}
        autoComplete="off"
        placeholder={t("Search clips")}
        title={football ? t("Search plays, calls, tags or comments") : terms.search}
        value={query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setIndex(null);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setIndex(null);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === "Escape" && expanded) {
            event.preventDefault();
            setOpen(false);
            setIndex(null);
          } else if (event.key === "Enter" && query.trim()) {
            event.preventDefault();
            if (choices[active]) select(choices[active]);
            else setQuery(""); // Already applied.
          } else if (query.trim() && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setOpen(true);
            if (!choices.length) return;
            const current = expanded ? active : -1;
            setIndex(
              event.key === "ArrowDown"
                ? (current + 1) % choices.length
                : current <= 0
                  ? choices.length - 1
                  : current - 1,
            );
          }
        }}
      />
      {expanded && (
        <div
          ref={list}
          className="clipSearchSuggestions"
          role="listbox"
          id={id}
          aria-label={t("Filter suggestions")}
        >
          {choices.map((choice, i) => (
            <div
              key={choice.field + ":" + choice.value}
              role="option"
              id={id + "-" + i}
              aria-selected={i === active}
              title={choice.label}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(choice)}
            >
              <span>{choice.label}</span>
              {i === active && <kbd aria-hidden="true">↵</kbd>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
