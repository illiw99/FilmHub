import type { TranslationKey } from "./locale";

// The same catalog drives first paint, the signed-out menu and profile previews.
export const paletteNames = {
  indigo: "Indigo",
  charcoal: "Charcoal",
  orange: "Stadium Orange",
  ocean: "Ocean",
  forest: "Forest",
  orchid: "Orchid",
} as const satisfies Record<string, TranslationKey>;

export type Palette = keyof typeof paletteNames;
export type Theme = "light" | "dark";
export const palettes = Object.keys(paletteNames) as Palette[];
