"use client";
import { useConfirm } from "../../components/confirmation";
import { Button } from "../../components/ui";

import SegmentedChoice, { playChoices } from "../../components/segmented-choice";

import { useEffect, useRef, useState } from "react";
import { apiJson, ApiResponseFallbackError } from "../../lib/api-client";
import type { PlayPreset } from "../../lib/types";
import {
  formatChoiceError,
  optionFields,
  usePlaybookOptions,
  type OptionField,
} from "./playbook-options";
import { useLocale, type TranslationKey } from "../../lib/locale";
import "../../app/playbook.css";

const fields = {
  O: [
    ["formation", "Formation"],
    ["motion", "Motion"],
    ["offense_call", "O# call"],
    ["modifier", "Add"],
    ["result", "Result"],
    ["receiver", "Receiver"],
    ["position", "Position"],
  ],
  D: [
    ["defense_call", "D# call"],
    ["alignment", "Alignment"],
    ["coverage", "Coverage"],
    ["blitz", "Blitz"],
    ["assignment", "Assignment"],
  ],
} as const;

export default function PlaybookManager({
  api,
  canEdit,
  onBusyChange,
  onDirtyChange,
}: {
  api: string;
  canEdit: boolean;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const errorLabel = (message: string | ApiResponseFallbackError) => {
    if (message instanceof ApiResponseFallbackError)
      return locale === "de"
        ? `Anfrage fehlgeschlagen (${message.status}). Bitte versuche es erneut.`
        : message.message;
    const known = [
      "Could not load playbook.",
      "Could not save preset.",
      "Could not remove preset.",
      "Could not load choices.",
      "Could not save choice.",
      "Could not remove choice.",
    ] as const;
    return known.includes(message as (typeof known)[number])
      ? t(message as TranslationKey)
      : message;
  };
  const { options, add, remove: removeOption, error: optionsError } = usePlaybookOptions(api);
  const [optionField, setOptionField] = useState<OptionField>("formation");
  const [optionValue, setOptionValue] = useState("");
  const optionFieldRef = useRef(optionField);
  optionFieldRef.current = optionField;
  async function addOption() {
    const field = optionField;
    const value = optionValue;
    if ((await add(field, value)) && optionFieldRef.current === field) {
      setOptionValue((current) => (current === value ? "" : current));
    }
  }
  const [presets, setPresets] = useState<PlayPreset[]>([]);
  const [unit, setUnit] = useState<"O" | "D">("O");
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<PlayPreset | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | ApiResponseFallbackError>("");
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
        if (active)
          setError(
            e instanceof ApiResponseFallbackError
              ? e
              : e instanceof Error
                ? e.message
                : "Could not load playbook.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, reload]);
  const available = presets.filter((preset) => preset.unit === unit);
  // Empty fields are omitted from the saved payload, so adding and clearing a
  // field must not leave the editor permanently dirty.
  const meaningfulFields = (draft: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(draft)
        .map(([key, value]) => [key, value.trim()])
        .filter(([, value]) => value),
    );
  const baseline = editing?.fields ?? {};
  const currentFields = meaningfulFields(values);
  const baselineFields = meaningfulFields(baseline);
  const dirty =
    name.trim() !== (editing?.name.trim() ?? "") ||
    [...new Set([...Object.keys(currentFields), ...Object.keys(baselineFields)])].some(
      (key) => currentFields[key] !== baselineFields[key],
    );
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  const confirm = useConfirm();
  function mayDiscard() {
    return !dirty || confirm("Discard preset changes", t("Discard unsaved preset changes?"));
  }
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
      setError(
        e instanceof ApiResponseFallbackError
          ? e
          : e instanceof Error
            ? e.message
            : "Could not save preset.",
      );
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
      setError(
        e instanceof ApiResponseFallbackError
          ? e
          : e instanceof Error
            ? e.message
            : "Could not remove preset.",
      );
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <section className="playbook" aria-label={t("Team playbook")}>
      <h2>{t("Team playbook")}</h2>
      <h3>{t("Field choices")}</h3>
      <label>
        {t("Field")}
        <select value={optionField} onChange={(e) => setOptionField(e.target.value as OptionField)}>
          {optionFields.map(([key, label]) => (
            <option key={key} value={key}>
              {t(label)}
            </option>
          ))}
        </select>
      </label>
      {optionsError && <p role="alert">{formatChoiceError(optionsError, locale, t)}</p>}
      <ul>
        {options
          .filter((item) => item.field === optionField)
          .map((item) => (
            <li key={item.id}>
              {item.value}
              {canEdit && (
                <Button
                  variant="secondary"
                  type="button"
                  aria-label={locale === "de" ? `${item.value} löschen` : `Delete ${item.value}`}
                  onClick={() => void removeOption(item.id)}
                >
                  {t("Delete")}
                </Button>
              )}
            </li>
          ))}
      </ul>
      {canEdit && (
        <div className="playbookSave">
          <input
            aria-label={t("New field choice")}
            maxLength={120}
            value={optionValue}
            onChange={(e) => setOptionValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addOption();
              }
            }}
          />
          <Button
            variant="secondary"
            type="button"
            disabled={!optionValue.trim()}
            onClick={() => {
              void addOption();
            }}
          >
            {t("Add choice")}
          </Button>
        </div>
      )}
      <p>{t("Prepare reusable plays for logging across your team’s games.")}</p>
      <SegmentedChoice
        label={t("Unit")}
        value={unit}
        options={playChoices.unit}
        required
        disabled={busy}
        onChange={async (next) => {
          if (!(await mayDiscard())) return;
          setUnit(next as "O" | "D");
          setValues({});
          setName("");
          setEditing(null);
        }}
      />
      {loading ? (
        <p role="status">{t("Loading playbook…")}</p>
      ) : error && !presets.length ? (
        <Button variant="secondary" type="button" onClick={() => setReload((n) => n + 1)}>
          {t("Retry loading playbook")}
        </Button>
      ) : null}
      {error && <p role="alert">{errorLabel(error)}</p>}
      {!loading && !error && !available.length && (
        <p>{t(unit === "O" ? "No offensive presets yet." : "No defensive presets yet.")}</p>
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
                <Button
                  variant="secondary"
                  type="button"
                  disabled={busy}
                  aria-label={locale === "de" ? `${preset.name} bearbeiten` : `Edit ${preset.name}`}
                  onClick={async () => {
                    if (editing?.id === preset.id || !(await mayDiscard())) return;
                    setEditing(preset);
                    setName(preset.name);
                    setValues({ ...preset.fields });
                  }}
                >
                  {t("Edit")}
                </Button>
              )}
              {canEdit && (
                <Button
                  variant="secondary"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (editing?.id !== preset.id || (await mayDiscard())) void remove(preset.id);
                  }}
                  aria-label={locale === "de" ? `${preset.name} löschen` : `Delete ${preset.name}`}
                >
                  {t("Delete")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && !loading && (
        <>
          <h3>{t(editing ? "Edit preset" : "Add preset")}</h3>
          <div className="playbookFields">
            {fields[unit].map(([field, label]) => {
              const parents = field === "offense_call" && values.formation ? ["formation"] : [];
              const suggestions = [
                ...new Set([
                  ...options.filter((item) => item.field === field).map((item) => item.value),
                  ...available
                    .filter((item) => parents.every((key) => item.fields[key] === values[key]))
                    .map((item) => item.fields[field])
                    .filter(Boolean),
                ]),
              ].sort();
              return (
                <label key={field}>
                  {t(label)}
                  <input
                    maxLength={120}
                    disabled={busy}
                    value={values[field] ?? ""}
                    list={`manager-${unit}-${field}`}
                    onChange={(e) =>
                      setValues((current) => ({
                        ...current,
                        [field]: e.target.value,
                      }))
                    }
                  />
                  <datalist id={`manager-${unit}-${field}`}>
                    {suggestions.map((option) => (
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
              aria-label={t("Preset name")}
              maxLength={120}
              placeholder={t("Name this play")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              variant="secondary"
              type="button"
              disabled={busy || !name.trim() || !Object.values(values).some((v) => v.trim())}
              onClick={() => void save()}
            >
              {t(editing ? "Update preset" : "Save preset")}
            </Button>
            {editing && (
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (!(await mayDiscard())) return;
                  setEditing(null);
                  setName("");
                  setValues({});
                }}
              >
                {t("Cancel edit")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
