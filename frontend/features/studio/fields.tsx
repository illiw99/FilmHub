"use client";

import { createContext, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import {
  defaultCatalog,
  profiles,
  validCatalog,
  playTerms,
  type Catalog,
  type Setup,
} from "./templates";
import TemplateManager from "./template-manager";
import type { Film, Game } from "../../lib/types";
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
  parseValue,
  coversPlayFields,
  choiceLabel,
  fieldKey,
  type CustomValues,
  type TeamField,
} from "../../lib/play-fields";

export function useFieldCatalog(
  api: string,
  owner: string | null,
  films: Film[],
  games: Game[],
  gameId: string,
) {
  const { locale } = useLocale();
  const [catalog, setCatalog] = useState<{
    owner: string;
    fields: TeamField[];
    templates: Catalog;
    failed?: boolean;
    refreshing?: boolean;
  }>();
  const current = catalog?.owner === owner ? catalog : undefined;
  // A PATCH, poll or detached editor can bring back values created by another coach.
  // Block exports in that very render, before the refresh request starts.
  const loading = useMemo(
    () =>
      !current ||
      !!current.refreshing ||
      (!current.failed && !coversPlayFields(current.fields, films)),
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
    Promise.all([
      apiJson<TeamField[]>(api + "/api/fields", { signal }),
      apiJson<Catalog>(api + "/api/templates", { signal }),
    ])
      .then(([fields, templates]) => {
        if (signal.aborted) return;
        if (!checkCatalog(fields) || !validCatalog(templates)) throw new Error();
        setCatalog({ owner, fields, templates });
      })
      .catch(() => {
        if (!signal.aborted)
          setCatalog((previous) => ({
            owner,
            fields: previous?.owner === owner ? previous.fields : [],
            templates: previous?.owner === owner ? previous.templates : defaultCatalog,
            failed: true,
          }));
      });
    return () => controller.abort();
  }, [api, owner, loading]);
  const templates = current?.templates ?? defaultCatalog;
  const ready = !loading && !current?.failed;
  const profileFor = useMemo(
    () => profiles(templates, current?.fields ?? [], games, locale, ready),
    [templates, current?.fields, games, locale, ready],
  );
  const profile = profileFor(gameId);
  async function saveSetup(setup: Setup, season: string, source: string) {
    const next = await apiJson<Catalog>(api + "/api/templates" + (season ? "/seasons" : ""), {
      method: season ? "POST" : "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        revision: templates.revision,
        ...setup,
        ...(season ? { season, source_season: source } : {}),
      }),
    });
    if (!validCatalog(next)) throw new Error();
    setCatalog((previous) =>
      previous?.owner === owner ? { ...previous, templates: next } : previous,
    );
  }
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    const refresh = () => {
      apiJson<Catalog>(api + "/api/templates", { signal: controller.signal })
        .then((next) => {
          if (!controller.signal.aborted && validCatalog(next))
            setCatalog((previous) =>
              previous?.owner === owner && previous.templates.revision <= next.revision
                ? { ...previous, templates: next }
                : previous,
            );
        })
        .catch(() => {
          /* Keep the last complete catalog. A stale write fails its revision check. */
        });
    };
    window.addEventListener("filmhub-calls", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("filmhub-calls", refresh);
    };
  }, [api, owner]);
  return {
    templates,
    async previousSetup(revision: number) {
      const data = await apiJson<Catalog>(api + "/api/templates?revision=" + revision);
      if (!validCatalog(data) || data.revision !== revision) throw new Error();
      return data;
    },
    saveSetup,
    definitions: current?.fields ?? [],
    profileFor,
    profile,
    terms: playTerms(profile, locale),
    fields: profile.fields,
    ready,
    failed: !!current?.failed,
    loading,
    // Keep known labels and field IDs for any selections and pending edits during retry.
    retry: () =>
      setCatalog((previous) =>
        previous?.owner === owner ? { ...previous, failed: false, refreshing: true } : previous,
      ),
    async create(label: string, kind: TeamField["kind"], options: string[]) {
      const field = await apiJson<TeamField>(api + "/api/fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, kind, options }),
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
  filterFilms,
}: {
  field: TeamField;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  label?: string;
  filterFilms?: Film[];
}) {
  const { t, locale } = useLocale();
  const accessibleName = label ?? field.label;
  const filter = !!filterFilms;
  if (!filter && field.kind === "checkbox") {
    const state = value === "" ? "Unset" : value === "true" ? "Yes" : "No";
    return (
      <div className="teamCheckbox">
        {!label && <span>{field.label}</span>}
        <div>
          <label>
            <input
              type="checkbox"
              aria-label={accessibleName}
              disabled={disabled}
              ref={(node) => {
                if (node) node.indeterminate = value === "";
              }}
              checked={value === "true"}
              onChange={(event) => onChange(String(event.target.checked))}
            />
            <span>{t(state)}</span>
          </label>
          <button
            type="button"
            className="secondary"
            aria-label={t("Clear") + " " + accessibleName}
            disabled={disabled || value === ""}
            onClick={() => onChange("")}
          >
            {t("Clear")}
          </button>
        </div>
      </div>
    );
  }
  function editor() {
    if (!filter && field.kind !== "choice") {
      const invalid = parseValue(field, value) === undefined;
      const props = { "aria-label": accessibleName, value, disabled };
      if (field.kind === "text")
        return (
          <textarea
            {...props}
            rows={1}
            maxLength={4000}
            onChange={(event) => onChange(event.target.value)}
          />
        );
      return (
        <input
          {...props}
          inputMode={field.kind === "number" ? "decimal" : "text"}
          aria-invalid={invalid}
          maxLength={120}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    }
    const choices: TeamField["options"] =
      field.kind === "choice"
        ? field.options.filter((option) => filter || !option.retired || option.id === value)
        : field.kind === "checkbox"
          ? [
              { id: "true", label: t("Yes") },
              { id: "false", label: t("No") },
            ]
          : Array.from(
              new Set(
                (filterFilms ?? [])
                  .filter((film) => film.status !== "deleting")
                  .map((film) => String(film.custom_fields?.[field.id] ?? ""))
                  .filter(Boolean),
              ),
            )
              .sort((a, b) => a.localeCompare(b, locale, { numeric: true }))
              .map((id) => ({ id, label: id }));
    return (
      <select
        aria-label={accessibleName}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t(filter ? "Any value" : "Unset")}</option>
        {value && !choices.some((option) => option.id === value) && (
          <option value={value} disabled>
            {value}
          </option>
        )}
        {choices.map((option) => (
          <option key={option.id} value={option.id} disabled={!filter && option.retired}>
            {option.label}
            {option.retired ? " · " + t("Retired") : ""}
          </option>
        ))}
      </select>
    );
  }
  return label ? (
    editor()
  ) : (
    <label className="teamField">
      {field.label}
      {editor()}
    </label>
  );
}

export function setCustomValue(values: CustomValues, id: string, value: string, field?: TeamField) {
  const next = { ...values };
  const typed = parseValue(field, value);
  if (typed != null) next[id] = typed;
  else delete next[id];
  return next;
}
export function useCustomChips(values: CustomValues, set: (values: CustomValues) => void) {
  const { fields } = useFields();
  const { t, locale } = useLocale();
  return Object.entries(values).map(([id, value]) => {
    const field = fields.find((field) => field.id === id);
    return {
      key: fieldKey(id),
      label: field
        ? field.label + ": " + choiceLabel(field, value, locale)
        : t("Unavailable field"),
      remove: () => set(setCustomValue(values, id, "")),
    };
  });
}

const kindLabels = {
  choice: "Choice",
  number: "Number",
  checkbox: "Checkbox",
  text: "Text",
  participant: "Participant",
} as const;
export function FieldManager() {
  const [kind, setKind] = useState<TeamField["kind"]>("choice");
  const {
    fields,
    create,
    loading,
    failed,
    definitions,
    templates,
    saveSetup,
    previousSetup,
    retry,
  } = useFields();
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
              <strong>{field.label}</strong> ·{" "}
              {field.kind === "choice"
                ? field.options.map((item) => item.label).join(" · ")
                : t(kindLabels[field.kind])}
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
          const options = String(data.get("options") ?? "")
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean);
          setError("");
          setSaved("");
          if (
            !label ||
            (kind === "choice" && !options.length) ||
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
            await create(label, kind, options);
            form.reset();
            setKind("choice");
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
          {t("Field type")}
          <select
            disabled={busy}
            value={kind}
            onChange={(event) => setKind(event.target.value as TeamField["kind"])}
          >
            {Object.entries(kindLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        {kind === "choice" && (
          <label>
            {t("Choices, one per line")}
            <textarea name="options" required rows={3} disabled={busy} maxLength={12100} />
          </label>
        )}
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
      {!failed && !loading && (
        <TemplateManager
          previousSetup={previousSetup}
          catalog={templates}
          definitions={definitions}
          save={saveSetup}
          reload={retry}
        />
      )}
    </details>
  );
}
