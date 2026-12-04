"use client";

import { useEffect, useState } from "react";
import { apiJson } from "./api-client";
import type { PlayPreset } from "./types";
import "./playbook.css";

const fields = {
  O: [
    ["formation", "Formation"],
    ["offense_call", "O# call"],
  ],
  D: [
    ["defense_call", "D# call"],
    ["alignment", "Alignment"],
    ["coverage", "Coverage"],
  ],
} as const;

export default function PlaybookManager({
  api,
  canEdit,
  onBusyChange,
}: {
  api: string;
  canEdit: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [presets, setPresets] = useState<PlayPreset[]>([]);
  const [unit, setUnit] = useState<"O" | "D">("O");
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<PlayPreset | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    apiJson<PlayPreset[]>(`${api}/api/playbook`)
      .then((items) => {
        if (active) setPresets(items);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Could not load playbook.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, reload]);
  const available = presets.filter((preset) => preset.unit === unit);
  async function save() {
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const created = await apiJson<PlayPreset>(
        `${api}/api/playbook${editing ? `/${editing.id}` : ""}`,
        {
          method: editing ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            unit,
            name,
            position: editing?.position ?? 0,
            fields: Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim())),
          }),
        },
      );
      setPresets((items) =>
        editing
          ? items.map((item) => (item.id === editing.id ? created : item))
          : [...items, created],
      );
      setEditing(null);
      setName("");
      setValues({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save preset.");
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      await apiJson(`${api}/api/playbook/${id}`, { method: "DELETE" });
      setPresets((items) => items.filter((item) => item.id !== id));
      if (editing?.id === id) {
        setEditing(null);
        setName("");
        setValues({});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove preset.");
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <section className="playbook" aria-label="Team playbook">
      <h2>Team playbook</h2>
      <p>Prepare reusable plays for logging across your team’s games.</p>
      <label htmlFor="playbook-manager-unit">Unit</label>
      <select
        id="playbook-manager-unit"
        disabled={busy}
        value={unit}
        onChange={(e) => {
          setUnit(e.target.value as "O" | "D");
          setValues({});
          setName("");
          setEditing(null);
        }}
      >
        <option value="O">Offense</option>
        <option value="D">Defense</option>
      </select>
      {loading ? (
        <p role="status">Loading playbook…</p>
      ) : error && !presets.length ? (
        <button type="button" onClick={() => setReload((n) => n + 1)}>
          Retry loading playbook
        </button>
      ) : null}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !available.length && (
        <p>No {unit === "O" ? "offensive" : "defensive"} presets yet.</p>
      )}
      {available.length > 0 && (
        <ul>
          {available.map((preset) => (
            <li key={preset.id}>
              <strong>{preset.name}</strong>
              {" — "}
              {fields[unit]
                .map(([key]) => preset.fields[key])
                .filter(Boolean)
                .join(" / ")}
              {canEdit && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Edit ${preset.name}`}
                  onClick={() => {
                    setEditing(preset);
                    setName(preset.name);
                    setValues({ ...preset.fields });
                  }}
                >
                  Edit
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(preset.id)}
                  aria-label={`Delete ${preset.name}`}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && !loading && (
        <>
          <h3>{editing ? "Edit preset" : "Add preset"}</h3>
          <div className="playbookFields">
            {fields[unit].map(([field, label], index) => {
              const parents = fields[unit]
                .slice(0, index)
                .map(([key]) => key)
                .filter((key) => values[key]);
              const options = [
                ...new Set(
                  available
                    .filter((item) => parents.every((key) => item.fields[key] === values[key]))
                    .map((item) => item.fields[field])
                    .filter(Boolean),
                ),
              ].sort();
              return (
                <label key={field}>
                  {label}
                  <input
                    maxLength={120}
                    disabled={busy}
                    value={values[field] ?? ""}
                    list={`manager-${unit}-${field}`}
                    onChange={(e) =>
                      setValues((current) => ({
                        ...current,
                        [field]: e.target.value,
                        ...Object.fromEntries(
                          fields[unit].slice(index + 1).map(([key]) => [key, ""]),
                        ),
                      }))
                    }
                  />
                  <datalist id={`manager-${unit}-${field}`}>
                    {options.map((option) => (
                      <option key={option} value={option} />
                    ))}
                  </datalist>
                </label>
              );
            })}
          </div>
          <div className="playbookSave">
            <input
              disabled={busy}
              aria-label="Preset name"
              maxLength={120}
              placeholder="Name this play"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              disabled={busy || !name.trim() || !Object.values(values).some((v) => v.trim())}
              onClick={() => void save()}
            >
              {editing ? "Update preset" : "Save preset"}
            </button>
            {editing && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(null);
                  setName("");
                  setValues({});
                }}
              >
                Cancel edit
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
