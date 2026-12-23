"use client";

import { useState } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { PersonalDetails } from "../../lib/types";

// Legacy display names have no recorded boundary. Offer a correctable split
// without writing that interpretation back on unrelated edits.
export function usePersonalDetails(name: string, details: PersonalDetails) {
  const [original] = useState(() => {
    const [given, ...rest] = name.trim().split(/\s+/);
    return {
      first_name: details.first_name ?? given,
      last_name: details.last_name ?? rest.join(" "),
      jersey_number: details.jersey_number ?? "",
      position: details.position ?? "",
    };
  });
  const [values, setValues] = useState(original);
  const first = values.first_name.trim();
  const last = values.last_name.trim();
  const fullName = [first, last].filter(Boolean).join(" ");
  const changes = {
    ...(first !== original.first_name || last !== original.last_name
      ? { first_name: first, last_name: last }
      : {}),
    ...(values.jersey_number.trim() !== original.jersey_number
      ? { jersey_number: values.jersey_number.trim() }
      : {}),
    ...(values.position.trim() !== original.position ? { position: values.position.trim() } : {}),
  };
  // Directly created accounts can edit unrelated fields before adding their name.
  const firstRequired = !!(original.first_name || last);
  let error: TranslationKey | undefined;
  if (firstRequired && !first) error = "Please enter a first name.";
  else if (Array.from(fullName).length > 120)
    error = "Use up to 120 characters for your full name.";
  else if (!/^[0-9]{0,3}$/.test(values.jersey_number.trim()))
    error = "Use up to three digits for your jersey number.";
  return {
    values,
    fullName,
    firstRequired,
    changes,
    error,
    changed: Object.keys(changes).length > 0,
    change: (key: keyof PersonalDetails, value: string) =>
      setValues((current) => ({ ...current, [key]: value })),
  };
}

export function PersonalFields({
  draft,
  prefix,
  disabled,
}: {
  draft: ReturnType<typeof usePersonalDetails>;
  prefix: "profile" | "admin-member";
  disabled: boolean;
}) {
  const { t } = useLocale();
  const input = (key: keyof PersonalDetails) => ({
    id: prefix + "-" + key.replaceAll("_", "-"),
    value: draft.values[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => draft.change(key, event.target.value),
    disabled,
  });
  return (
    <div className="personalFields">
      <label>
        {t("First name")}
        <input
          {...input("first_name")}
          required={draft.firstRequired}
          autoComplete={prefix === "profile" ? "given-name" : "off"}
          maxLength={120}
        />
      </label>
      <label>
        {t("Last name")}
        <input
          {...input("last_name")}
          autoComplete={prefix === "profile" ? "family-name" : "off"}
          maxLength={120}
        />
      </label>
      <label>
        {t("Jersey number")}
        <input
          {...input("jersey_number")}
          inputMode="numeric"
          maxLength={3}
          placeholder={t("Optional")}
        />
      </label>
      <label>
        {t("Position")}
        <input {...input("position")} maxLength={60} placeholder={t("Optional")} />
      </label>
    </div>
  );
}
