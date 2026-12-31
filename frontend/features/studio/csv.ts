import type { Profile } from "./templates";
import type { Film } from "../../lib/types";
import { choiceLabel, type TeamField } from "../../lib/play-fields";

function safeCell(value: string) {
  return /^\s*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  const escape = (value: string | number) =>
    '"' + (typeof value === "number" ? String(value) : safeCell(value).replaceAll('"', '""')) + '"';
  const csv = rows.map((row) => row.map(escape).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportPlays(
  films: Film[],
  fields: TeamField[],
  profileFor: (id: string | null) => Profile,
) {
  const versions = new Set(films.map((film) => profileFor(film.game_id)));
  const football = [...versions].some((profile) => profile.football);
  if (versions.size === 1) fields = [...versions][0].fields;
  const scoutKeys = Array.from(
    new Set(films.flatMap((film) => Object.keys(film.scout) as (keyof Film["scout"])[])),
  ).sort();
  const base = (
    [
      "id",
      "game_id",
      "position",
      "title",
      "down",
      "distance",
      "formation",
      "offense_call",
      "defense_call",
      "result",
      "pass_outcome",
      "comment",
      "tags",
    ] as const
  ).filter(
    (key) => football || ["id", "game_id", "position", "title", "comment", "tags"].includes(key),
  );
  const linked = [...new Set(films.flatMap((f) => Object.keys(f.player_links ?? {})))].sort();
  // Keep the canonical play identifiers intact even when a team calls a column
  // "id" or uses the qualified name of another column. Compare as exported.
  const used = new Set<string>(base);
  function header(label: string, source: "scout" | "custom" | "player") {
    const key = (name: string) => safeCell(name).normalize().toLowerCase();
    let name = label;
    if (used.has(key(name))) name = source + "." + label;
    for (let n = 2; used.has(key(name)); n++) name = source + "." + label + " (" + n + ")";
    used.add(key(name));
    return name;
  }
  const columns = [...fields].sort((a, b) => a.label.localeCompare(b.label, "en"));
  downloadCsv("clips.csv", [
    [
      ...base,
      ...scoutKeys.map((key) => header(key, "scout")),
      ...columns.map((field) => header(field.label, "custom")),
      ...linked.map((key) => header("player_id." + key, "player")),
    ],
    ...films.map((film) => [
      ...base.map((key) => String(film[key] ?? "")),
      ...scoutKeys.map((key) => film.scout[key] ?? ""),
      ...columns.map((field) => {
        const value = film.custom_fields?.[field.id] ?? "";
        return typeof value === "number"
          ? value
          : choiceLabel(profileFor(film.game_id).byId.get(field.id), value);
      }),
      ...linked.map((key) => film.player_links?.[key] ?? ""),
    ]),
  ]);
}
