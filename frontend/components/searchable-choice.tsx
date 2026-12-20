"use client";
import ActionIcon from "./action-icon";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../lib/locale";

export default function SearchableChoice({
  label,
  name,
  value,
  options,
  onChange,
  onCreate,
  onSelect,
  onRemove,
  removableOptions,
}: {
  label: string;
  name?: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  onCreate?: (value: string) => void;
  onSelect?: (value: string, viaEnter: boolean) => void;
  onRemove?: (value: string) => void;
  removableOptions?: string[];
}) {
  const { t, locale } = useLocale();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const controlRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(true);
  const query = value.toLowerCase();
  const rank = (option: string) =>
    option.toLowerCase() === query ? 0 : option.toLowerCase().startsWith(query) ? 1 : 2;
  const matches = options
    .filter((option) => showAll || option.toLowerCase().includes(query))
    .map((option, index) => ({ option, index }))
    .sort((a, b) =>
      showAll ? a.index - b.index : rank(a.option) - rank(b.option) || a.index - b.index,
    )
    .map(({ option }) => option);
  const highlighted =
    active !== null && matches.includes(active)
      ? matches.indexOf(active)
      : !showAll && query && matches.length
        ? 0
        : -1;
  useEffect(() => {
    if (open && highlighted >= 0)
      document.getElementById(`${id}-${highlighted}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, highlighted, id]);
  useEffect(() => {
    if (!open) return;
    function closeOnOutsidePointerDown(event: PointerEvent) {
      if (controlRef.current && !controlRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActive(null);
      }
    }
    document.addEventListener("pointerdown", closeOnOutsidePointerDown, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointerDown, true);
  }, [open]);
  function select(option: string, viaEnter = false) {
    if (onSelect) onSelect(option, viaEnter);
    else onChange(option);
    setOpen(false);
    setActive(null);
  }
  return (
    <div className="searchableChoice">
      <label htmlFor={`${id}-input`}>{label}</label>
      <span
        className="searchableChoiceControl"
        ref={controlRef}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setOpen(false);
            setActive(null);
          }
        }}
      >
        <input
          ref={inputRef}
          id={`${id}-input`}
          name={name}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && highlighted >= 0 ? `${id}-${highlighted}` : undefined}
          autoComplete="off"
          maxLength={120}
          value={value}
          onFocus={() => {
            setShowAll(true);
            setOpen(true);
          }}
          onClick={() => {
            setShowAll(true);
            setOpen(true);
          }}
          onChange={(event) => {
            setShowAll(false);
            onChange(event.target.value);
            setOpen(true);
            setActive(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              const index = matches.length
                ? event.key === "ArrowDown"
                  ? (highlighted + 1) % matches.length
                  : highlighted <= 0
                    ? matches.length - 1
                    : highlighted - 1
                : -1;
              setActive(index >= 0 ? matches[index] : null);
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (open && highlighted >= 0 && matches[highlighted])
                select(matches[highlighted], true);
              else {
                setOpen(false);
                if (
                  value.trim() &&
                  !options.some((option) => option.toLowerCase() === value.trim().toLowerCase())
                )
                  onCreate?.(value);
              }
            } else if (event.key === "Escape") {
              setOpen(false);
              setActive(null);
            }
          }}
        />
        <button
          type="button"
          aria-label={locale === "de" ? `${label}: Optionen anzeigen` : `Show ${label} choices`}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            setShowAll(true);
            setOpen(!open);
            setActive(null);
          }}
        >
          ▾
        </button>
        {open && (
          <span
            className="searchableChoiceList"
            role="listbox"
            id={`${id}-list`}
            aria-label={locale === "de" ? `${label}: Optionen` : `${label} choices`}
          >
            {matches.map((option, index) => (
              <span className="searchableChoiceRow" key={option}>
                <span
                  role="option"
                  id={`${id}-${index}`}
                  aria-selected={index === highlighted}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(option)}
                >
                  {option}
                </span>
                {onRemove && removableOptions?.includes(option) && (
                  <button
                    type="button"
                    className="searchableChoiceRemove"
                    data-confirm-focus={`${id}-input`}
                    onMouseDown={(event) => event.preventDefault()}
                    title={`${t("Delete")} ${option}`}
                    aria-label={`${t("Delete")} ${option}`}
                    onClick={() => onRemove(option)}
                  >
                    <ActionIcon name="close" />
                  </button>
                )}
              </span>
            ))}
            {!matches.length && (
              <span className="searchableChoiceEmpty">{t("No matching choices")}</span>
            )}
          </span>
        )}
      </span>
    </div>
  );
}
