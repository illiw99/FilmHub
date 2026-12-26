"use client";

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { validIdentity } from "../../lib/library-response";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity, TeamRole } from "../../lib/types";
import { BrandMark } from "./branding";
import "./team-switcher.css";

export const roleNames = {
  manager: "Club manager",
  coach: "Coach",
  player: "Member",
} as const satisfies Record<TeamRole, TranslationKey>;

export type TeamProps = {
  identity: Identity;
  api: string;
  disabled: boolean;
  onUpdate: (updated: Identity) => void;
  onPendingChange: (pending: boolean) => void;
};

export type TeamSwitchProps = TeamProps & {
  canLeave: () => Promise<boolean>;
  onSwitch: () => void;
  onSwitchingChange: (active: boolean) => void;
};

type TeamAction = "active-team" | "join-team";

const unavailable = "Could not update your teams. Please try again.";

async function teamRequest(
  api: string,
  action: TeamAction | "default-team",
  body: Record<string, string>,
) {
  const updated = await apiJson<Identity>(api + "/api/me/" + action, {
    method: action === "join-team" ? "POST" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!validIdentity(updated) || !updated.memberships) throw new Error(unavailable);
  return updated;
}

export function DefaultTeam({ api, identity, disabled, onUpdate, onPendingChange }: TeamProps) {
  const { t } = useLocale();
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const id = useId();
  if (!identity.memberships?.length) return null;
  async function save(team_id: string) {
    setStatus("saving");
    onPendingChange(true);
    try {
      const updated = await teamRequest(api, "default-team", { team_id });
      if (updated.default_team_id !== team_id) throw new Error(unavailable);
      onUpdate(updated);
      setStatus("saved");
    } catch {
      setStatus("error");
    } finally {
      onPendingChange(false);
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
            {team.organization_name && team.organization_name + " · "}
            {team.team_name} · {t(roleNames[team.role])}
          </option>
        ))}
      </select>
    </div>
  );
}

function useTeamSwitch(
  {
    api,
    identity,
    disabled,
    onUpdate,
    onPendingChange,
    canLeave,
    onSwitch,
    onSwitchingChange,
  }: TeamSwitchProps,
  active: boolean,
) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  useEffect(() => {
    if (!active || disabled) return;
    // Include assignments made since sign-in. Ignore responses after the
    // surface closes or a change starts, so they cannot overwrite new choices.
    const controller = new AbortController();
    void apiJson<Identity>(api + "/api/me", { signal: controller.signal })
      .then((me) => {
        if (controller.signal.aborted) return;
        if (!validIdentity(me) || !me.memberships || me.team_id !== identity.team_id) {
          setError("Could not refresh the team list.");
          return;
        }
        setError((message) => (message === "Could not refresh the team list." ? null : message));
        onUpdate(me);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not refresh the team list.");
      });
    return () => controller.abort();
  }, [api, active, disabled, identity.team_id, onUpdate]);

  async function change(action: TeamAction, value: string, onCancel?: () => void) {
    if (disabled || saving) return;
    setSaving(true);
    onPendingChange(true);
    setError(null);
    try {
      if (!(await canLeave())) {
        onCancel?.();
        return;
      }
      if (action === "active-team") {
        document.querySelectorAll("video").forEach((video) => video.pause());
        onSwitchingChange(true);
      }
      const field = action === "active-team" ? "team_id" : "token";
      const updated = await teamRequest(api, action, { [field]: value });
      if (!updated.team_id || (action === "active-team" && updated.team_id !== value))
        throw new Error(unavailable);
      onSwitch();
    } catch (e) {
      if (action === "active-team") onSwitchingChange(false);
      if (
        action === "join-team" &&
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
      onPendingChange(false);
    }
  }

  return { saving, error, clearError: () => setError(null), change };
}

function TeamChoices({
  api,
  identity,
  disabled,
  onChoose,
  fullPage = false,
  onRoster,
}: {
  identity: Identity;
  disabled: boolean;
  api: string;
  onChoose: (teamId: string) => void;
  fullPage?: boolean;
  onRoster?: () => void;
}) {
  const { t } = useLocale();
  const teams = identity.memberships || [];
  const memberships = fullPage
    ? [...teams].sort(
        (a, b) => Number(b.team_id === identity.team_id) - Number(a.team_id === identity.team_id),
      )
    : teams;
  return memberships.map((membership, index) => {
    const { team_id, team_name, role, organization_id, organization_name } = membership;
    const org = identity.organizations?.find((o) => o.id === organization_id);
    const orgUrl = api + "/api/organizations/" + organization_id;
    const current = team_id === identity.team_id;
    const label = (
      <>
        <BrandMark
          name={team_name}
          brand={{
            ...membership,
            color: membership.color || org?.color,
            logo_version: membership.logo_version || org?.logo_version,
          }}
          base={membership.logo_version ? orgUrl + "/teams/" + team_id : orgUrl}
        />
        <span>
          {current && fullPage && (
            <span className="teamsCurrent">
              <ActionIcon name="check" />
              {t("Current team")}
            </span>
          )}
          {fullPage && organization_name && <small>{organization_name}</small>}
          <strong>{team_name}</strong>
          <small>
            {t(roleNames[role])}
            {team_id === identity.default_team_id && <> · {t("Default team")}</>}
          </small>
        </span>
        {current && !fullPage && <ActionIcon name="check" />}
        {!current && fullPage && (
          <span className="teamsSwitch">
            {t("Switch")} <ActionIcon name="forward" />
          </span>
        )}
      </>
    );
    return (
      <Fragment key={team_id}>
        {!fullPage &&
          organization_name &&
          organization_id !== memberships[index - 1]?.organization_id && (
            <div className="teamOrgName">{organization_name}</div>
          )}
        {current && fullPage ? (
          <div key={team_id} className="teamChoice" aria-current="true">
            {label}
            {onRoster && (
              <button
                type="button"
                className="secondary teamsRoster"
                disabled={disabled}
                onClick={onRoster}
              >
                <ActionIcon name="team" />
                {t("Team members")}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            key={team_id}
            className="teamChoice"
            aria-current={current || undefined}
            disabled={disabled}
            title={current ? t("Current team") : t("Switch team")}
            onClick={() => onChoose(team_id)}
          >
            {label}
          </button>
        )}
      </Fragment>
    );
  });
}

export default function TeamSwitcher(props: TeamSwitchProps) {
  const { t } = useLocale();
  const { identity, disabled } = props;
  const current = identity.memberships?.find((team) => team.team_id === identity.team_id);
  const label = current?.organization_name
    ? current.organization_name + " · " + current.team_name
    : identity.team_name || t("My teams");
  const [open, setOpen] = useState(false);
  const { saving, error, clearError, change } = useTeamSwitch(props, open);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  function closeMenu() {
    setOpen(false);
    if (trigger.current?.disabled)
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
    else trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    // Restore keyboard access if a failed switch reveals the menu again.
    if (!open || disabled || saving) return;
    const target = root.current?.querySelector<HTMLElement>('[aria-current="true"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [open, disabled, saving]);

  useEffect(() => {
    if (!open || saving) return;
    if (disabled) {
      setOpen(false);
      return;
    }
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    function close() {
      setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("popstate", close);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("popstate", close);
    };
  }, [open, saving, disabled]);

  return (
    <div
      className="teamControl"
      ref={root}
      onKeyDown={(event) => {
        if (!open) return;
        event.stopPropagation();
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          closeMenu();
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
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
        title={label}
        aria-label={t("Switch team") + ": " + label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled || saving}
        onClick={() => {
          if (open) return closeMenu();
          clearError();
          setOpen(true);
        }}
      >
        <ActionIcon name="team" />
        {current?.organization_name ? (
          <span className="selectedTeamLabel">
            <span className="currentClubName">{current.organization_name}</span>
            <span className="teamSeparator" aria-hidden="true">
              {" · "}
            </span>
            <span className="currentTeamName">{current.team_name}</span>
          </span>
        ) : (
          <span>{label}</span>
        )}
        <ActionIcon name="chevron" />
      </button>
      {open && (
        <section id={id} className="teamDropdown" aria-label={t("My teams")} aria-busy={saving}>
          <div className="teamMenuHeading">
            <strong>{t("My teams")}</strong>
            <button type="button" aria-label={t("Close")} onClick={closeMenu} disabled={saving}>
              <ActionIcon name="close" />
            </button>
          </div>
          <TeamChoices
            api={props.api}
            identity={identity}
            disabled={saving || disabled}
            onChoose={(teamId) => {
              if (teamId === identity.team_id) closeMenu();
              else void change("active-team", teamId, closeMenu);
            }}
          />
          {error && <p role="alert">{t(error)}</p>}
        </section>
      )}
    </div>
  );
}

export function TeamsPage({
  onOrganizations,
  onClose,
  fromProfile,
  onRoster,
  ...props
}: TeamSwitchProps & {
  onOrganizations?: () => void;
  onClose: () => void;
  fromProfile: boolean;
  onRoster?: () => void;
}) {
  const { t } = useLocale();
  const { identity, disabled } = props;
  const { saving, error, clearError, change } = useTeamSwitch(props, true);
  const [form, setForm] = useState<"join-team" | null>(null);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  const locked = disabled || saving;
  function show(next: typeof form) {
    clearError();
    setValue("");
    setForm(next);
    if (!next) requestAnimationFrame(() => document.getElementById(id + form)?.focus());
  }
  useLayoutEffect(() => {
    if (form) input.current?.focus();
  }, [form]);
  useEffect(() => {
    if (!locked && error && document.activeElement === document.body) input.current?.focus();
  }, [locked, error]);
  return (
    <section className="teamsPage" aria-labelledby="teams-title" aria-busy={saving}>
      <div className="teamsHeading">
        <h1 id="teams-title">{t("My teams")}</h1>
        <button type="button" className="secondary" disabled={saving} onClick={onClose}>
          <ActionIcon name="back" />
          {t(fromProfile ? "Back to profile" : "Back to Film Hub")}
        </button>
      </div>
      <div className="teamsSurface">
        {identity.organizations
          ?.filter((org) => !identity.memberships?.some((m) => m.organization_id === org.id))
          .map((org) => (
            <div className="memberOnly" key={org.id}>
              <BrandMark
                name={org.name}
                brand={org}
                base={props.api + "/api/organizations/" + org.id}
              />
              <div>
                <strong>{org.name}</strong>
                <small>
                  {t(org.is_admin ? "Club manager" : "Club member")} · {t("No team assigned yet.")}
                </small>
              </div>
            </div>
          ))}
        {identity.memberships?.length ? (
          <div className="teamsList">
            <TeamChoices
              api={props.api}
              fullPage
              onRoster={onRoster}
              identity={identity}
              disabled={locked}
              onChoose={(teamId) => void change("active-team", teamId)}
            />
          </div>
        ) : (
          !form && <p>{t("Join with a private code from your club manager.")}</p>
        )}
        {!form ? (
          <div className="teamsActions">
            <button
              type="button"
              className="secondary"
              disabled={locked}
              id={id + "join-team"}
              onClick={() => show("join-team")}
            >
              <ActionIcon name="key" />
              {t("Join team")}
            </button>
            {onOrganizations && (
              <button
                type="button"
                className="secondary"
                disabled={locked}
                onClick={onOrganizations}
              >
                <ActionIcon name="huddle" />
                {t("Clubs")}
              </button>
            )}
          </div>
        ) : (
          <form
            onKeyDown={(event) => {
              if (event.key === "Escape" && !locked) {
                event.preventDefault();
                show(null);
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              if (value.trim()) void change(form, value.trim());
            }}
          >
            <label htmlFor={id}>{t("Join code")}</label>
            <p id={id + "-hint"}>{t("Enter the one-time code from your club manager.")}</p>
            <input
              ref={input}
              id={id}
              aria-describedby={id + "-hint"}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={128}
              required
              value={value}
              onChange={(event) => {
                clearError();
                setValue(event.target.value);
              }}
              disabled={locked}
            />
            <div className="teamsActions">
              <button
                type="button"
                className="secondary"
                disabled={locked}
                onClick={() => show(null)}
              >
                {t("Cancel")}
              </button>
              <button type="submit" className="primary" disabled={!value.trim() || locked}>
                {t(saving ? "Please wait…" : "Join team")}
              </button>
            </div>
          </form>
        )}
        {error && <p role="alert">{t(error)}</p>}
      </div>
    </section>
  );
}
