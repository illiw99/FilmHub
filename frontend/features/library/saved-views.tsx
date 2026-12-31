"use client";
import { validValues } from "../../lib/play-fields";
import { useEffect, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import SegmentedChoice from "../../components/segmented-choice";
import { IconButton } from "../../components/ui";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { LibraryPlayFilters } from "./library-filters";

type Preset = { id: string; name: string; filters: LibraryPlayFilters; revision?: number };
type Command = "create" | "rename" | "replace" | "delete";

export function validPreset(item: Preset) {
  const f = item?.filters;
  return (
    !!item &&
    typeof item.id === "string" &&
    !!item.id &&
    typeof item.name === "string" &&
    !!f &&
    typeof f.query === "string" &&
    typeof f.type === "string" &&
    validValues(f.custom_fields) &&
    !!f.fields &&
    typeof f.fields === "object" &&
    !Array.isArray(f.fields) &&
    Object.values(f.fields).every((value) => typeof value === "string") &&
    [f.exact, f.sessions, f.sessionTags, f.playTags].every(
      (list) => Array.isArray(list) && list.every((value) => typeof value === "string"),
    ) &&
    ["General", "Offense", "Defense"].includes(f.group)
  );
}

function readLocal(key: string): Preset[] {
  const items = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (!Array.isArray(items) || !items.every(validPreset)) throw new Error();
  return items;
}

export default function SavedViews({
  api,
  teamKey,
  ownerKey,
  active,
  canEdit,
  filters,
  onRestore,
}: {
  api: string;
  teamKey: string;
  ownerKey: string;
  active: boolean;
  canEdit: boolean;
  filters: LibraryPlayFilters;
  onRestore: (filters: LibraryPlayFilters) => void;
}) {
  const { t } = useLocale();
  const storageKey = "filmhub:filter-presets:v2:" + ownerKey;
  const legacyKey = "filmhub:saved-views:v1:" + teamKey;
  const endpoint = api + "/api/filter-presets";
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [shared, setShared] = useState(false);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selected, setSelected] = useState("");
  const [nameDraft, setNameDraft] = useState<{ value: string; original?: Preset }>();
  const [error, setError] = useState<TranslationKey>();
  const [status, setStatus] = useState<TranslationKey>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const [reload, setReload] = useState(0);
  // A pristine input follows the latest selection. Never rebase an unsaved
  // rename onto a different revision after a refresh or a storage event.
  const latest = presets.find((item) => item.id === selected);
  const staleDraft = !!nameDraft && JSON.stringify(nameDraft.original) !== JSON.stringify(latest);
  const current = staleDraft ? undefined : latest;
  const name = nameDraft?.value ?? current?.name ?? "";
  const busy = loading || saving;
  const writable = !shared || canEdit;
  const scopeHint = !shared
    ? "Private in this browser."
    : canEdit
      ? "Shared with this team."
      : "Team presets · read only";
  const confirm = useConfirm(JSON.stringify([storageKey, shared, selected, current?.revision]));

  useEffect(() => {
    if (!active || writing.current) return;
    setStatus(undefined);
    if (!shared) {
      function sync() {
        try {
          setPresets(readLocal(storageKey));
          setLegacyAvailable(!!localStorage.getItem(legacyKey));
          setError(undefined);
        } catch {
          setError("Could not access presets in this browser.");
        }
      }
      function changed(event: StorageEvent) {
        if (event.key === storageKey || event.key === legacyKey || event.key === null) sync();
      }
      sync();
      window.addEventListener("storage", changed);
      return () => window.removeEventListener("storage", changed);
    }
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    void apiJson<Preset[]>(endpoint, { signal })
      .then((items) => {
        if (signal.aborted) return;
        if (
          !Array.isArray(items) ||
          !items.every((item) => validPreset(item) && Number.isInteger(item.revision))
        )
          throw new Error();
        setPresets(items);
        setError(undefined);
      })
      .catch(() => {
        if (!signal.aborted) {
          setPresets([]);
          setError("Could not load coach filters.");
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, shared, endpoint, storageKey, legacyKey, reload]);

  // v1 filters have no owner. Never show them to a signed-in account until
  // someone explicitly imports them. Keep the source if parsing or storage fails.
  function importPrevious() {
    try {
      const currentItems = readLocal(storageKey);
      const old = readLocal(legacyKey);
      const imported = [...currentItems];
      for (const item of old) {
        const duplicate = imported.find((existing) => existing.id === item.id);
        if (!duplicate) imported.push(item);
        else if (JSON.stringify(duplicate) !== JSON.stringify(item))
          imported.push({ ...item, id: crypto.randomUUID() });
      }
      localStorage.setItem(storageKey, JSON.stringify(imported));
      localStorage.removeItem(legacyKey);
      setLegacyAvailable(false);
      setPresets(imported);
      setError(undefined);
      setStatus("Presets imported.");
    } catch {
      setError("Could not import presets. The original filters are unchanged.");
    }
  }

  function choose(id: string) {
    setSelected(id);
    setNameDraft(undefined);
    setStatus(undefined);
  }
  async function save(command: Command) {
    const original = command === "create" ? undefined : current;
    if (!writable || busy || (!original && command !== "create")) return;
    if (
      shared &&
      original &&
      (command === "delete" || command === "replace") &&
      !(await confirm(
        command === "delete" ? "Delete preset" : "Replace filters",
        original.name + " · " + t("This affects everyone on this team."),
        command === "delete",
      ))
    )
      return;
    // Renaming must not implicitly replace a preset with the current filters.
    const next = {
      name: command === "replace" && original ? original.name : name.trim(),
      filters: command === "rename" && original ? original.filters : filters,
    };
    setError(undefined);
    setStatus(undefined);
    try {
      let saved: Preset | undefined;
      // Concurrent local tabs may have added a preset since this panel opened.
      const items = shared ? presets : readLocal(storageKey);
      if (
        !shared &&
        original &&
        JSON.stringify(items.find((item) => item.id === original.id)) !== JSON.stringify(original)
      ) {
        setError("This preset changed. Refresh the list and try again.");
        return;
      }
      if (shared) {
        writing.current = true;
        setSaving(true);
        const url = original ? endpoint + "/" + encodeURIComponent(original.id) : endpoint;
        if (command === "delete" && original) {
          await apiJson(url + "?revision=" + original.revision, { method: "DELETE" });
        } else {
          saved = await apiJson<Preset>(url, {
            method: original ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(original ? { ...next, revision: original.revision } : next),
          });
          if (!validPreset(saved) || !Number.isInteger(saved.revision)) throw new Error();
        }
      } else if (command !== "delete") {
        saved = { ...next, id: original?.id || crypto.randomUUID() };
      }
      const updated = items.filter((item) => item.id !== original?.id);
      if (saved) updated.push(saved);
      if (!shared) localStorage.setItem(storageKey, JSON.stringify(updated));
      setPresets(updated);
      choose(saved?.id || "");
      setStatus(command === "delete" ? "Preset deleted." : "Preset saved.");
    } catch (reason) {
      setError(
        !shared
          ? "Could not access presets in this browser."
          : reason instanceof ApiResponseError && [404, 409].includes(reason.status)
            ? "This preset changed. Refresh the list and try again."
            : "Could not save preset.",
      );
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="savedViews">
      <div className="presetScope">
        <span role="status">{t(status ?? (loading ? "Loading presets…" : scopeHint))}</span>
        <SegmentedChoice
          label={t("Filter scope")}
          required
          showLabel={false}
          disabled={saving}
          options={[
            { value: "local", label: "My filters" },
            { value: "shared", label: "Coach filters" },
          ]}
          value={shared ? "shared" : "local"}
          onChange={(value) => {
            setShared(value === "shared");
            setPresets([]);
            choose("");
            setError(undefined);
            setLoading(false);
          }}
        />
      </div>
      <div className="savedViewTools">
        <label>
          {t("Filter presets")}
          <select
            aria-label={t("Filter presets")}
            value={current?.id || ""}
            disabled={busy}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">{t(presets.length ? "Choose preset" : "No presets yet")}</option>
            {presets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <IconButton
          disabled={busy || !current}
          label={t("Apply preset")}
          onClick={() => current && onRestore(structuredClone(current.filters))}
        >
          <ActionIcon name="check" />
        </IconButton>
        <IconButton
          disabled={!writable || busy || !current}
          label={t("Delete preset")}
          onClick={() => void save("delete")}
        >
          <ActionIcon name="trash" />
        </IconButton>
      </div>
      <div className="savedViewTools">
        <label>
          {t("Preset name")}
          <input
            value={name}
            disabled={!writable || busy}
            maxLength={120}
            onChange={(event) => {
              const value = event.target.value;
              setNameDraft(
                value === current?.name
                  ? undefined
                  : { value, original: nameDraft?.original ?? current },
              );
              setStatus(undefined);
            }}
          />
        </label>
        <IconButton
          disabled={!writable || busy || !name.trim()}
          label={t("Save new preset")}
          onClick={() => void save("create")}
        >
          <ActionIcon name="save" />
        </IconButton>
        <IconButton
          disabled={!writable || busy || !current || !name.trim() || name.trim() === current.name}
          label={t("Rename preset")}
          onClick={() => void save("rename")}
        >
          <ActionIcon name="rename" />
        </IconButton>
        <IconButton
          disabled={!writable || busy || !current}
          label={t("Replace filters")}
          onClick={() => void save("replace")}
        >
          <ActionIcon name="refresh" />
        </IconButton>
      </div>
      {legacyAvailable && !shared && (
        <div className="notice">
          {t("This browser has older filters for this team without an account.")}
          <button type="button" className="secondary" onClick={importPrevious}>
            {t("Import to My filters")}
          </button>
        </div>
      )}
      {staleDraft && !error && (
        <div className="notice" role="alert">
          {t("This preset changed. Select it again or save your draft as a new preset.")}
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {t(error)}
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              choose("");
              setReload((n) => n + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </div>
      )}
    </div>
  );
}
