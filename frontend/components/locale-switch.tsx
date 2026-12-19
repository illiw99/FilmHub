"use client";

import { useLocale } from "../lib/locale";

export default function LocaleSwitch() {
  const { locale, setLocale, t } = useLocale();
  return (
    <label className="localeSwitch">
      <select
        aria-label={t("Language")}
        title={t("Language")}
        value={locale}
        onChange={(event) => setLocale(event.target.value as "en" | "de")}
      >
        <option value="en">EN</option>
        <option value="de">DE</option>
      </select>
    </label>
  );
}
