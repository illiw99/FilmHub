"use client";
import { useState } from "react";
import { useConfirm } from "../../components/confirmation";
import { useLocale } from "../../lib/locale";
import type { LibraryPlayFilters } from "../library/library-filters";
import type { PersonalDesk } from "./private-desk";
import { normalizeName } from "./templates";

export function DeskStatus({ desk }: { desk: PersonalDesk }) {
  const { t } = useLocale();
  if (desk.busy) return <p role="status">{t(desk.row ? "Saving…" : "Loading…")}</p>;
  const reason = desk.problem;
  if (!reason) return desk.saved ? <p role="status">{t("Changes saved.")}</p> : null;
  return (
    <div role="alert" className="privateStatus">
      {t(
        reason === "offline"
          ? "The latest changes are only in this tab. Retry before leaving."
          : reason === "stale"
            ? "A newer workspace is available. Reload to discard unsaved changes."
            : reason === "read"
              ? "Could not load your private workspace."
              : "This selection is unavailable. Reload your workspace.",
      )}
      <button
        className="secondary"
        type="button"
        onClick={() => (reason === "offline" ? desk.save({}) : desk.refresh())}
      >
        {t(reason === "read" || reason === "offline" ? "Retry" : "Refresh")}
      </button>
    </div>
  );
}

export function LayoutControl({
  desk,
  visible,
  wide,
  onWide,
  onChange,
}: {
  desk: PersonalDesk;
  visible: string[];
  wide: boolean;
  onWide: (wide: boolean) => void;
  onChange: (columns: string[] | null) => void;
}) {
  const { t } = useLocale();
  const confirm = useConfirm(desk.row?.team_id);
  const [name, setName] = useState("");
  const row = desk.row;
  const active = desk.active;
  const full = !!row && row.layouts.length >= 30;
  const duplicate = row?.layouts.some(
    (layout) => normalizeName(layout.name) === normalizeName(name),
  );
  function save() {
    if (!row || full || duplicate || !name.trim()) return;
    // The server serializes all creations for this account and team by revision.
    let id = "layout-" + row.revision;
    while (row.layouts.some((layout) => layout.id === id)) id += "-";
    const layout = { id, name: name.trim(), columns: visible, wide };
    desk.save({ layouts: [...row.layouts, layout], active: id });
    setName("");
  }
  return (
    <section className="layoutControl">
      <strong>{t("My layouts")}</strong>
      <DeskStatus desk={desk} />
      {row && (
        <fieldset disabled={desk.busy || !!desk.problem}>
          <select
            aria-label={t("My layouts")}
            value={row.active ?? ""}
            onChange={(event) => {
              const layout = row.layouts.find((item) => item.id === event.target.value);
              desk.save({ active: layout?.id ?? null });
              onChange(layout?.columns ?? null);
              onWide(layout?.wide ?? false);
            }}
          >
            <option value="">{t("Default layout")}</option>
            {row.layouts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              checked={wide}
              onChange={(event) => onWide(event.target.checked)}
            />
            {t("Wide video")}
          </label>
          {active && (
            <div className="layoutActions">
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  desk.save({
                    layouts: row.layouts.map((item) =>
                      item.id === row.active ? { ...item, columns: visible, wide } : item,
                    ),
                  })
                }
              >
                {t("Update layout")}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  if (await confirm("Remove layout", t("Remove this layout from your account?"))) {
                    desk.save({
                      active: null,
                      layouts: row.layouts.filter((item) => item.id !== row.active),
                    });
                    onChange(null);
                    onWide(false);
                  }
                }}
              >
                {t("Remove layout")}
              </button>
            </div>
          )}
          <input
            type="text"
            aria-label={t("New layout name")}
            placeholder={t("New layout name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            disabled={full}
          />
          {full && <p role="status">{t("Remove a layout before adding another.")}</p>}
          {duplicate && <p role="status">{t("Choose a different layout name.")}</p>}
          <button
            className="primary"
            type="button"
            disabled={full || !name.trim() || duplicate}
            onClick={save}
          >
            {t("Save new layout")}
          </button>
        </fieldset>
      )}
    </section>
  );
}
export function PrivateFilters({
  desk,
  value,
  apply,
}: {
  desk: PersonalDesk;
  value: LibraryPlayFilters;
  apply: (value: LibraryPlayFilters) => void;
}) {
  const { t } = useLocale();
  const saved = desk.row?.filters;
  return (
    <details className="privateFilters">
      <summary>{t("Private workspace")}</summary>
      <p>
        {t(
          "Save one filter for your account on this team. Browser and team presets stay separate.",
        )}
      </p>
      <DeskStatus desk={desk} />
      <div className="layoutActions">
        <button
          type="button"
          className="secondary"
          disabled={!desk.row || desk.busy || !!desk.problem}
          onClick={() => desk.save({ filters: value })}
        >
          {t(saved ? "Replace private filter" : "Save private filter")}
        </button>
        {saved && (
          <>
            <button
              type="button"
              className="secondary"
              onClick={() => apply({ ...saved, custom_fields: saved.custom_fields ?? {} })}
            >
              {t("Restore private filter")}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={desk.busy || !!desk.problem}
              onClick={() => desk.save({ filters: null })}
            >
              {t("Remove private filter")}
            </button>
          </>
        )}
      </div>
    </details>
  );
}
