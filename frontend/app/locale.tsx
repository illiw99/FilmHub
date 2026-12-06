"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const german = {
  "Switch to light mode": "Helles Design einschalten",
  "Switch to dark mode": "Dunkles Design einschalten",
  "Light mode": "Helles Design",
  "Dark mode": "Dunkles Design",
  "Reset your password": "Passwort zurücksetzen",
  "Join your team": "Team beitreten",
  "Choose a new password": "Neues Passwort wählen",
  "Welcome back": "Willkommen zurück",
  "The passwords do not match.": "Die Passwörter stimmen nicht überein.",
  "Invalid email or password.": "E-Mail-Adresse oder Passwort ist falsch.",
  "This link is invalid or expired.": "Dieser Link ist ungültig oder abgelaufen.",
  "If this address has an account, password reset instructions will be sent when email delivery is configured. You can also contact your maintainer.":
    "Falls ein Konto für diese Adresse besteht und E-Mail-Versand eingerichtet ist, werden Anweisungen gesendet. Alternativ kontaktiere die Administration.",
  "Password updated. Sign in with your new password.":
    "Passwort aktualisiert. Melde dich mit dem neuen Passwort an.",
  "Please try again.": "Bitte versuche es erneut.",
  "PRIVATE TEAM ACCESS": "PRIVATER TEAMZUGANG",
  "Enter your account email to request a reset link.":
    "Gib deine E-Mail-Adresse für einen Link zum Zurücksetzen ein.",
  "Your invitation gives you access to your team’s private film room.":
    "Deine Einladung gewährt Zugang zum privaten Filmraum deines Teams.",
  "Use a unique password with at least 12 characters.":
    "Verwende ein einzigartiges Passwort mit mindestens 12 Zeichen.",
  "Sign in to review film with your team. New accounts are by invitation only.":
    "Melde dich für die Videoanalyse an. Neue Konten sind nur auf Einladung möglich.",
  Email: "E-Mail",
  "Your name": "Dein Name",
  Password: "Passwort",
  "New password": "Neues Passwort",
  "Confirm password": "Passwort bestätigen",
  "Please wait…": "Bitte warten…",
  "Send reset link": "Link senden",
  "Accept invitation": "Einladung annehmen",
  "Update password": "Passwort ändern",
  "Sign in": "Anmelden",
  "Back to sign in": "Zurück zur Anmeldung",
  "Forgot your password?": "Passwort vergessen?",
  Sessions: "Einheiten",
  "All plays": "Alle Spielzüge",
  "Play preview": "Spielzugvorschau",
  "Open in session": "In Einheit öffnen",
  "Selected play": "Ausgewählter Spielzug",
  "Select a play.": "Spielzug auswählen.",
  "Previous play": "Vorheriger Spielzug",
  "Next play": "Nächster Spielzug",
  "Retry playback": "Wiedergabe erneut versuchen",
  "Replay controls": "Wiedergabesteuerung",
  "Playback position": "Wiedergabeposition",
  "Back 5 seconds": "5 Sekunden zurück",
  Pause: "Pause",
  "Forward 5 seconds": "5 Sekunden vor",
  Replay: "Erneut abspielen",
  "Playback speed": "Wiedergabegeschwindigkeit",
  Repeat: "Wiederholen",
  "Repeat current video on (L)": "Video wiederholen an (L)",
  "Repeat current video off (L)": "Video wiederholen aus (L)",
  "Turn sound on": "Ton einschalten",
  "Turn sound off": "Ton ausschalten",
  "Enter fullscreen": "Vollbild öffnen",
  "Exit fullscreen": "Vollbild verlassen",
  "Keyboard shortcuts": "Tastenkombinationen",
  "Press Play to start playback.": "Drücke Wiedergabe, um zu starten.",
  "Your browser paused automatic playback. Press Play to continue.":
    "Die automatische Wiedergabe wurde pausiert. Drücke Wiedergabe, um fortzufahren.",
  "Playback failed. Try MP4 with H.264/AAC or browser-compatible WebM.":
    "Wiedergabe fehlgeschlagen. Verwende MP4 mit H.264/AAC oder kompatibles WebM.",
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
  "Manage videos": "Videos verwalten",
  "Upload videos": "Videos hochladen",
  "Upload destination": "Upload-Ziel",
  "All sessions": "Alle Einheiten",
  "Video management": "Videoverwaltung",
  "Video actions": "Videoaktionen",
  "No videos.": "Keine Videos.",
  "Close clip actions": "Clipaktionen schließen",
  "Clip name": "Clipname",
  "Rename clip": "Clip umbenennen",
  "Play tags (comma separated)": "Spielzug-Tags (kommagetrennt)",
  "Save tags": "Tags speichern",
  "Game order": "Reihenfolge",
  Earlier: "Früher",
  Later: "Später",
  "Destination game": "Zieleinheit",
  "Choose game": "Einheit wählen",
  "Move clip": "Clip verschieben",
  "Assign to game": "Einheit zuordnen",
  "Delete clip": "Clip löschen",
  "Could not update this clip.": "Clip konnte nicht aktualisiert werden.",
  original: "Original",
  queued: "Wartet",
  processing: "Verarbeitung",
  ready: "Bereit",
  failed: "Fehlgeschlagen",
  deleting: "Wird gelöscht",
  "Upload plays": "Spielzüge hochladen",
  "Import from pCloud": "Aus pCloud importieren",
  "Public pCloud video link": "Öffentlicher pCloud-Videolink",
  "Checking link…": "Link wird geprüft…",
  "Get video download": "Video-Download abrufen",
  "Download the video, then choose it above to add it to this game.":
    "Video herunterladen und oben für diese Einheit auswählen.",
  Download: "Herunterladen",
  "Drop videos here or choose files": "Videos hier ablegen oder Dateien auswählen",
  pending: "Wartet",
  uploading: "Wird hochgeladen",
  uploaded: "Hochgeladen",
  Retry: "Erneut versuchen",
  "Uploading…": "Wird hochgeladen…",
  "Stop after current file": "Nach aktueller Datei stoppen",
  "Will stop after the current file finishes.": "Stopp nach Abschluss der aktuellen Datei.",
  "Stopped after the current file. Completed uploads are saved.":
    "Nach der aktuellen Datei gestoppt. Abgeschlossene Uploads sind gespeichert.",
  "Upload failed.": "Upload fehlgeschlagen.",
  "Could not open this pCloud link.": "pCloud-Link konnte nicht geöffnet werden.",
  "Connection lost. Check the library before retrying this file.":
    "Verbindung verloren. Prüfe die Bibliothek vor einem erneuten Versuch.",
  "Upload rejected. Check file type and size.": "Upload abgelehnt. Prüfe Dateityp und Größe.",
  "Upload rejected by the server or proxy. Check its upload limit.":
    "Upload vom Server oder Proxy abgelehnt. Prüfe das Upload-Limit.",
  "Permanent deletion queued. The play will disappear when its video files and discussion have been removed.":
    "Löschung vorgemerkt. Der Spielzug verschwindet nach dem Entfernen der Dateien und Diskussion.",
  "Could not delete this play.": "Spielzug konnte nicht gelöscht werden.",
  "Remove from queue": "Aus Warteschlange entfernen",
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
