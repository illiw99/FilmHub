"use client";
import { useEffect, useRef } from "react";
import { useLocale, type TranslationKey } from "../lib/locale";

export type Choice = { value: string; label: TranslationKey | "PAT" };
export const playChoices = {
  unit: [
    { value: "O", label: "Offense" },
    { value: "D", label: "Defense" },
  ],
  side: [
    { value: "Left", label: "Left" },
    { value: "Right", label: "Right" },
  ],
  line_to_gain: [
    { value: "FD", label: "First down" },
    { value: "GL", label: "Goal" },
  ],
  down: [
    { value: "1", label: "1st" },
    { value: "2", label: "2nd" },
    { value: "3", label: "3rd" },
    { value: "4", label: "4th" },
    { value: "0", label: "PAT" },
  ],
  pass_outcome: [
    { value: "complete", label: "Complete" },
    { value: "incomplete", label: "Incomplete" },
    { value: "intercepted", label: "Intercepted" },
    { value: "non_attempt", label: "No pass attempt" },
  ],
} satisfies Record<string, Choice[]>;
export type PlayChoiceField = keyof typeof playChoices;
export function isPlayChoice(field: string): field is PlayChoiceField {
  return Object.hasOwn(playChoices, field);
}

export default function SegmentedChoice({
  label,
  value,
  options,
  onChange,
  historical = [],
  showLabel = true,
  disabled = false,
  required = false,
  className = "",
}: {
  label: string;
  value: string;
  options: readonly Choice[];
  onChange: (value: string) => void;
  historical?: readonly string[];
  showLabel?: boolean;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}) {
  const { t } = useLocale();
  const groupRef = useRef<HTMLDivElement | null>(null);
  const changedRef = useRef<HTMLElement | null>(null);
  const choices = options.map(({ value, label }) => ({
    value,
    text: label === "PAT" ? label : t(label),
  }));
  for (const extra of new Set([...historical, value])) {
    if (extra && !choices.some((option) => option.value === extra))
      choices.push({ value: extra, text: extra });
  }
  // If the activated option disappears (its historical value was cleared), keep
  // keyboard focus inside the group unless the user has already moved it.
  useEffect(() => {
    const previous = changedRef.current;
    changedRef.current = null;
    if (!previous || previous.isConnected) return;
    if (document.activeElement !== document.body) return;
    const target =
      groupRef.current?.querySelector<HTMLButtonElement>(
        "button[aria-pressed='true']:not(:disabled)",
      ) ?? groupRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    target?.focus();
  });
  return (
    <div className={`playToggleField segmentedField ${className}`}>
      {showLabel && <span>{label}</span>}
      <div ref={groupRef} role="group" aria-label={label} className="playToggle segments">
        {choices.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            aria-pressed={option.value === value}
            onClick={(event) => {
              changedRef.current = event.currentTarget;
              if (option.value !== value) onChange(option.value);
              else if (!required && value) onChange("");
            }}
          >
            {option.text}
          </button>
        ))}
      </div>
    </div>
  );
}
