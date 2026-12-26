"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import SearchableChoice from "../../components/searchable-choice";
import { useConfirm } from "../../components/confirmation";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { formatChoiceError, usePlaybookOptions } from "../playbook/playbook-options";

export default function SessionSeason({
  api,
  initial,
  value,
  onChange,
  pending,
  onPending,
}: {
  api: string;
  initial: string;
  value: string;
  onChange: Dispatch<SetStateAction<string>>;
  pending: boolean;
  onPending: (busy: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm();
  const { options, add, remove, error } = usePlaybookOptions(api, "season");
  const [status, setStatus] = useState<TranslationKey>();
  const seasons = options.filter((option) => option.field === "season");
  const values = seasons.map((item) => item.value).sort((a, b) => a.localeCompare(b));
  async function save(next: string) {
    if (pending) return;
    onPending(true);
    setStatus("Saving…");
    const saved = await add("season", next);
    if (saved) onChange((current) => (current === value ? saved.value : current));
    setStatus((current) => (current && saved ? "Season saved" : undefined));
    onPending(false);
  }
  async function removeSeason(next: string) {
    const item = seasons.find((option) => option.value === next);
    if (
      pending ||
      !item ||
      !(await confirm(
        "Delete choice",
        locale === "de"
          ? `„${next}“ aus der Liste entfernen? Bestehende Einheiten bleiben unverändert.`
          : `Remove “${next}” from the list? Existing sessions will not change.`,
      ))
    )
      return;
    onPending(true);
    setStatus(undefined);
    if (await remove(item.id)) {
      // Keep history intact, but don't immediately re-create a deleted draft choice.
      if (value !== initial && value.trim().toLowerCase() === next.toLowerCase())
        onChange((current) => (current === value ? "" : current));
      setStatus("Season removed");
    }
    onPending(false);
  }

  return (
    <div className="sessionSeasonField">
      <SearchableChoice
        label={t("Season")}
        name="season"
        value={value}
        placeholder={t("e.g. FLAM 26/27")}
        hint={t(
          values.length
            ? "Enter saves. Use ↑/↓ to select and Delete to remove a season."
            : "Type a season and press Enter to save.",
        )}
        keyboardRemoval
        allowNewText
        options={values}
        removableOptions={values}
        onChange={(next) => {
          setStatus(undefined);
          onChange(next);
        }}
        onCreate={save}
        onRemove={removeSeason}
      />
      {error ? (
        <span role="alert">{formatChoiceError(error, locale, t)}</span>
      ) : (
        status && <span role="status">{t(status)}</span>
      )}
    </div>
  );
}
