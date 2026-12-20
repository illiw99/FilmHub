"use client";

import { useState } from "react";
import ActionIcon from "./action-icon";
import { useLocale } from "../lib/locale";

export default function LocaleSwitch({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useLocale();
  // WebKit can keep a native select :focus-visible after a pointer selection.
  const [pointerFocus, setPointerFocus] = useState(false);
  return (
    <label className="localeSwitch">
      <ActionIcon name="globe" />
      <select
        aria-label={t("Language")}
        title={t("Language")}
        value={locale}
        data-pointer-focus={pointerFocus || undefined}
        onPointerDown={() => setPointerFocus(true)}
        onBlur={() => setPointerFocus(false)}
        onKeyDown={(event) => {
          setPointerFocus(false);
          // The customizable select does not move to either end while closed.
          if (event.key !== "Home" && event.key !== "End") return;
          if (!CSS.supports("appearance", "base-select") || event.currentTarget.matches(":open"))
            return;
          event.preventDefault();
          setLocale(event.key === "Home" ? "en" : "de");
        }}
        onChange={(event) => setLocale(event.target.value as "en" | "de")}
      >
        <option value="en" lang="en" aria-label="English">
          {compact ? "EN" : "English"}
        </option>
        <option value="de" lang="de" aria-label="Deutsch">
          {compact ? "DE" : "Deutsch"}
        </option>
      </select>
      {!compact && <ActionIcon name="chevron" />}
    </label>
  );
}
