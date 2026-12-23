"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { validIdentity } from "../../lib/library-response";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity, TeamRole } from "../../lib/types";
import "./team-switcher.css";

export const roleNames = {
  manager: "Manager",
  coach: "Coach",
  player: "Player",
} as const satisfies Record<TeamRole, TranslationKey>;

type TeamProps = {
  identity: Identity;
  api: string;
  disabled: boolean;
  onUpdate: (updated: Identity) => void;
};

type Panel = "teams" | "create" | "join";
function teamInitials(name: string) {
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (
    [parts[0], parts.length > 1 ? parts.at(-1) : null]
      .map((word) => Array.from(word || "")[0])
      .join("")
      .toUpperCase() || "•"
  );
}

const unavailable = "Could not update your teams. Please try again.";

async function teamRequest(
  api: string,
  action: "active-team" | "teams" | "join-team" | "default-team",
  body: Record<string, string>,
) {
  const updated = await apiJson<Identity>(api + "/api/me/" + action, {
    method: action === "teams" || action === "join-team" ? "POST" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!validIdentity(updated) || !updated.memberships) throw new Error(unavailable);
  return updated;
}

export function DefaultTeam({ api, identity, disabled, onUpdate }: TeamProps) {
  const { t } = useLocale();
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const id = useId();
  if (!identity.memberships?.length) return null;
  async function save(team_id: string) {
    setStatus("saving");
    try {
      const updated = await teamRequest(api, "default-team", { team_id });
      if (updated.default_team_id !== team_id) throw new Error(unavailable);
      onUpdate(updated);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }
  return (
    <div className="defaultTeam">
      <div>
        <label htmlFor={id}>
          <strong>{t("Default team")}</strong>
        </label>
        <span role={status === "error" ? "alert" : "status"}>
          {t(
            status === "error"
              ? unavailable
              : status === "saved"
                ? "Default team saved."
                : "Opens automatically when you sign in.",
          )}
        </span>
      </div>
      <select
        id={id}
        value={identity.default_team_id ?? ""}
        title={
          identity.memberships.find((item) => item.team_id === identity.default_team_id)?.team_name
        }
        disabled={disabled || status === "saving" || identity.memberships.length === 1}
        onChange={(event) => void save(event.target.value)}
      >
        {identity.memberships.map((team) => (
          <option key={team.team_id} value={team.team_id}>
            {team.team_name} · {t(roleNames[team.role])}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function TeamSwitcher({
  api,
  identity,
  disabled,
  onUpdate,
  canLeave,
  onSwitch,
  onRoster,
}: TeamProps & {
  canLeave: () => Promise<boolean>;
  onSwitch: () => void;
  onRoster?: () => void;
}) {
  const { t } = useLocale();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<TranslationKey | null>(null);
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const creating = panel === "create";
  useEffect(() => {
    if (disabled) setPanel(null);
    if (disabled || panel !== "teams") return;
    // Include assignments made since sign-in. Ignore late responses after the
    // menu closes so they cannot overwrite a subsequent preference change.
    const controller = new AbortController();
    void apiJson<Identity>(api + "/api/me", { signal: controller.signal })
      .then((me) => {
        if (
          !controller.signal.aborted &&
          validIdentity(me) &&
          me.memberships &&
          me.team_id === identity.team_id
        )
          onUpdate(me);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not refresh the team list.");
      });
    return () => controller.abort();
  }, [api, panel, disabled, identity.team_id, onUpdate]);

  function show(next: Panel | null) {
    setPanel(next);
    setValue("");
    setError(null);
    if (!next) trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!panel) return;
    const target = root.current?.querySelector<HTMLElement>(
      panel === "teams" ? '[aria-current="true"], .teamMenuActions button' : "input",
    );
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [panel]);

  useEffect(() => {
    if (!panel || saving) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setPanel(null);
    }
    function close() {
      setPanel(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("popstate", close);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("popstate", close);
    };
  }, [panel, saving]);

  async function change(teamId?: string) {
    if (disabled || saving) return;
    if (teamId && teamId === identity.team_id) return show(null);
    setSaving(true);
    setError(null);
    try {
      if (!(await canLeave())) {
        show(null);
        return;
      }
      const updated = teamId
        ? await teamRequest(api, "active-team", { team_id: teamId })
        : creating
          ? await teamRequest(api, "teams", { name: value.trim() })
          : await teamRequest(api, "join-team", { token: value.trim() });
      if (!updated.team_id || (teamId && updated.team_id !== teamId)) throw new Error(unavailable);
      onSwitch();
    } catch (e) {
      if (
        panel === "join" &&
        e instanceof ApiResponseError &&
        [400, 404, 409, 422].includes(e.status)
      )
        setError(
          e.status === 409
            ? "You already belong to this team."
            : "This code is invalid or expired. Ask for a new code.",
        );
      else setError(unavailable);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="teamControl"
      ref={root}
      onKeyDown={(event) => {
        if (!panel) return;
        event.stopPropagation();
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          show(null);
        }
        if (panel !== "teams" || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
          return;
        event.preventDefault();
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(".teamDropdown button:enabled"),
        );
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        items[next]?.focus();
      }}
    >
      <button
        type="button"
        className="teamTrigger"
        ref={trigger}
        title={identity.team_name || t("My teams")}
        aria-label={t("Switch team") + ": " + (identity.team_name || t("My teams"))}
        aria-expanded={!!panel}
        aria-controls={panel ? id : undefined}
        disabled={disabled || saving}
        onClick={() => {
          if (panel) return show(null);
          show("teams");
        }}
      >
        <ActionIcon name="team" />
        <span>{identity.team_name || t("My teams")}</span>
        <ActionIcon name="chevron" />
      </button>
      {panel && (
        <section id={id} className="teamDropdown" aria-label={t("My teams")} aria-busy={saving}>
          <div className="teamMenuHeading">
            <strong>
              {t(panel === "teams" ? "My teams" : creating ? "Create team" : "Join team")}
            </strong>
            <button
              type="button"
              aria-label={t("Close")}
              onClick={() => show(null)}
              disabled={saving}
            >
              <ActionIcon name="close" />
            </button>
          </div>
          {panel === "teams" ? (
            <>
              {identity.memberships?.map(({ team_id, team_name, role }) => (
                <button
                  type="button"
                  key={team_id}
                  className="teamChoice"
                  aria-current={team_id === identity.team_id || undefined}
                  disabled={saving || disabled}
                  onClick={() => void change(team_id)}
                >
                  <span className="teamMonogram" aria-hidden="true">
                    {teamInitials(team_name)}
                  </span>
                  <span>
                    <strong>{team_name}</strong>
                    <small>
                      {t(roleNames[role])}
                      {team_id === identity.default_team_id && <> · {t("Default team")}</>}
                    </small>
                  </span>
                  {team_id === identity.team_id && <ActionIcon name="check" />}
                </button>
              ))}
              {onRoster && (
                <button
                  className="teamManage"
                  type="button"
                  disabled={saving || disabled}
                  onClick={() => {
                    show(null);
                    onRoster();
                  }}
                >
                  <ActionIcon name="team" />
                  {t("Team members")}
                </button>
              )}
              <div className="teamMenuActions">
                <button type="button" disabled={saving} onClick={() => show("join")}>
                  <ActionIcon name="key" />
                  {t("Join team")}
                </button>
                <button type="button" disabled={saving} onClick={() => show("create")}>
                  <ActionIcon name="add" />
                  {t("Create team")}
                </button>
              </div>
            </>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (value.trim()) void change();
              }}
            >
              <p>
                {t(
                  creating
                    ? "You’ll manage the new team. Your other memberships won’t change."
                    : "Enter the one-time code from your team manager.",
                )}
              </p>
              <label htmlFor={id + "-input"}>{t(creating ? "Team name" : "Join code")}</label>
              <input
                id={id + "-input"}
                autoComplete="off"
                autoCapitalize={creating ? "words" : "none"}
                spellCheck={false}
                maxLength={creating ? 120 : 128}
                required
                value={value}
                onChange={(event) => setValue(event.target.value)}
                disabled={saving}
              />
              <div className="teamMenuActions">
                <button type="button" disabled={saving} onClick={() => show("teams")}>
                  {t("Cancel")}
                </button>
                <button
                  type="submit"
                  className="primary"
                  disabled={!value.trim() || saving || disabled}
                >
                  {t(creating ? "Create team" : "Join team")}
                </button>
              </div>
            </form>
          )}
          {error && <p role="alert">{t(error)}</p>}
        </section>
      )}
    </div>
  );
}
