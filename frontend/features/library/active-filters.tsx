"use client";
import { EmptyState } from "../../components/content-state";
import type { RefObject } from "react";
import ActionIcon from "../../components/action-icon";
import { isPlayChoice, playChoices } from "../../components/segmented-choice";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { filterGroups, type FilterField } from "./play-filters";
type Chip = { key: string; label: string; remove: () => void };
export function fieldLabel(
  field: FilterField,
  label: TranslationKey,
  value: string,
  t: ReturnType<typeof useLocale>["t"],
) {
  if (field === "review") return t(label);
  const choice = isPlayChoice(field)
    ? playChoices[field].find((item) => item.value === value)
    : null;
  const text = choice ? (choice.label === "PAT" ? choice.label : t(choice.label)) : value;
  return `${t(label)}: ${text}`;
}

export function useFieldChips(
  fields: Partial<Record<FilterField, string>>,
  remove: (field: FilterField) => void,
) {
  const { t } = useLocale();
  const active: Chip[] = [];
  for (const [field, label] of Object.values(filterGroups).flat()) {
    const value = fields[field];
    if (!value) continue;
    active.push({
      key: field,
      label: fieldLabel(field, label, value, t),
      remove: () => remove(field),
    });
  }
  return active;
}
export function ActiveFilters({
  active,
  query,
  clear,
  filterButton,
  noResults,
}: {
  noResults?: string;
  active: Chip[];
  query?: string;
  clear: () => void;
  filterButton: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useLocale();
  if (!active.length && !query) return null;
  const reset = (
    <button
      type="button"
      aria-label={t("Clear filters")}
      title={t("Clear filters")}
      className={noResults ? "secondary" : "allPlaysClear labelledTool"}
      onClick={() => {
        clear();
        filterButton.current?.focus({ preventScroll: true });
      }}
    >
      <ActionIcon name="reset" />
      <span>{t("Clear filters")}</span>
    </button>
  );
  return (
    <>
      {(!noResults || active.length > 0) && (
        <div className="libraryActiveFilters" role="group" aria-label={t("Active filters")}>
          <div className="libraryChips">
            {active.map((chip) => (
              <button
                type="button"
                key={chip.key}
                className="libraryFilterChip"
                aria-label={`${t("Remove filter")}: ${chip.label}`}
                title={chip.label}
                onClick={() => {
                  chip.remove();
                  filterButton.current?.focus({ preventScroll: true });
                }}
              >
                <span>{chip.label}</span>
                <ActionIcon name="close" />
              </button>
            ))}
          </div>
          {!noResults && reset}
        </div>
      )}
      {noResults && (
        <EmptyState icon="search" title={noResults}>
          {reset}
        </EmptyState>
      )}
    </>
  );
}
