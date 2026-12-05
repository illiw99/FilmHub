"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const german = {
  Sessions: "Einheiten",
  "All plays": "Alle Spielzüge",
  "Play preview": "Spielzugvorschau",
  "Open in session": "In Einheit öffnen",
  Playbook: "Playbook",
  "New session": "Neue Einheit",
  "Edit session": "Einheit bearbeiten",
  Close: "Schließen",
  Cancel: "Abbrechen",
  "Session kind": "Art der Einheit",
  Match: "Spiel",
  Training: "Training",
  Camp: "Camp",
  Scout: "Scouting",
  Other: "Sonstiges",
  "Opponent or session name": "Gegner oder Name der Einheit",
  "Enter an opponent or session name.": "Bitte gib einen Gegner oder Namen der Einheit ein.",
  "Preview unavailable.": "Vorschau nicht verfügbar.",
  "Session date": "Datum der Einheit",
  Season: "Saison",
  "Competition / event": "Wettbewerb / Veranstaltung",
  "Teams / participants": "Teams / Teilnehmende",
  Tags: "Tags",
  "Add tag": "Tag hinzufügen",
  Notes: "Notizen",
  "(optional)": "(optional)",
  "Choose a suggestion or enter any tag. Press Enter or separate tags with commas.":
    "Wähle einen Vorschlag oder gib Tags ein. Drücke Enter oder trenne Tags mit Kommas.",
  "Saving…": "Speichern…",
  "Save session": "Einheit speichern",
  "Create session": "Einheit erstellen",
  General: "Allgemein",
  Offense: "Offense",
  Defense: "Defense",
  "Search plays": "Spielzüge suchen",
  "Search plays, calls, tags or comments": "Spielzüge, Calls, Tags oder Kommentare suchen",
  "Session type": "Art der Einheit",
  "All types": "Alle Arten",
  "Session tags": "Tags der Einheit",
  "Play tags": "Tags der Spielzüge",
  Ungrouped: "Nicht zugeordnet",
  "Clear filters": "Filter zurücksetzen",
  "Loading plays…": "Spielzüge werden geladen…",
  "No plays match your filters.": "Keine Spielzüge entsprechen deinen Filtern.",
  Situation: "Situation",
  "O/D": "O/D",
  Down: "Down",
  Distance: "Distanz",
  "Distance to": "Distanz bis",
  Formation: "Formation",
  Motion: "Motion",
  "Strong side": "Starke Seite",
  Play: "Spielzug",
  Add: "Zusatz",
  Result: "Ergebnis",
  Receiver: "Receiver",
  Position: "Position",
  "Offense comment": "Offense-Kommentar",
  Alignment: "Aufstellung",
  Blitz: "Blitz",
  Assignment: "Aufgabe",
  "Defense comment": "Defense-Kommentar",
  All: "Alle",
  "First down": "First Down",
  Goal: "Endzone",
  Clips: "Clips",
  "Library sections": "Bibliotheksbereiche",
  "Clip filters": "Clip-Filter",
  "Clip filter sections": "Clip-Filterbereiche",
} as const;
export type TranslationKey = keyof typeof german;
type Locale = "en" | "de";
const Context = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey) => string;
}>({ locale: "en", setLocale: () => {}, t: (key) => key });
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");
  useEffect(() => {
    try {
      if (localStorage.getItem("filmhub-locale") === "de") setLocaleState("de");
    } catch {}
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  function setLocale(next: Locale) {
    setLocaleState(next);
    try {
      localStorage.setItem("filmhub-locale", next);
    } catch {}
  }
  return (
    <Context.Provider
      value={{ locale, setLocale, t: (key) => (locale === "de" ? german[key] : key) }}
    >
      {children}
    </Context.Provider>
  );
}
export const useLocale = () => useContext(Context);
