"use client";

import { useLocale } from "./locale";

export default function LocaleSwitch() {
  const { locale, setLocale } = useLocale();
  return (
    <label className="localeSwitch">
      Language / Sprache
      <select
        aria-label="Language / Sprache"
        value={locale}
        onChange={(event) => setLocale(event.target.value as "en" | "de")}
      >
        <option value="en">EN</option>
        <option value="de">DE</option>
      </select>
    </label>
  );
}
