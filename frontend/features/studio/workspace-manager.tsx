"use client";
import { useEffect, useState } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import {
  canStart,
  roles,
  starts,
  toolNames,
  toolOptions,
  validWorkspace,
  type Workspace,
  type WorkspaceRole,
  type WorkspaceSettings,
  type Start,
} from "./workspaces";
import "./staff.css";

const roleNames = { coach: "Coach", analyst: "Analyst", player: "Player" } as const;

function validSettings(settings: WorkspaceSettings) {
  return (
    Number.isInteger(settings?.revision) &&
    roles.every(
      (role) =>
        validWorkspace(settings[role]) &&
        settings[role].tools.every((tool) => toolOptions(role).includes(tool)),
    )
  );
}

export default function WorkspaceManager({ api }: { api: string }) {
  const { t } = useLocale();
  const [opened, setOpened] = useState(false);
  const [original, setOriginal] = useState<WorkspaceSettings>();
  const [draft, setDraft] = useState<WorkspaceSettings>();
  const [role, setRole] = useState<WorkspaceRole>("coach");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"saved" | "stale" | "error">();
  const endpoint = api + "/api/workspaces";
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setResult(undefined);
    setOriginal(undefined);
    setDraft(undefined);
    apiJson<WorkspaceSettings>(endpoint, { signal: controller.signal })
      .then((settings) => {
        if (controller.signal.aborted) return;
        if (!validSettings(settings)) throw new Error();
        setOriginal(settings);
        setDraft(settings);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult("error");
      });
    return () => controller.abort();
  }, [endpoint, opened, reload]);
  const active = draft?.[role];
  const changed =
    !draft || !original
      ? []
      : roles.filter((key) => {
          const before = original[key];
          const next = draft[key];
          return (
            before.start !== next.start ||
            before.tools.length !== next.tools.length ||
            before.tools.some((tool) => !next.tools.includes(tool))
          );
        });
  useEffect(() => {
    if (!changed.length) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed.length]);
  function update(workspace: Workspace) {
    if (!draft) return;
    const start = canStart(workspace.start, workspace.tools) ? workspace.start : "sessions";
    setDraft({ ...draft, [role]: { ...workspace, start } });
    if (result !== "stale") setResult(undefined);
  }
  async function save() {
    if (busy || !draft || !changed.length || result === "stale") return;
    setBusy(true);
    setResult(undefined);
    try {
      const row = await apiJson<WorkspaceSettings>(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!validSettings(row)) throw new Error();
      setOriginal(row);
      setDraft(row);
      setResult("saved");
      window.dispatchEvent(new Event("filmhub-access-changed"));
    } catch (error) {
      setResult(error instanceof ApiResponseError && error.status === 409 ? "stale" : "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="staffAssignments workspaceManager"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>{t("Role workspaces")}</summary>
      {opened && (
        <>
          <p>
            {t(
              "Choose where each role starts and which tools it sees. Access rights stay the same.",
            )}
          </p>
          {active ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <fieldset disabled={busy}>
                <label>
                  {t("Team role")}
                  <select
                    value={role}
                    onChange={(event) => setRole(event.target.value as WorkspaceRole)}
                  >
                    {roles.map((key) => (
                      <option key={key} value={key}>
                        {t(roleNames[key])}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Starting view")}
                  <select
                    value={active.start}
                    onChange={(event) => update({ ...active, start: event.target.value as Start })}
                  >
                    {starts
                      .filter((key) => canStart(key, active.tools))
                      .map((key) => (
                        <option key={key} value={key}>
                          {t(key === "sessions" ? "Sessions" : toolNames[key])}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="workspaceChoices" role="group" aria-label={t("Available tools")}>
                  {toolOptions(role).map((item) => (
                    <label className="staffChoice" key={item}>
                      <input
                        type="checkbox"
                        checked={active.tools.includes(item)}
                        onChange={(event) =>
                          update({
                            ...active,
                            tools: event.target.checked
                              ? [...active.tools, item]
                              : active.tools.filter((key) => key !== item),
                          })
                        }
                      />
                      {t(toolNames[item])}
                    </label>
                  ))}
                </div>
                <p>
                  {t(
                    "Sessions and clip playback are always available. To start in Breakdown, enable Clips and Breakdown.",
                  )}
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => update({ start: "sessions", tools: toolOptions(role) })}
                >
                  {t("Reset this role")}
                </button>
                {changed.length > 0 && (
                  <p role="status">
                    {t("Unsaved changes")} · {changed.map((key) => t(roleNames[key])).join(", ")}
                  </p>
                )}
                <button
                  type="submit"
                  className="primary"
                  disabled={!changed.length || result === "stale"}
                >
                  {t(busy ? "Saving…" : "Save workspaces")}
                </button>
              </fieldset>
            </form>
          ) : (
            !result && <p role="status">{t("Loading…")}</p>
          )}
          {result === "saved" && <p role="status">{t("Workspaces saved.")}</p>}
          {result === "stale" && (
            <p role="alert">
              {t(
                "Workspaces changed. Refresh to load the latest settings and discard unsaved changes.",
              )}{" "}
              <button type="button" className="secondary" onClick={() => setReload((i) => i + 1)}>
                {t("Refresh")}
              </button>
            </p>
          )}
          {result === "error" && (
            <p role="alert">
              {active ? (
                t("Could not save changes.")
              ) : (
                <>
                  {t("Could not load workspaces.")}{" "}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setReload((i) => i + 1)}
                  >
                    {t("Retry")}
                  </button>
                </>
              )}
            </p>
          )}
        </>
      )}
    </details>
  );
}
