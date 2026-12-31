"use client";
import { useState } from "react";
import { ApiResponseError } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import type { TeamField } from "../../lib/play-fields";
import type { Catalog, Setup, FieldSetup } from "./templates";
import "./templates.css";

const languages = ["en", "de"] as const;

export default function TemplateManager({
  catalog: latest,
  previousSetup,
  definitions,
  save,
  reload,
}: {
  catalog: Catalog;
  previousSetup: (revision: number) => Promise<Catalog>;
  definitions: TeamField[];
  save: (setup: Setup, season: string, source: string) => Promise<void>;
  reload: () => void;
}) {
  const { t } = useLocale();
  const [history, setHistory] = useState<Catalog | null>(null);
  const catalog = history ?? latest;
  const [saved, setSaved] = useState("");
  const [source, setSource] = useState("");
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const setup = catalog.seasons.find((item) => item.season === source) ?? catalog.base;
  const readOnly = !!history || (!!source && !copy);
  async function version(revision: number) {
    setBusy(true);
    setSaved("");
    setMessage("");
    try {
      setHistory(revision === latest.revision ? null : await previousSetup(revision));
      setCopy(false);
      setSource("");
    } catch {
      setMessage(t("Could not load this version."));
    } finally {
      setBusy(false);
    }
  }
  const calls = catalog.call_options;
  async function submit(form: HTMLFormElement) {
    if (busy || readOnly) return;
    const data = new FormData(form);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const aliases = (name: string) =>
      get(name)
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    const fields: Setup["fields"] = {};
    for (const field of definitions) {
      const { id } = field;
      const item: FieldSetup = { options: {} };
      for (const lang of languages) if (get(lang + id)) item[lang] = get(lang + id);
      for (const option of field.options) {
        const label = get("option" + option.id);
        const names = aliases("aliases" + option.id);
        const retired = data.has("retired" + option.id);
        if (label || names.length || retired)
          item.options[option.id] = { ...(label ? { label } : {}), aliases: names, retired };
      }
      if (item.en || item.de || Object.keys(item.options).length) fields[id] = item;
    }
    const abbreviations: Setup["calls"] = {};
    for (const call of calls) {
      const values = aliases("call" + call.id);
      if (values.length) abbreviations[call.id] = { aliases: values };
    }
    const terms = (language: string) => ({
      singular: get(language + "Singular"),
      plural: get(language + "Plural"),
    });
    const season = copy ? get("season") : "";
    if (copy && !season) {
      setMessage(t("Enter a new season."));
      return;
    }
    setBusy(true);
    setMessage("");
    setSaved("");
    try {
      await save(
        {
          fields,
          calls: abbreviations,
          football: data.has("football"),
          terms: { en: terms("en"), de: terms("de") },
        },
        season,
        source,
      );
      setSource(season);
      setCopy(false);
      setSaved(season || t("Team defaults"));
    } catch (error) {
      setMessage(
        error instanceof ApiResponseError && error.status === 409
          ? t(
              "Check for duplicate names, aliases or seasons. Reload if another coach changed the setup.",
            )
          : t("Could not save the setup. Check your labels and try again."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="templateManager">
      <summary>
        {t("Names and seasons")} · {t("Version")} {catalog.revision}
      </summary>
      {saved && (
        <p role="status">
          {t("Saved")} · {saved}
        </p>
      )}
      {latest.revision > 0 && (
        <div className="versionTools">
          <button
            className="secondary"
            type="button"
            disabled={busy || catalog.revision === 0}
            onClick={() => void version(catalog.revision - 1)}
          >
            {t("Previous version")}
          </button>
          {history && (
            <>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => void version(catalog.revision + 1)}
              >
                {t("Next version")}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => void version(latest.revision)}
              >
                {t("Current version")}
              </button>
            </>
          )}
        </div>
      )}
      <div className="templateGrid">
        <label>
          {t("Start from")}
          <select
            value={source}
            disabled={busy}
            onChange={(event) => {
              setSource(event.target.value);
              setMessage("");
            }}
          >
            <option value="">{t("Team defaults")}</option>
            {catalog.seasons.map((item) => (
              <option key={item.season} value={item.season}>
                {item.season}
              </option>
            ))}
          </select>
        </label>
        <label className="templateToggle">
          <input
            type="checkbox"
            checked={copy}
            disabled={busy || !!history}
            onChange={(event) => {
              setCopy(event.target.checked);
              setMessage("");
            }}
          />
          {t("Copy to a new season")}
        </label>
      </div>
      <p>{t("Season copies are fixed. Sessions without a copy use team defaults.")}</p>
      <form
        key={JSON.stringify([source, catalog.revision])}
        onSubmit={(event) => {
          event.preventDefault();
          void submit(event.currentTarget);
        }}
      >
        {copy && (
          <label>
            {t("New season")}
            <input name="season" required maxLength={120} disabled={busy} />
          </label>
        )}
        <fieldset disabled={busy || readOnly}>
          <legend>{t("Team terminology")}</legend>
          <label className="templateToggle">
            <input type="checkbox" name="football" defaultChecked={setup.football} />
            {t("Show flag football fields and reports")}
          </label>
          <div className="templateGrid">
            {languages.map((lang) => (
              <div key={lang}>
                <label>
                  {t("Singular")} ({lang.toUpperCase()})
                  <input
                    name={lang + "Singular"}
                    maxLength={120}
                    required
                    defaultValue={setup.terms[lang].singular}
                  />
                </label>
                <label>
                  {t("Plural")} ({lang.toUpperCase()})
                  <input
                    name={lang + "Plural"}
                    maxLength={120}
                    required
                    defaultValue={setup.terms[lang].plural}
                  />
                </label>
              </div>
            ))}
          </div>
        </fieldset>
        <p>
          {t(
            "Blank translations use the English label, then the original name. Enter one alias per line.",
          )}
        </p>
        {definitions.map((field) => {
          const settings = setup.fields[field.id];
          return (
            <details key={field.id}>
              <summary>{field.label}</summary>
              <fieldset disabled={busy || readOnly}>
                <div className="templateGrid">
                  {languages.map((lang) => (
                    <label key={lang}>
                      {field.label} ({lang.toUpperCase()})
                      <input
                        name={lang + field.id}
                        placeholder={field.label}
                        maxLength={120}
                        defaultValue={settings?.[lang] ?? ""}
                      />
                    </label>
                  ))}
                </div>
                {field.options.map((option) => {
                  const item = settings?.options[option.id];
                  return (
                    <div key={option.id} className="templateGrid optionSettings">
                      <label>
                        {t("Display name")} · {option.label}
                        <input
                          name={"option" + option.id}
                          placeholder={option.label}
                          maxLength={120}
                          defaultValue={item?.label ?? ""}
                        />
                      </label>
                      <label>
                        {t("Aliases")} · {option.label}
                        <textarea
                          rows={2}
                          name={"aliases" + option.id}
                          defaultValue={item?.aliases.join("\n")}
                        />
                      </label>
                      <label className="templateToggle">
                        <input
                          type="checkbox"
                          name={"retired" + option.id}
                          defaultChecked={item?.retired}
                        />
                        {t("Retired")} · {option.label}
                      </label>
                    </div>
                  );
                })}
              </fieldset>
            </details>
          );
        })}
        {calls.length > 0 && (
          <details>
            <summary>{t("Call abbreviations")}</summary>
            <fieldset disabled={busy || readOnly} className="templateGrid">
              {calls.map((call) => (
                <label key={call.id}>
                  {t(call.field === "offense_call" ? "O# Call" : "D# Call")} · {call.value}
                  <textarea
                    rows={2}
                    name={"call" + call.id}
                    defaultValue={setup.calls[call.id]?.aliases.join("\n")}
                  />
                </label>
              ))}
            </fieldset>
          </details>
        )}
        {message && (
          <div className="notice error" role="alert">
            {message}{" "}
            <button type="button" className="secondary" onClick={reload}>
              {t("Reload setup")}
            </button>
          </div>
        )}
        {!readOnly && (
          <button type="submit" className="primary" disabled={busy}>
            {t(busy ? "Saving…" : copy ? "Save season copy" : "Save team defaults")}
          </button>
        )}
      </form>
    </details>
  );
}
