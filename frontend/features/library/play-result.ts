import type { Film, PassOutcome } from "../../lib/types";

export const resultChoices = [
  "Catch",
  "Catch FD",
  "Catch TD",
  "Run",
  "Run FD",
  "Run TD",
  "Inc",
  "Incomplete",
  "Drop",
  "Spike",
  "Pick",
  "Interception",
  "Sack",
  "TD",
  "Good",
  "Foul",
];

export const passLabels = {
  complete: "Complete",
  incomplete: "Incomplete",
  intercepted: "Intercepted",
  non_attempt: "No pass attempt",
} as const satisfies Record<PassOutcome, string>;

function normalize(result: string) {
  return result.trim().replace(/\s+/g, " ").toLowerCase();
}

// Exact aliases only: custom results such as "TD called back" have no implied stats.
function passFromResult(result: string): PassOutcome | null {
  switch (normalize(result)) {
    case "catch":
    case "catch fd":
    case "catch td":
    case "complete":
    case "completion":
      return "complete";
    case "inc":
    case "incomplete":
    case "drop":
    case "spike":
      return "incomplete";
    case "pick":
    case "interception":
    case "intercepted":
      return "intercepted";
    case "run":
    case "run fd":
    case "run td":
    case "sack":
      return "non_attempt";
    default:
      return null;
  }
}

// Legacy pass data can disambiguate e.g. a plain TD, but must not survive
// changing the result to a different play. Both editors use the same PATCH.
export function resultPatch(film: Film, result: string) {
  return {
    result: result.trim(),
    ...(normalize(result) === normalize(film.result) ? {} : { pass_outcome: null }),
  };
}

export function offensivePass(film: Film): PassOutcome | null {
  if (film.scout?.unit !== "O") return null;
  return passFromResult(film.result) ?? film.pass_outcome;
}

export const highlights = {
  Touchdowns: (film: Film) =>
    film.down !== 0 && ["td", "touchdown", "catch td", "run td"].includes(normalize(film.result)),
  "First downs": (film: Film) =>
    film.down !== 0 && ["fd", "first down", "catch fd", "run fd"].includes(normalize(film.result)),
  Interceptions: (film: Film) => passFromResult(film.result) === "intercepted",
};
