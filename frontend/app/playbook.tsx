"use client";

import { useEffect, useMemo, useState } from "react";
import { apiJson } from "./api-client";
import type { Film, PlayPreset } from "./types";
import "./playbook.css";

type Props = {
  api: string;
  film: Film;
  canEdit: boolean;
  values: Record<string, string>;
  onApply: (fields: Record<string, string>) => void;
};

const pages = [
  { unit: "O", title: "Offense", fields: ["formation", "offense_call"] },
  { unit: "D", title: "Defense", fields: ["defense_call", "alignment", "coverage"] },
] as const;
const labels: Record<string, string> = {
  formation: "Formation",
  offense_call: "O# call",
  modifier: "Modifier",
  side: "Side",
  receiver: "Receiver",
  defense_call: "D# call",
  alignment: "Alignment",
  coverage: "Coverage",
  blitz: "Blitz",
};

export default function Playbook({ api, film, canEdit, values, onApply }: Props) {
  const [presets, setPresets] = useState<PlayPreset[]>([]);
  const [unit, setUnit] = useState<"O" | "D">(film.scout?.unit === "D" ? "D" : "O");
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const currentPage = pages.find((page) => page.unit === unit)!;
  const available = presets.filter((preset) => preset.unit === unit);
  const preset = available.find((item) => item.id === selected);
  const options = useMemo(
    () =>
      Object.fromEntries(
        currentPage.fields.map((field) => [
          field,
          [...new Set(available.map((item) => item.fields[field]).filter(Boolean))].sort(),
        ]),
      ),
    [available, currentPage],
  );

  async function refresh() {
    setPresets(await apiJson<PlayPreset[]>(`${api}/api/playbook`));
  }
  useEffect(() => {
    void refresh().catch((e) =>
      setError(e instanceof Error ? e.message : "Could not load playbook."),
    );
  }, [api]);
  useEffect(() => {
    setUnit(film.scout?.unit === "D" ? "D" : "O");
    setSelected("");
  }, [film.id, film.scout?.unit]);

  async function savePreset() {
    setError("");
    try {
      const created = await apiJson<PlayPreset>(`${api}/api/playbook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          unit,
          name,
          fields: Object.fromEntries(
            currentPage.fields
              .map((field) => [field, values[field] ?? ""])
              .filter(([, value]) => value),
          ),
        }),
      });
      setPresets((items) => [...items, created]);
      setSelected(created.id);
      setName("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save preset.");
    }
  }

  async function removePreset() {
    if (!preset) return;
    setError("");
    try {
      await apiJson(`${api}/api/playbook/${preset.id}`, { method: "DELETE" });
      setPresets((items) => items.filter((item) => item.id !== preset.id));
      setSelected("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove preset.");
    }
  }

  return (
    <section className="playbook" aria-label={`Playbook for ${film.title}`}>
      <h3>Playbook · {film.title}</h3>
      <div role="tablist" aria-label="Playbook unit">
        {pages.map((page) => (
          <button
            key={page.unit}
            type="button"
            role="tab"
            aria-selected={unit === page.unit}
            onClick={() => {
              setUnit(page.unit);
              setSelected("");
              onApply({ unit: page.unit });
            }}
          >
            {page.title}
          </button>
        ))}
      </div>
      {canEdit && values.unit && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setSelected("");
            onApply({ unit: "" });
          }}
        >
          Clear unit
        </button>
      )}
      {canEdit ? (
        <>
          <label>
            Preset
            <select
              value={selected}
              onChange={(event) => {
                const id = event.target.value;
                setSelected(id);
                const match = available.find((item) => item.id === id);
                if (match)
                  onApply({
                    unit,
                    ...Object.fromEntries(
                      currentPage.fields.map((field) => [field, match.fields[field] ?? ""]),
                    ),
                  });
              }}
            >
              <option value="">Choose a play…</option>
              {available.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <div className="playbookFields">
            {currentPage.fields.map((field, index) => {
              const parents = currentPage.fields.slice(0, index).filter((parent) => values[parent]);
              const allowed = parents.length
                ? [
                    ...new Set(
                      available
                        .filter((item) =>
                          parents.every((parent) => item.fields[parent] === values[parent]),
                        )
                        .map((item) => item.fields[field])
                        .filter(Boolean),
                    ),
                  ].sort()
                : (options[field] ?? []);
              return (
                <label key={field}>
                  {labels[field]}
                  <input
                    maxLength={120}
                    name={field}
                    value={values[field] ?? ""}
                    list={`playbook-${unit}-${field}`}
                    onChange={(event) =>
                      onApply({
                        unit,
                        [field]: event.target.value,
                        ...Object.fromEntries(
                          currentPage.fields.slice(index + 1).map((child) => [child, ""]),
                        ),
                      })
                    }
                  />
                  <datalist id={`playbook-${unit}-${field}`}>
                    {allowed.map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                </label>
              );
            })}
          </div>
          <div className="playbookSave">
            <input
              aria-label="New preset name"
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Name this play"
            />
            <button type="button" disabled={!name.trim()} onClick={() => void savePreset()}>
              Save preset
            </button>
            {preset && (
              <button type="button" onClick={() => void removePreset()}>
                Delete preset
              </button>
            )}
          </div>
        </>
      ) : (
        <p>
          {unit === "O"
            ? film.formation || film.offense_call
            : film.defense_call || "No play selected"}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
