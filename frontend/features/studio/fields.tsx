"use client";

import { createContext, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { Film } from "../../lib/types";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import "./fields.css";

export {
  customDraft,
  fieldKey,
  customKey,
  fieldId,
  patchCustom,
  choiceLabel,
  matchesCustom,
} from "../../lib/play-fields";
export type { CustomKey, CustomValues, TeamField } from "../../lib/play-fields";
import {
  validField,
  coversPlayFields,
  choiceLabel,
  fieldKey,
  type CustomValues,
  type TeamField,
} from "../../lib/play-fields";

export function useFieldCatalog(api: string, owner: string | null, films: Film[]) {
  const [catalog, setCatalog] = useState<{
    owner: string;
    fields: TeamField[];
    failed?: boolean;
  }>();
  const current = catalog?.owner === owner ? catalog : undefined;
  // A PATCH, poll or detached editor can bring back values created by another coach.
  // Block exports in that very render, before the refresh request starts.
  const loading = useMemo(
    () => !current || (!current.failed && !coversPlayFields(current.fields, films)),
    [current, films],
  );
  const checkCatalog = useEffectEvent(
    (fields: TeamField[]) =>
      Array.isArray(fields) && fields.every(validField) && coversPlayFields(fields, films),
  );
  useEffect(() => {
    if (!owner || !loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiJson<TeamField[]>(api + "/api/fields", { signal })
      .then((fields) => {
        if (signal.aborted) return;
        if (!checkCatalog(fields)) throw new Error();
        setCatalog({ owner, fields });
      })
      .catch(() => {
        if (!signal.aborted)
          setCatalog((previous) => ({
            owner,
            fields: previous?.owner === owner ? previous.fields : [],
            failed: true,
          }));
      });
    return () => controller.abort();
  }, [api, owner, loading]);
  return {
    fields: current?.fields ?? [],
    failed: !!current?.failed,
    loading,
    retry: () => setCatalog(undefined),
    async create(label: string, options: string[]) {
      const field = await apiJson<TeamField>(api + "/api/fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, kind: "choice", options }),
      });
      if (!validField(field)) throw new Error();
      setCatalog((previous) =>
        previous?.owner === owner && !previous.fields.some((item) => item.id === field.id)
          ? { ...previous, fields: [...previous.fields, field] }
          : previous,
      );
    },
  };
}

export const FieldContext = createContext<ReturnType<typeof useFieldCatalog> | null>(null);
export function useFields() {
  const value = useContext(FieldContext);
  if (!value) throw new Error("Missing field catalog");
  return value;
}

export function TeamFieldControl({
  field,
  value,
  onChange,
  disabled,
  label,
  filter = false,
}: {
  field: TeamField;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  label?: string;
  filter?: boolean;
}) {
  const { t } = useLocale();
  const control = (
    <select
      aria-label={label ?? field.label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{t(filter ? "Any value" : "Unset")}</option>
      {value && !field.options.some((option) => option.id === value) && (
        <option value={value} disabled>
          {value}
        </option>
      )}
      {field.options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  );
  return label ? (
    control
  ) : (
    <label className="teamField">
      {field.label}
      {control}
    </label>
  );
}

export function setCustomValue(values: CustomValues, id: string, value: string) {
  const next = { ...values };
  if (value) next[id] = value;
  else delete next[id];
  return next;
}
export function useCustomChips(values: CustomValues, set: (values: CustomValues) => void) {
  const { fields } = useFields();
  const { t } = useLocale();
  return Object.entries(values).map(([id, value]) => {
    const field = fields.find((field) => field.id === id);
    return {
      key: fieldKey(id),
      label: field ? field.label + ": " + choiceLabel(field, value) : t("Unavailable field"),
      remove: () => set(setCustomValue(values, id, "")),
    };
  });
}

export function FieldManager() {
  const { fields, create, loading, failed } = useFields();
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  return (
    <details className="teamFieldManager">
      <summary>{t("Team fields")}</summary>
      {loading && <p role="status">{t("Loading fields…")}</p>}
      {!!fields.length && (
        <ul>
          {fields.map((field) => (
            <li key={field.id}>
              <strong>{field.label}</strong> · {field.options.map((item) => item.label).join(" · ")}
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          const form = event.currentTarget;
          const data = new FormData(form);
          const label = String(data.get("label")).trim();
          const options = String(data.get("options"))
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean);
          setError("");
          setSaved("");
          if (
            !label ||
            !options.length ||
            options.length > 100 ||
            options.some((option) => option.length > 120) ||
            new Set(options.map((option) => option.toLowerCase())).size !== options.length
          ) {
            setError(
              t("Enter a field name and up to 100 distinct choices of 120 characters or fewer."),
            );
            return;
          }
          setBusy(true);
          try {
            await create(label, options);
            form.reset();
            setSaved(label);
            requestAnimationFrame(() => form.querySelector("input")?.focus());
          } catch (error) {
            setError(
              error instanceof ApiResponseError && error.status === 409
                ? t("A field with this name already exists.")
                : t("Could not save field. Check the name and choices and try again."),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {t("Field name")}
          <input name="label" required maxLength={120} disabled={busy} />
        </label>
        <label>
          {t("Choices, one per line")}
          <textarea name="options" required rows={3} disabled={busy} maxLength={12100} />
        </label>
        <button type="submit" className="primary" disabled={failed || busy || loading}>
          {t(busy ? "Saving…" : "Add field")}
        </button>
      </form>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {saved && (
        <p role="status">
          {t("Saved")} · {saved}
        </p>
      )}
    </details>
  );
}
