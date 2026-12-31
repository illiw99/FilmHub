import type { TeamField } from "../../lib/play-fields";
import type { Game } from "../../lib/types";

export type Language = "en" | "de";
export type CallField = "offense_call" | "defense_call";
export type OptionSetup = { label?: string | null; aliases: string[]; retired: boolean };
export type FieldSetup = {
  en?: string | null;
  de?: string | null;
  options: Record<string, OptionSetup>;
};
export type Setup = {
  football: boolean;
  terms: Record<Language, { singular: string; plural: string }>;
  fields: Record<string, FieldSetup>;
  calls: Record<string, { aliases: string[] }>;
};
export type Catalog = {
  revision: number;
  base: Setup;
  seasons: (Setup & { season: string })[];
  call_options: { id: string; field: CallField; value: string }[];
};
export const defaultSetup: Setup = {
  football: true,
  terms: {
    en: { singular: "Play", plural: "Plays" },
    de: { singular: "Spielzug", plural: "Spielzüge" },
  },
  fields: {},
  calls: {},
};
export const defaultCatalog: Catalog = {
  revision: 0,
  base: defaultSetup,
  seasons: [],
  call_options: [],
};
export function validCatalog(catalog: Catalog) {
  function valid(setup: Setup) {
    return (
      typeof setup?.football === "boolean" &&
      setup.terms?.en?.singular &&
      setup.terms.de?.plural &&
      setup.fields &&
      setup.calls
    );
  }
  return (
    Number.isInteger(catalog?.revision) &&
    valid(catalog.base) &&
    Array.isArray(catalog.seasons) &&
    catalog.seasons.every(valid) &&
    Array.isArray(catalog.call_options)
  );
}
export const normalizeName = (label: string) =>
  label.trim().replace(/\s+/gu, " ").normalize().toLowerCase().replaceAll("ß", "ss");
function resolveSetup(
  catalog: Catalog,
  setup: Setup,
  definitions: TeamField[],
  locale: Language,
  ready: boolean,
) {
  type Call = { id: string; value: string; aliases: string[] };
  const calls = new Map<string, Call | null>();
  const originals = new Map<string, Call>();
  for (const { field, id, value } of catalog.call_options) {
    const aliases = setup.calls[id]?.aliases ?? [];
    const option = { id, value, aliases };
    originals.set(field + ":" + value, option);
    for (const name of [value, ...aliases]) {
      const key = field + ":" + normalizeName(name);
      // Old clients could create case-distinct names. Never collapse two IDs.
      calls.set(key, calls.has(key) && calls.get(key)?.id !== id ? null : option);
    }
  }
  const fields: TeamField[] = definitions.map((field) => {
    const names = setup.fields[field.id];
    return {
      ...field,
      label: names?.[locale] || names?.en || field.label,
      options: field.options.map((option) => {
        const local = names?.options[option.id];
        return {
          ...option,
          label: local?.label || option.label,
          aliases: [option.label, ...(local?.aliases ?? [])],
          retired: !!local?.retired,
        };
      }),
    };
  });
  const byId = new Map(fields.map((field) => [field.id, field]));
  return {
    fields,
    byId,
    football: ready && setup.football,
    terms: setup.terms[locale],
    call: (key: CallField, value: string) =>
      originals.get(key + ":" + value) ?? calls.get(key + ":" + normalizeName(value)),
  };
}
export type Profile = ReturnType<typeof resolveSetup>;
export function profiles(
  catalog: Catalog,
  definitions: TeamField[],
  games: Game[],
  locale: Language,
  ready: boolean,
) {
  const base = resolveSetup(catalog, catalog.base, definitions, locale, ready);
  const versions = new Map(
    catalog.seasons.map((item) => [
      normalizeName(item.season),
      resolveSetup(catalog, item, definitions, locale, ready),
    ]),
  );
  const byGame = new Map(
    games.map((game) => [game.id, versions.get(normalizeName(game.season || "")) ?? base]),
  );
  return (id?: string | null) => byGame.get(id ?? "") ?? base;
}

export function playTerms(profile: Profile, locale: Language) {
  const { singular, plural } = profile.terms;
  const noun = locale === "de" ? singular : singular.toLowerCase();
  const next = locale === "de" ? "Nächster " + noun : "Next " + noun;
  const previous = locale === "de" ? "Vorheriger " + noun : "Previous " + noun;
  return {
    singular,
    plural,
    next,
    previous,
    search: locale === "de" ? plural + " suchen" : "Search " + plural.toLowerCase(),
    position: (number: number, total: number) =>
      singular + " " + number + (locale === "de" ? " von " : " of ") + total,
  };
}
