"use client";
import ActionIcon from "../../components/action-icon";
import { useState } from "react";
import { Button } from "../../components/ui";
import { useLocale } from "../../lib/locale";
import type { PersonalDesk } from "../studio/private-desk";
import { LayoutControl } from "../studio/private-controls";
import "./column-picker.css";

export default function ColumnPicker({
  columns,
  visible,
  label,
  onChange,
  desk,
  wide,
  onWide,
}: {
  columns: string[];
  visible: string[];
  label: (key: string) => string;
  onChange: (columns: string[] | null) => void;
  desk?: PersonalDesk;
  wide: boolean;
  onWide: (next: boolean) => void;
}) {
  const { t } = useLocale();
  const [search, setSearch] = useState("");
  const matches = [...visible, ...columns.filter((item) => !visible.includes(item))].filter((key) =>
    label(key).toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  function move(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= visible.length) return;
    const next = [...visible];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }
  return (
    <details
      className="columnPicker"
      onToggle={(event) => {
        if (event.currentTarget.open)
          event.currentTarget.lastElementChild?.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary className="labelledTool" aria-label={t("Columns")} title={t("Columns")}>
        <ActionIcon name="columns" />
        <span>{t("Columns")}</span>
        <ActionIcon name="chevron" />
      </summary>
      <div>
        {desk && (
          <LayoutControl
            desk={desk}
            visible={visible}
            wide={wide}
            onWide={onWide}
            onChange={onChange}
          />
        )}
        <input
          type="search"
          aria-label={t("Search columns")}
          placeholder={t("Search columns")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            onChange([...visible, ...columns.filter((item) => !visible.includes(item))])
          }
        >
          {t("Show all columns")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!!desk && (desk.busy || !!desk.problem)}
          onClick={() => {
            onChange(null);
            onWide(false);
            if (desk?.active) desk.save({ active: null });
          }}
        >
          {t("Restore defaults")}
        </Button>
        {matches.length === 0 && <p role="status">{t("No matching columns")}</p>}
        {matches.map((key) => {
          const index = visible.indexOf(key);
          return (
            <div key={key} className="columnChoice">
              <label>
                <input
                  type="checkbox"
                  checked={index !== -1}
                  onChange={() =>
                    onChange(
                      index === -1 ? [...visible, key] : visible.filter((item) => item !== key),
                    )
                  }
                />
                {label(key)}
              </label>
              {index !== -1 &&
                [-1, 1].map((offset) => (
                  <button
                    key={offset}
                    type="button"
                    className="secondary"
                    aria-label={
                      t(offset === -1 ? "Move column left" : "Move column right") +
                      " · " +
                      label(key)
                    }
                    disabled={index + offset < 0 || index + offset >= visible.length}
                    onClick={() => move(index, offset)}
                  >
                    {offset === -1 ? "←" : "→"}
                  </button>
                ))}
            </div>
          );
        })}
      </div>
    </details>
  );
}
