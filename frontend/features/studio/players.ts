import { apiJson } from "../../lib/api-client";
import type { Film } from "../../lib/types";
import { type CustomKey, customKey, fieldId } from "../../lib/play-fields";
import { teachingId } from "./teaching-api";

export type ParticipantKey = "receiver" | "quarterback" | CustomKey;
export type Person = {
  id: string;
  season: string;
  name: string;
  number: string;
  position: string;
  active: boolean;
  revision: number;
};
export type Link = {
  film_id: string;
  field: ParticipantKey;
  label: string;
  season: string;
  expected: string | null;
  player_id: string | null;
};
export type LinkKey = `link:${ParticipantKey}`;
export type ExpectedKey = `expected:${ParticipantKey}`;
export const linkKey = (key: ParticipantKey): LinkKey => ("link:" + key) as LinkKey;
export const expectedKey = (key: ParticipantKey): ExpectedKey => `expected:${key}`;
export function originalPlayer(film: Film, season: string, key: ParticipantKey) {
  return JSON.stringify({
    season,
    label: rawLabel(film, key),
    player_id: film.player_links?.[key] ?? null,
  });
}
export function blankPlayer(season: string, entry?: Person): Person {
  return {
    ...(entry ?? { id: teachingId(), name: "", number: "", position: "" }),
    season,
    revision: 0,
    active: true,
  };
}
export function normalizePlayer(entry: Person) {
  return {
    ...entry,
    number: entry.number.trim(),
    name: entry.name.trim(),
    position: entry.position.trim(),
    season: entry.season.trim(),
  };
}
export function rawLabel(film: Film, key: ParticipantKey) {
  if (customKey(key)) return String(film.custom_fields?.[fieldId(key)] ?? "");
  return film.scout?.[key] ?? "";
}
export function playerLabel(person: Person) {
  return [person.number && jersey(person.number), person.name, person.position]
    .filter(Boolean)
    .join(" · ");
}
function jersey(number: string) {
  return number.startsWith("#") || number.length >= 120 ? number : "#" + number;
}
export function token(person: Person) {
  return person.name || jersey(person.number);
}
export function matchesPlayer(entry: Person, search: string) {
  const key = search.trim().normalize("NFC").toLowerCase();
  return [playerLabel(entry), entry.number].some((s) =>
    s.normalize("NFC").toLowerCase().includes(key),
  );
}
export function validPerson(item: Person) {
  return (
    typeof item?.id === "string" &&
    typeof item.name === "string" &&
    typeof item.number === "string" &&
    typeof item.position === "string" &&
    typeof item.season === "string" &&
    Number.isInteger(item.revision) &&
    typeof item.active === "boolean"
  );
}
export function saveEntry(api: string, value: Person, signal?: AbortSignal) {
  return apiJson<Person>(api + "/api/roster/" + value.id, {
    signal,
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(normalizePlayer(value)),
  });
}
