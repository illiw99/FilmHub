"use client";

import ActionIcon from "./action-icon";
import { useLocale } from "../lib/locale";

export default function LocaleSwitch() {
  const { locale, setLocale, t } = useLocale();
  return (
    <label className="localeSwitch">
      <ActionIcon name="globe" />
      <select
        aria-label={t("Language")}
        title={t("Language")}
        value={locale}
        onKeyDown={(event) => {
          // The customizable select does not move to either end while closed.
          if (event.key !== "Home" && event.key !== "End") return;
          if (!CSS.supports("appearance", "base-select") || event.currentTarget.matches(":open"))
            return;
          event.preventDefault();
          setLocale(event.key === "Home" ? "en" : "de");
        }}
        onChange={(event) => setLocale(event.target.value as "en" | "de")}
      >
        <option value="en" lang="en">
          English
        </option>
        <option value="de" lang="de">
          Deutsch
        </option>
      </select>
      <ActionIcon name="chevron" />
    </label>
  );
}
