import type { Film } from "./types";

export type TeamField = {
  id: string;
  version: number;
  label: string;
  kind: "choice" | "number" | "checkbox" | "text" | "participant";
  options: { id: string; label: string; retired?: boolean; aliases?: string[] }[];
};
export type CustomKey = `custom:${string}`;
export type CustomValues = NonNullable<Film["custom_fields"]>;
export const fieldKey = (id: string): CustomKey => `custom:${id}`;
export const customKey = (key: string): key is CustomKey => key.startsWith("custom:");
export const fieldId = (key: CustomKey) => key.slice("custom:".length);
export function customDraft(film: Film) {
  return Object.fromEntries(
    Object.entries(film.custom_fields ?? {}).map(([id, value]) => [fieldKey(id), String(value)]),
  );
}
// Keep incomplete numeric input as a draft. It must never serialize as null and erase data.
export function parseValue(field: TeamField | undefined, raw: string) {
  const value = raw.trim();
  if (!field) return undefined;
  if (!value) return null;
  switch (field.kind) {
    case "number": {
      const number = Number(value.replace(",", "."));
      return /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(value) &&
        Number.isFinite(number) &&
        Math.abs(number) <= Number.MAX_SAFE_INTEGER
        ? number
        : undefined;
    }
    case "checkbox":
      return value === "true" ? true : value === "false" ? false : undefined;
    default:
      return value;
  }
}
export function patchCustom(
  patch: Record<string, unknown>,
  key: CustomKey,
  raw: string,
  fields: TeamField[],
) {
  const id = fieldId(key);
  const value = parseValue(
    fields.find((field) => field.id === id),
    raw,
  );
  if (value === undefined) return false;
  const values = (patch.custom_fields ??= {}) as Record<string, string | boolean | number | null>;
  values[id] = value;
  return true;
}
export function choiceLabel(
  field: TeamField | undefined,
  value: string | boolean | number,
  locale?: string,
) {
  if (value === "") return "";
  if (field?.kind === "checkbox" && locale)
    return String(value) === "true"
      ? locale === "de"
        ? "Ja"
        : "Yes"
      : locale === "de"
        ? "Nein"
        : "No";
  return field?.options.find((option) => option.id === value)?.label ?? String(value);
}
export function matchesCustom(film: Film, filters: CustomValues) {
  return Object.entries(filters).every(([id, value]) => film.custom_fields?.[id] === value);
}
export function validValues(values: unknown) {
  return (
    values === undefined ||
    (!!values &&
      typeof values === "object" &&
      !Array.isArray(values) &&
      Object.values(values).every(
        (value) =>
          typeof value === "string" || typeof value === "boolean" || Number.isFinite(value),
      ))
  );
}
export function validField(field: TeamField) {
  return (
    !!field &&
    typeof field.id === "string" &&
    typeof field.label === "string" &&
    ["choice", "number", "checkbox", "text", "participant"].includes(field.kind) &&
    Array.isArray(field.options) &&
    field.options.every(
      (item) => item && typeof item.id === "string" && typeof item.label === "string",
    )
  );
}

export function coversPlayFields(fields: TeamField[], films: Film[]) {
  const known = new Set(fields.map((field) => field.id));
  return films.every(
    (film) => !film.custom_fields || Object.keys(film.custom_fields).every((id) => known.has(id)),
  );
}
