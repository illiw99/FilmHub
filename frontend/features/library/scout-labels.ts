import type { ScoutData } from "../../lib/types";

export const scoutLabels = {
  unit: "Unit",
  situation: "Situation",
  distance_band: "Distance category",
  line_to_gain: "Line to gain",
  side: "Side",
  modifier: "Play modifier",
  quarterback: "Quarterback",
  receiver: "Receiver",
  position: "Receiver position",
  alignment: "Defensive alignment",
  coverage: "Coverage",
  blitz: "Blitz",
  defense_note: "Defensive comment",
  motion: "Motion",
  assignment: "Assignment",
} as const satisfies Record<keyof ScoutData, string>;
