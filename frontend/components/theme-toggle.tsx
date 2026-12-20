"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "../lib/locale";

type Theme = "light" | "dark";
type Palette = "indigo" | "charcoal" | "orange";
export default function ThemeToggle({
  standalone = false,
  icon,
}: {
  standalone?: boolean;
  icon?: ReactNode;
}) {
  const { t } = useLocale();
  const [theme, setTheme] = useState<Theme>("light");
  const [palette, setPalette] = useState<Palette>("indigo");
  useEffect(() => {
    const root = document.documentElement;
    setTheme(root.dataset.theme === "dark" ? "dark" : "light");
    setPalette(
      root.dataset.palette === "charcoal" || root.dataset.palette === "orange"
        ? root.dataset.palette
        : "indigo",
    );
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function followSystem() {
      try {
        const saved = localStorage.getItem("filmhub-theme");
        if (saved === "light" || saved === "dark") return;
      } catch {
        /* Follow the system when storage is unavailable. */
      }
      const next = media.matches ? "dark" : "light";
      root.dataset.theme = next;
      setTheme(next);
    }
    media.addEventListener("change", followSystem);
    return () => media.removeEventListener("change", followSystem);
  }, []);
  function update(key: "theme" | "palette", value: string) {
    document.documentElement.dataset[key] = value;
    if (key === "theme") setTheme(value as Theme);
    else setPalette(value as Palette);
    try {
      localStorage.setItem(`filmhub-${key}`, value);
    } catch {
      /* Still apply for this visit. */
    }
  }
  const controls = (
    <div className="appearanceControls">
      <strong>{t("Appearance")}</strong>
      <label>
        {t("Mode")}
        <select value={theme} onChange={(event) => update("theme", event.target.value)}>
          <option value="light">{t("Light")}</option>
          <option value="dark">{t("Dark")}</option>
        </select>
      </label>
      <label>
        {t("Palette")}
        <select value={palette} onChange={(event) => update("palette", event.target.value)}>
          <option value="indigo">{t("Indigo")}</option>
          <option value="charcoal">{t("Charcoal")}</option>
          <option value="orange">{t("Stadium Orange")}</option>
        </select>
      </label>
    </div>
  );
  return standalone ? (
    <details className="teamMenu appearanceMenu">
      <summary aria-label={t("Appearance")} title={t("Appearance")}>
        {icon ?? "◐"}
      </summary>
      <div>{controls}</div>
    </details>
  ) : (
    controls
  );
}
