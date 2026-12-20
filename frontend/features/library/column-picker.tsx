"use client";
import ActionIcon from "../../components/action-icon";

import { useState } from "react";
import { Button } from "../../components/ui";
import { useLocale, type TranslationKey } from "../../lib/locale";

export default function ColumnPicker({
  columns,
  hidden,
  defaults,
  onChange,
}: {
  columns: TranslationKey[];
  hidden: TranslationKey[];
  defaults: TranslationKey[];
  onChange: (hidden: TranslationKey[]) => void;
}) {
  const { t } = useLocale();
  const [search, setSearch] = useState("");
  const matches = columns.filter((label) =>
    t(label).toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  return (
    <details className="columnPicker">
      <summary className="labelledTool" aria-label={t("Columns")} title={t("Columns")}>
        <ActionIcon name="columns" />
        <span>{t("Columns")}</span>
        <ActionIcon name="chevron" />
      </summary>
      <div>
        <input
          type="search"
          aria-label={t("Search columns")}
          placeholder={t("Search columns")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button type="button" variant="secondary" onClick={() => onChange([])}>
          {t("Show all columns")}
        </Button>
        <Button type="button" variant="secondary" onClick={() => onChange(defaults)}>
          {t("Restore defaults")}
        </Button>
        {matches.length === 0 && <p role="status">{t("No matching columns")}</p>}
        {matches.map((label) => (
          <label key={label}>
            <input
              type="checkbox"
              checked={!hidden.includes(label)}
              onChange={() =>
                onChange(
                  hidden.includes(label)
                    ? hidden.filter((item) => item !== label)
                    : [...hidden, label],
                )
              }
            />
            {t(label)}
          </label>
        ))}
      </div>
    </details>
  );
}
