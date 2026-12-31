import type { Film } from "./types";

export type TeamField = {
  id: string;
  version: number;
  label: string;
  kind: "choice";
  options: { id: string; label: string }[];
};
export type CustomKey = `custom:${string}`;
export type CustomValues = Record<string, string>;
export const fieldKey = (id: string): CustomKey => `custom:${id}`;
export const customKey = (key: string): key is CustomKey => key.startsWith("custom:");
export const fieldId = (key: CustomKey) => key.slice("custom:".length);
export function customDraft(film: Film) {
  return Object.fromEntries(
    Object.entries(film.custom_fields ?? {}).map(([id, value]) => [fieldKey(id), String(value)]),
  );
}
export function patchCustom(patch: Record<string, unknown>, key: CustomKey, value: string) {
  const values = (patch.custom_fields ??= {}) as Record<string, string | null>;
  values[fieldId(key)] = value || null;
}
export function choiceLabel(field: TeamField | undefined, value: string) {
  if (!value) return "";
  return field?.options.find((option) => option.id === value)?.label ?? value;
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
      Object.values(values).every((value) => typeof value === "string"))
  );
}
export function validField(field: TeamField) {
  return (
    !!field &&
    typeof field.id === "string" &&
    typeof field.label === "string" &&
    field.kind === "choice" &&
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
