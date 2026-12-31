"use client";
import { useEffect, useState } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Organization } from "../../lib/types";
import { Button } from "../../components/ui";
import ActionIcon from "../../components/action-icon";
import { EmptyState } from "../../components/content-state";
import { apiJson } from "../../lib/api-client";
import { memberLabel } from "./profile-avatar";
import { scoutLabels } from "../library/scout-labels";
import { toolNames } from "../studio/workspaces";
type AuditValue = string | number | boolean | string[] | null;
export type Audit = {
  id: string;
  actor?: string;
  actor_id?: string;
  actor_name?: string;
  action: string;
  target?: string;
  target_id?: string;
  team_id?: string | null;
  organization_id?: string | null;
  created_at: string;
  details?: {
    title?: string;
    season?: string;
    destination_team_id?: string;
    original_filename?: string;
    filename?: string;
    size_bytes?: number;
    changes?: Record<string, { before: AuditValue; after: AuditValue }>;
  };
};
const auditActions: Record<string, TranslationKey> = {
  "organization.member.add": "Added club member",
  "organization.member.remove": "Removed club member",
  "organization.delete": "Club deleted",
  "organization.create": "Created club",
  "organization.update": "Updated club",
  "organization.admin.grant": "Club manager added",
  "organization.admin.revoke": "Club manager removed",
  "organization.team.depart": "Team moved out",
  "organization.team.arrive": "Team moved in",
  "organization.logo.update": "Changed logo",
  "organization.logo.remove": "Logo removed",
  "team.logo.update": "Changed logo",
  "team.logo.remove": "Logo removed",
  "team.brand": "Team updated",
  "team.workspaces": "Updated role workspaces",
  "teaching.create": "Created a teaching list",
  "teaching.update": "Updated a teaching list",
  "teaching.delete": "Removed a teaching list",
  "team.rename": "Team updated",
  "invitation.issue": "Invitation sent",
  "invitation.accept": "Invitation accepted",
  "invitation.cancel": "Invitation cancelled",
  login: "Signed in",
  logout: "Signed out",
  "games.create": "Session created",
  "games.trash": "Session moved to Trash",
  "games.restore": "Session restored",
  "games.purge": "Session permanently deleted",
  "games.move": "Session moved",
  "games.copy": "Session copied",
  "games.update": "Session updated",
  "games.delete": "Session deleted",
  "films.update": "Updated play information",
  "films.create": "Uploaded play",
  "films.delete": "Clip deleted",
  "comments.create": "Comment added",
  "comments.delete": "Comment deleted",
  "password.change": "Password changed.",
  "team.create": "Team created",
  "teams.create": "Team created",
  "teams.update": "Team updated",
  "memberships.create": "Membership added",
  "memberships.update": "Membership updated",
  "memberships.delete": "Membership removed",
  "membership.assign": "Membership added",
  "team.join": "Joined team",
  "team.code.issue": "Join code created",
  "team.switch": "Switched team",
  "filter_presets.create": "Created filter preset",
  "filter_presets.update": "Updated filter preset",
  "filter_presets.delete": "Deleted filter preset",
  "team.default": "Default team changed",
  "user.create": "Created member",
  "users.update": "Account updated",
  "user.password.change": "Password changed.",
  "user.photo.update": "Photo updated.",
  "user.photo.remove": "Photo removed.",
  "team.trash": "Team moved to Trash",
  "team.restore": "Team restored",
  "team.purge": "Team permanently deleted",
  "team.delete": "Deleted team",
  "film.upload": "Uploaded play",
  "film.delete": "Requested play deletion",
  "film.metadata.update": "Updated play information",
  "roster.create": "Added roster entry",
  "roster.update": "Updated roster entry",
};
const auditFields: Record<string, string> = {
  role: "Team role",
  members_can_edit_stats: "Allow members to edit statistics",
  color: "Color",
  organization_id: "Club",
  name: "Display name",
  first_name: "First name",
  last_name: "Last name",
  jersey_number: "Jersey number",
  position: "Position",
  email: "Login email",
  title: "Clip name",
  pass_outcome: "Offensive pass",
  ...Object.fromEntries(Object.entries(scoutLabels).map(([key, label]) => ["scout." + key, label])),
  down: "Down",
  distance: "Distance",
  formation: "Formation",
  offense_call: "O# Call",
  defense_call: "D# Call",
  result: "Result",
  tags: "Tags",
  comment: "Comment",
};
function auditValue(field: string, value: AuditValue, locale: string) {
  if (typeof value === "boolean")
    return locale === "de" ? (value ? "Ja" : "Nein") : value ? "Yes" : "No";
  if (field === "down" && value === 0) return "PAT";
  return (Array.isArray(value) ? value.join(", ") : value === null ? "" : String(value)) || "—";
}
const workspaceRoles: Record<string, TranslationKey> = {
  coach: "Coach",
  analyst: "Analyst",
  player: "Player",
};
const workspaceViews: Record<string, TranslationKey> = { sessions: "Sessions", ...toolNames };

export default function AuditHistory({
  api,
  members = [],

  audit,
  teams,
  organizations,
  organization,
}: {
  api?: string;
  members?: { id: string; name: string; memberships: { membership_id?: string | null }[] }[];
  audit: Audit[];
  teams: { id: string; name: string; rawName?: string; organization_id?: string }[];
  organizations?: Organization[];
  organization?: Organization;
}) {
  const { t, locale } = useLocale();
  function changeLabel(action: string, field: string) {
    if (action.startsWith("roster.") && field === "revision") return t("Version");
    if (action === "film.metadata.update" && field.startsWith("player_links.")) {
      const role = field.slice("player_links.".length);
      return (
        t("Linked player") +
        " · " +
        (role === "receiver" ? t("Receiver") : role === "quarterback" ? t("Quarterback") : role)
      );
    }
    if (action !== "team.workspaces") return t(auditFields[field] as TranslationKey) || field;
    if (field === "revision") return t("Version");
    const [role, key] = field.split(".");
    if (!workspaceRoles[role] || (key !== "start" && key !== "tools")) return field;
    return (
      t(workspaceRoles[role]) + " · " + t(key === "start" ? "Starting view" : "Available tools")
    );
  }
  function changeValue(action: string, field: string, value: AuditValue) {
    if (action === "team.workspaces") {
      const label = (name: string) => (workspaceViews[name] ? t(workspaceViews[name]) : name);
      if (typeof value === "string") return label(value);
      if (Array.isArray(value)) return value.map(label).join(", ") || "—";
    }
    return auditValue(field, value, locale);
  }
  const [auditQuery, setAuditQuery] = useState("");
  const [scope, setScope] = useState("");
  const [team, setTeam] = useState("");
  const clubNames = new Map(organizations?.map((o) => [o.id, o.name]));
  const teamNames = new Map(teams.map((o) => [o.id, o.name]));
  const scopeName = (row: Audit) =>
    row.organization_id
      ? clubNames.get(row.organization_id) || organization?.name || row.organization_id
      : t("Platform");
  // Apply the tenant predicate before the 500-event limit, not just to the global page.
  const [subset, setSubset] = useState<{ scope: string; items: Audit[]; failed?: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!scope || !api) return;
    const controller = new AbortController();
    setSubset(undefined);
    const params =
      scope === "platform" ? "platform_only=true" : "organization_id=" + encodeURIComponent(scope);
    void apiJson<Audit[]>(api + "/admin/audit?" + params, { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setSubset({ scope, items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSubset({ scope, items: [], failed: true });
      });
    return () => controller.abort();
  }, [api, audit, scope, retry]);
  const loading = scope && subset?.scope !== scope;
  const scoped = !scope ? audit : subset?.scope === scope ? subset.items : [];
  const names = new Map(teams.map((team) => [team.id, team.rawName || team.name]));
  // Resolve only names already visible in this directory, never fetch a global
  // account to explain an organization event. Keep the immutable ID alongside it.
  const records = new Map<string, string>([...names, ...clubNames]);
  if (organization) records.set(organization.id, organization.name);
  for (const person of members) {
    const label = memberLabel(person.name, person.id);
    records.set(person.id, label);
    for (const entry of person.memberships)
      if (entry.membership_id) records.set(entry.membership_id, label);
  }
  const recordName = (item: Audit) =>
    item.action.startsWith("roster.")
      ? item.details?.season || t("No season")
      : item.details?.title || records.get(item.target || item.target_id || "");
  const ids = [...new Set(scoped.flatMap((row) => (row.team_id ? [row.team_id] : [])))];
  const query = auditQuery.trim().toLocaleLowerCase();
  const visibleAudit = scoped.filter((row) => {
    if (team && team !== row.team_id) return false;
    const action = auditActions[row.action];
    return (
      !query ||
      [
        row.actor_name,
        row.actor,
        row.actor_id,
        row.action,
        action && t(action),
        row.target,
        row.target_id,
        recordName(row),
        scopeName(row),
        teamNames.get(row.team_id || ""),
        JSON.stringify(row.details),
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query)
    );
  });
  return (
    <>
      <div className="adminAuditBar">
        <div>
          <h2>
            {t(organization ? "Club audit" : "Platform audit")}{" "}
            <span className="adminTotal">
              {visibleAudit.length}/{scoped.length}
            </span>
          </h2>
          <p>
            {organization
              ? t("This history covers the selected club and its teams only.")
              : t(
                  "Recent account activity, uploads, deletion requests, and play-information changes.",
                )}{" "}
            {t("Only the latest 500 events are shown.")}
          </p>
        </div>
        <div className="adminSearch">
          <ActionIcon name="search" />
          <label htmlFor="audit-search" className="srOnly">
            {t("Filter audit history")}
          </label>
          <input
            id="audit-search"
            type="search"
            value={auditQuery}
            onChange={(event) => setAuditQuery(event.target.value)}
            placeholder={t("Person, action, play or change")}
          />
        </div>
      </div>
      {(!!organizations?.length || !!ids.length) && (
        <div className="auditScopes">
          {!!organizations?.length && (
            <label>
              {t("Audit scope")}
              <select
                value={scope}
                onChange={(event) => {
                  setScope(event.target.value);
                  setTeam("");
                }}
              >
                <option value="">{t("All activity")}</option>
                <option value="platform">{t("Platform only")}</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!ids.length && (
            <label>
              {t("Team activity")}
              <select value={team} onChange={(event) => setTeam(event.target.value)}>
                <option value="">{t("All teams")}</option>
                {ids.map((id) => (
                  <option key={id} value={id}>
                    {teamNames.get(id) || id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {loading ? (
        <p role="status">{t("Loading administration…")}</p>
      ) : scope && subset?.failed ? (
        <p className="notice error" role="alert">
          {t("Could not load administration.")}
          <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
            {t("Retry")}
          </button>
        </p>
      ) : scoped.length === 0 ? (
        <EmptyState icon="search" title={t("No events recorded yet.")} />
      ) : !visibleAudit.length ? (
        <EmptyState icon="search" title={t("No matching events.")}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setAuditQuery("");
              setTeam("");
              setScope("");
              document.getElementById("audit-search")?.focus({ preventScroll: true });
            }}
          >
            <ActionIcon name="reset" /> {t("Clear filters")}
          </Button>
        </EmptyState>
      ) : (
        <div className="adminTableWrap">
          <table className="adminTable adminAudit" role="table" aria-label={t("Audit history")}>
            <thead>
              <tr>
                <th>{t("When")}</th>
                <th>{t("Person")}</th>
                <th>{t("Action")}</th>
                <th>{t("Record")}</th>
                <th>{t("Details")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleAudit.map((item) => (
                <tr role="row" key={item.id}>
                  <td>
                    {new Date(item.created_at).toLocaleString(
                      locale === "de" ? "de-DE" : undefined,
                    )}
                  </td>
                  <td>
                    {item.actor_name || item.actor || item.actor_id || t("System")}
                    {item.actor_name && <small>{item.actor || item.actor_id}</small>}
                  </td>
                  <td>
                    <strong>
                      {auditActions[item.action] ? t(auditActions[item.action]) : item.action}
                    </strong>
                    {(organizations || organization) && (
                      <small>
                        {!organization && scopeName(item)}
                        {item.team_id && (
                          <>
                            {" "}
                            {!organization && "· "} {names.get(item.team_id) || item.team_id}
                          </>
                        )}
                      </small>
                    )}
                  </td>
                  <td data-label={t("Record")}>
                    {recordName(item) && <strong>{recordName(item)}</strong>}
                    <small>{item.target || item.target_id || "—"}</small>
                  </td>
                  <td className="auditDetails" data-label={t("Details")}>
                    {["team.delete", "games.move", "games.copy"].includes(item.action) &&
                    item.details?.destination_team_id ? (
                      <span>
                        {t(item.action === "games.copy" ? "Copied to" : "Transferred to")}:{" "}
                        {teams.find((team) => team.id === item.details?.destination_team_id)
                          ?.name || item.details.destination_team_id}
                      </span>
                    ) : item.details?.changes ? (
                      <ul>
                        {Object.entries(item.details.changes).map(([field, change]) => (
                          <li key={field}>
                            <strong>{changeLabel(item.action, field)}:</strong>{" "}
                            {changeValue(item.action, field, change.before)} →{" "}
                            {changeValue(item.action, field, change.after)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <>
                        {item.details?.original_filename || item.details?.filename || "—"}
                        {item.details?.size_bytes !== undefined && (
                          <small>{(item.details.size_bytes / 1048576).toFixed(1)} MB</small>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
