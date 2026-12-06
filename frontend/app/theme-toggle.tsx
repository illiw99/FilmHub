"use client";
import { useEffect, useState } from "react";
import { useLocale } from "./locale";

type Theme = "light" | "dark";
export default function ThemeToggle() {
  const { t } = useLocale();
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function followSystem() {
      try {
        if (localStorage.getItem("filmhub-theme")) return;
      } catch {
        /* Use system preference without storage. */
      }
      const next = media.matches ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      setTheme(next);
    }
    media.addEventListener("change", followSystem);
    return () => media.removeEventListener("change", followSystem);
  }, []);
  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem("filmhub-theme", next);
    } catch {
      /* Switching still works when storage is unavailable. */
    }
  }
  return (
    <button
      type="button"
      className="themeToggle"
      onClick={toggle}
      aria-label={t(theme === "dark" ? "Switch to light mode" : "Switch to dark mode")}
    >
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>{" "}
      <span className="themeLabel">{t(theme === "dark" ? "Light mode" : "Dark mode")}</span>
    </button>
  );
}
