import { apiJson } from "../../lib/api-client";
import { type Film, type ScoutData } from "../../lib/types";
import {
  fieldKey,
  parseValue,
  choiceLabel,
  type TeamField,
  type CustomKey,
} from "../../lib/play-fields";
import { normalizeName, type Profile } from "./templates";
import { scoutLabels } from "../library/scout-labels";
import type { TranslationKey } from "../../lib/locale";

const base = {
  formation: "Formation",
  down: "Down",
  distance: "Distance",
  offense_call: "O# Call",
  defense_call: "D# Call",
  result: "Result",
} as const;
type Builtin = keyof typeof base | keyof ScoutData | "comment";
export type Target = { id: Builtin | CustomKey; label: string; field?: TeamField };
export type Scalar = string | number | boolean | null;
type Patch = Record<string, Scalar | Record<string, Scalar>>;
const problems = new Set<TranslationKey>([
  "Invalid breakdown fields.",
  "Play changed. Preview again.",
  "Play unavailable in this session.",
  "Linked participant. Edit in Play data.",
  "Pass outcome exists. Edit in Play data.",
  "Source play changed. Check the selection.",
  "These plays are no longer adjacent.",
  "The next play already has data.",
]);
export function breakdownProblem(detail?: string): TranslationKey {
  return problems.has(detail as TranslationKey)
    ? (detail as TranslationKey)
    : "Could not confirm changes. Check for updated rows or retry.";
}
export type Change = { film_id: string; expected: Patch; changes: Patch };
export type Batch = { rows: Change[]; copy_from?: string };
export type Outcome = { films: Film[]; errors: { film_id: string; detail: string }[] };

export function dataFields(profile: Profile, t: (key: TranslationKey) => string): Target[] {
  const options: Target[] = profile.fields.map((field) => ({
    id: fieldKey(field.id),
    field,
    label: field.label,
  }));
  if (profile.football) {
    for (const [id, key] of Object.entries({ ...base, ...scoutLabels }))
      options.push({ id: id as Builtin, label: t(key) });
  }
  options.push({ id: "comment", label: t("Comment") });
  return options.map((option) =>
    options.some(
      (other) => option !== other && normalizeName(other.label) === normalizeName(option.label),
    )
      ? { ...option, label: option.label + " · " + option.id.slice(0, 15) }
      : option,
  );
}
export function rawValue(film: Film, { id, field }: Target): Scalar {
  if (field) return film.custom_fields?.[field.id] ?? null;
  return Object.hasOwn(scoutLabels, id)
    ? (film.scout?.[id as keyof ScoutData] ?? "")
    : film[id as keyof typeof base | "comment"];
}
export const missing = (item: Scalar) =>
  item === null || (typeof item === "string" && !item.trim());
export function parseCell({ id, field }: Target, s: string) {
  const raw = s.trim();
  if (!raw) return undefined;
  if (!field) {
    if (id === "down" || id === "distance") {
      const v = Number(raw);
      return /^\d+$/.test(raw) && v <= (id === "down" ? 4 : 2147483647) ? v : undefined;
    }
    if (id === "unit" && !["O", "D"].includes(raw)) return undefined;
    if (id === "side" && !["Left", "Right"].includes(raw)) return undefined;
    return raw.length <= (id === "comment" || id === "defense_note" ? 4000 : 120) ? raw : undefined;
  }
  if (field.kind === "choice") {
    const key = normalizeName(raw);
    const choices = field.options.filter(
      (o) =>
        !o.retired &&
        (o.id === raw ||
          [o.label, ...(o.aliases ?? [])].some((label) => normalizeName(label) === key)),
    );
    return choices.length === 1 ? choices[0].id : undefined;
  }
  if (field.kind === "checkbox") {
    if (["1", "true", "yes", "ja"].includes(raw.toLowerCase())) return true;
    if (["0", "false", "no", "nein"].includes(raw.toLowerCase())) return false;
    return undefined;
  }
  return parseValue(field, raw);
}
export function displayValue(field: Target, value: Scalar, locale: string) {
  return value === null ? "—" : choiceLabel(field.field, value, locale);
}
function assign(patch: Patch, { field, id }: Target, value: Scalar) {
  const group = field ? "custom_fields" : Object.hasOwn(scoutLabels, id) ? "scout" : undefined;
  if (group) {
    const items = (patch[group] ??= {}) as Record<string, Scalar>;
    items[field?.id ?? id] = value;
  } else patch[id] = value;
}
export function createChange(film: Film, entries: [Target, Scalar][]): Change {
  const expected: Patch = {},
    changes: Patch = {};
  for (const [target, value] of entries) {
    assign(expected, target, rawValue(film, target));
    assign(changes, target, value);
  }
  return { film_id: film.id, expected, changes };
}
export function submitBatch(api: string, game: string, batch: Batch, commit: boolean) {
  return apiJson<Outcome>(api + "/api/games/" + encodeURIComponent(game) + "/breakdown", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...batch, commit }),
  });
}
