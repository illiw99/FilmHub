"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { paletteNames, palettes, type Palette, type Theme } from "../lib/appearance";
import { useLocale } from "../lib/locale";
import ActionIcon from "./action-icon";

type Appearance = {
  theme: Theme;
  palette: Palette;
  setTheme: (theme: Theme) => void;
  setPalette: (palette: Palette) => void;
};

const AppearanceContext = createContext<Appearance | null>(null);

function save(key: "theme" | "palette", value: string) {
  document.documentElement.dataset[key] = value;
  try {
    localStorage.setItem(`filmhub-${key}`, value);
  } catch {
    // The preference still applies for this visit.
  }
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [theme, setMode] = useState<Theme>("light");
  const [palette, setScheme] = useState<Palette>("indigo");
  const followsSystem = useRef(true);
  useEffect(() => {
    const root = document.documentElement;
    // layout.tsx has already validated and applied these before first paint.
    setMode(root.dataset.theme === "dark" ? "dark" : "light");
    setScheme(palettes.find((id) => id === root.dataset.palette) ?? "indigo");
    try {
      const mode = localStorage.getItem("filmhub-theme");
      followsSystem.current = mode !== "dark" && mode !== "light";
    } catch {}
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function followSystem() {
      if (!followsSystem.current) return;
      const next = media.matches ? "dark" : "light";
      root.dataset.theme = next;
      setMode(next);
    }
    media.addEventListener("change", followSystem);
    return () => media.removeEventListener("change", followSystem);
  }, []);

  function setTheme(next: Theme) {
    followsSystem.current = false;
    save("theme", next);
    setMode(next);
  }
  function setPalette(next: Palette) {
    save("palette", next);
    setScheme(next);
  }

  return (
    <AppearanceContext.Provider value={{ theme, palette, setTheme, setPalette }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance() {
  const context = useContext(AppearanceContext);
  if (!context) throw new Error("Missing AppearanceProvider");
  return context;
}

export function ModeToggle() {
  const { t } = useLocale();
  const { theme, setTheme } = useAppearance();
  const dark = theme === "dark";
  const label = t(dark ? "Switch to light mode" : "Switch to dark mode");
  return (
    <button
      type="button"
      className="modeToggle"
      aria-label={label}
      title={label}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      <ActionIcon name={dark ? "sun" : "moon"} />
    </button>
  );
}

// Signed-out users cannot open Profile, so keep both choices available here.
export function AppearanceMenu() {
  const { t } = useLocale();
  const { theme, palette, setTheme, setPalette } = useAppearance();
  return (
    <details className="teamMenu appearanceMenu">
      <summary aria-label={t("Appearance")} title={t("Appearance")}>
        <ActionIcon name={theme === "dark" ? "sun" : "moon"} />
      </summary>
      <div>
        <div className="appearanceControls">
          <strong>{t("Appearance")}</strong>
          <label>
            {t("Mode")}
            <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
              <option value="light">{t("Light")}</option>
              <option value="dark">{t("Dark")}</option>
            </select>
          </label>
          <label>
            {t("Palette")}
            <select value={palette} onChange={(event) => setPalette(event.target.value as Palette)}>
              {palettes.map((id) => (
                <option key={id} value={id}>
                  {t(paletteNames[id])}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </details>
  );
}
