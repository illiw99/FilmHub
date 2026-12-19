"use client";
import { Button } from "../../_shared/ui/ui";

import { useEffect, useState } from "react";
import { useLocale } from "../../_shared/locale";
import type { LibraryPlayFilters } from "./all-plays";

type View = { id: string; name: string; filters: LibraryPlayFilters };

function readViews(storageKey: string): View[] {
  const data = JSON.parse(localStorage.getItem(storageKey) || "[]");
  return Array.isArray(data)
    ? data.filter(
        (view) =>
          view &&
          typeof view.id === "string" &&
          typeof view.name === "string" &&
          view.filters &&
          typeof view.filters.query === "string" &&
          view.filters.fields &&
          Array.isArray(view.filters.exact) &&
          ["General", "Offense", "Defense"].includes(view.filters.group) &&
          Array.isArray(view.filters.sessions) &&
          typeof view.filters.type === "string" &&
          Array.isArray(view.filters.sessionTags) &&
          Array.isArray(view.filters.playTags),
      )
    : [];
}

export default function SavedViews({
  teamKey,
  canEdit,
  filters,
  onRestore,
}: {
  teamKey: string;
  canEdit: boolean;
  filters: LibraryPlayFilters;
  onRestore: (filters: LibraryPlayFilters) => void;
}) {
  const { t } = useLocale();
  const storageKey = `filmhub:saved-views:v1:${teamKey}`;
  const [views, setViews] = useState<View[]>(() => {
    try {
      return readViews(storageKey);
    } catch {
      return [];
    }
  });
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState(false);
  const current = views.find((view) => view.id === selected);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea !== localStorage || (event.key !== storageKey && event.key !== null))
        return;
      try {
        setViews(readViews(storageKey));
      } catch {
        setError(true);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);
  function write(update: (latest: View[]) => View[]) {
    try {
      const next = update(readViews(storageKey));
      localStorage.setItem(storageKey, JSON.stringify(next));
      setViews(next);
      setError(false);
      return true;
    } catch {
      setError(true);
      return false;
    }
  }
  return (
    <div className="savedViews">
      <label>
        {t("Saved views")}
        <select
          aria-label={t("Saved views")}
          value={selected}
          onChange={(event) => {
            setSelected(event.target.value);
            setName(views.find((view) => view.id === event.target.value)?.name || "");
          }}
        >
          <option value="">{t("Choose view")}</option>
          {views.map((view) => (
            <option key={view.id} value={view.id}>
              {view.name}
            </option>
          ))}
        </select>
      </label>
      <Button
        type="button"
        variant="secondary"
        disabled={!current}
        aria-label={t("Load view")}
        title={t("Load view")}
        onClick={() => current && onRestore(structuredClone(current.filters))}
      >
        ↺
      </Button>
      {canEdit && (
        <>
          <label>
            {t("View name")}
            <input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <Button
            type="button"
            variant="secondary"
            disabled={!name.trim() || !teamKey}
            aria-label={t("Save view")}
            title={t("Save view")}
            onClick={() => {
              const view = {
                id: crypto.randomUUID(),
                name: name.trim(),
                filters: structuredClone(filters),
              };
              if (write((latest) => [...latest, view])) setSelected(view.id);
            }}
          >
            +
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!current || !name.trim()}
            aria-label={t("Rename view")}
            title={t("Rename view")}
            onClick={() =>
              write((latest) =>
                latest.map((view) =>
                  view.id === selected ? { ...view, name: name.trim() } : view,
                ),
              )
            }
          >
            ✎
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!current}
            aria-label={t("Delete view")}
            title={t("Delete view")}
            onClick={() => {
              if (write((latest) => latest.filter((view) => view.id !== selected))) {
                setSelected("");
                setName("");
              }
            }}
          >
            ×
          </Button>
        </>
      )}
      {error && <span role="alert">{t("Could not save views in this browser.")}</span>}
    </div>
  );
}
