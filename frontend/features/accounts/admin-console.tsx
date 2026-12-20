"use client";
import { useConfirm } from "../../components/confirmation";
import { EmptyState, LoadingState } from "../../components/content-state";
import ActionIcon from "../../components/action-icon";
import { Button, IconButton } from "../../components/ui";
import { scoutLabels } from "../library/game-stats";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch, apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";

type User = {
  id: string;
  email: string;
  name: string;
  disabled: boolean;
  is_maintainer: boolean;
  role: string | null;
  team_id: string | null;
  tags: string[];
  tags_version: number | null;
  membership_id: string | null;
};
type TagDraft = {
  teamId: string;
  membershipId: string;
  version: number;
  value: string;
  name: string;
  email: string;
};
type TagReview = {
  userId: string;
  membershipId: string;
  teamId: string;
  version: number;
  tags: string[];
};
type Team = { id: string; name: string };
type Invitation = {
  team_id: string;
  id: string;
  email: string;
  role: string;
  expires_at: string;
  used?: boolean;
  used_at?: string | null;
  cancelled_at?: string | null;
};
type AuditValue = string | number | string[] | null;
type Audit = {
  id: string;
  actor?: string;
  actor_id?: string;
  actor_name?: string;
  action: string;
  target?: string;
  target_id?: string;
  team_id?: string;
  created_at: string;
  details?: {
    title?: string;
    destination_team_id?: string;
    original_filename?: string;
    filename?: string;
    size_bytes?: number;
    changes?: Record<string, { before: AuditValue; after: AuditValue }>;
  };
};
const auditActions: Record<string, string> = {
  "user.create": "Created member",
  "team.delete": "Deleted team",
  "film.upload": "Uploaded play",
  "film.delete": "Requested play deletion",
  "film.metadata.update": "Updated play information",
};
const auditFields: Record<string, string> = {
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
const adminTabs = [
  ["users", "Users"],
  ["create", "Create member"],
  ["teams", "Teams"],
  ["invitations", "Invitations"],
  ["audit", "Audit history"],
  ["diagnostics", "Operations"],
] as const;
function auditValue(field: string, value: AuditValue) {
  if (field === "down" && value === 0) return "PAT";
  return (Array.isArray(value) ? value.join(", ") : value === null ? "" : String(value)) || "—";
}
type Diagnostics = {
  email_configured: boolean;
  email_delivery_failed: boolean;
  processing_failures: { id: string; team_id: string; error: string }[];
};
type LinkResult = { link: string; expires_at: string; delivered?: boolean };

export default function AdminConsole({
  api,
  onClose,
  onChanged,
}: {
  api: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm();
  const roleLabel = (role: string) =>
    locale === "de" ? (role === "coach" ? "Coach" : "Spieler") : role;
  const [tab, setTab] = useState("users");
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const busy = saving || loading;
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [auditQuery, setAuditQuery] = useState("");
  const [userQuery, setUserQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [tagError, setTagError] = useState<{ userId: string; conflict: boolean } | null>(null);
  const [tagDrafts, setTagDrafts] = useState<Record<string, TagDraft>>({});
  const [tagReview, setTagReview] = useState<TagReview | null>(null);
  const [link, setLink] = useState<LinkResult | null>(null);
  const allTags = [...new Set(users.flatMap((user) => user.tags))].sort();
  const activeTagFilter = allTags.some((tag) => tag === tagFilter) ? tagFilter : "";
  useEffect(() => {
    if (tagFilter && !allTags.includes(tagFilter)) setTagFilter("");
  }, [users, tagFilter]);
  const visibleUsers = users.filter((user) => {
    const query = userQuery.trim().toLocaleLowerCase();
    return (
      (!query || `${user.name} ${user.email}`.toLocaleLowerCase().includes(query)) &&
      (!teamFilter || user.team_id === teamFilter) &&
      (!roleFilter || user.role === roleFilter) &&
      (!activeTagFilter ||
        user.tags.some((tag) => tag.toLocaleLowerCase() === activeTagFilter.toLocaleLowerCase())) &&
      (!statusFilter || (statusFilter === "disabled") === user.disabled)
    );
  });
  const visibleAudit =
    tab === "audit" && auditQuery
      ? audit.filter((item) =>
          `${item.actor_name || ""} ${item.actor || item.actor_id} ${item.action} ${auditActions[item.action] || ""} ${t(auditActions[item.action] as TranslationKey) || ""} ${item.target || item.target_id} ${JSON.stringify(item.details || {})}`
            .toLowerCase()
            .includes(auditQuery.toLowerCase()),
        )
      : audit;
  async function refresh() {
    const [nextUsers, nextInvites, nextAudit, nextDiagnostics, nextTeams] = await Promise.all([
      apiJson<User[]>(`${api}/admin/users`),
      apiJson<Invitation[]>(`${api}/admin/invitations`),
      apiJson<Audit[]>(`${api}/admin/audit`),
      apiJson<Diagnostics>(`${api}/admin/diagnostics`),
      apiJson<Team[]>(`${api}/admin/teams`),
    ]);
    setTeams(nextTeams);
    const normalizedUsers = nextUsers.map((user) => ({
      ...user,
      tags: user.tags ?? [],
      tags_version: user.tags_version ?? null,
      membership_id: user.membership_id ?? null,
    }));
    setUsers(normalizedUsers);
    setInvitations(nextInvites);
    setAudit(nextAudit);
    setDiagnostics(nextDiagnostics);
    return normalizedUsers;
  }
  async function saveTags(user: User, draft: TagDraft, version: number = draft.version) {
    if (user.team_id !== draft.teamId || user.membership_id !== draft.membershipId) {
      setTagError({ userId: user.id, conflict: true });
      return;
    }
    const value = draft.value;
    const tags = value.trim() ? value.split(",").map((tag) => tag.trim()) : [];
    if (
      tags.length > 20 ||
      tags.some((tag) => !tag || [...tag].length > 40 || /[\u0000-\u001f]/.test(tag)) ||
      new Set(tags.map((tag) => tag.toLowerCase())).size !== tags.length
    ) {
      setTagError({ userId: user.id, conflict: false });
      return;
    }
    setTagError(null);
    setTagReview(null);
    setError("");
    setMessage("");
    setSaving(true);
    try {
      const response = await apiFetch(
        `${api}/admin/teams/${draft.teamId}/members/${user.id}/tags`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tags, version, membership_id: draft.membershipId }),
        },
      );
      if (response.status === 409 || response.status === 404 || response.status === 422) {
        setTagError({ userId: user.id, conflict: response.status !== 422 });
        return;
      }
      if (!response.ok) throw new Error();
      setTagDrafts((drafts) => {
        const next = { ...drafts };
        delete next[user.id];
        return next;
      });
      await refresh();
      setMessage(t("Changes saved."));
      onChanged();
    } catch {
      setError(t("Could not save changes."));
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    refresh()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [api]);
  async function mutate(path: string, method: string, body?: object) {
    setSaving(true);
    setError("");
    setMessage("");
    setLink(null);
    try {
      const result = await apiJson<Partial<LinkResult>>(`${api}/admin/${path}`, {
        method,
        ...(body
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
          : {}),
      });
      if (result.link && result.expires_at)
        setLink({ link: result.link, expires_at: result.expires_at });
      setMessage(
        result.link
          ? path === "invitations"
            ? t(
                result.delivered
                  ? "Invitation email sent."
                  : "Email was not sent. Share the link privately.",
              )
            : t("Access link created. Share it privately below.")
          : t("Changes saved."),
      );
      await refresh();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setSaving(false);
    }
  }
  async function createMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSaving(true);
    setError("");
    setMessage("");
    setLink(null);
    try {
      await apiJson(`${api}/admin/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: data.get("email"),
          password: data.get("password"),
          team_id: data.get("team"),
          role: data.get("role"),
        }),
      });
      form.reset();
      await refresh();
      setMessage(t("Member created. They can sign in now."));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setSaving(false);
    }
  }
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      data = new FormData(form);
    await mutate("invitations", "POST", {
      email: data.get("email"),
      role: data.get("role"),
      team_id: data.get("team"),
    });
  }
  return (
    <section className="adminConsole" aria-labelledby="admin-title">
      <header className="adminHeading">
        <div>
          <h1 id="admin-title">{t("Maintainer console")}</h1>
        </div>
        <div className="adminHeaderTools">
          <IconButton
            label={t("Refresh")}
            disabled={busy}
            onClick={() => {
              setError("");
              setLoading(true);
              refresh()
                .catch((e) => setError(e.message))
                .finally(() => setLoading(false));
            }}
          >
            <ActionIcon name="refresh" />
          </IconButton>
          <Button variant="secondary" className="labelledTool" onClick={onClose}>
            <ActionIcon name="back" />
            {t("Back to Film Hub")}
          </Button>
        </div>
      </header>
      <div className="adminMobileNavigation">
        <label className="srOnly" htmlFor="admin-section-select">
          {t("Administration sections")}
        </label>
        <select
          id="admin-section-select"
          value={tab}
          onChange={(event) => setTab(event.target.value)}
        >
          {adminTabs.map(([item, label]) => (
            <option key={item} value={item}>
              {t(label)}
            </option>
          ))}
        </select>
      </div>
      <nav
        className="adminTabs playLogTabs"
        role="tablist"
        aria-label={t("Administration sections")}
      >
        {adminTabs.map(([item, label]) => (
          <button
            type="button"
            role="tab"
            key={item}
            id={`admin-tab-${item}`}
            aria-controls="admin-panel"
            aria-selected={tab === item}
            tabIndex={tab === item ? 0 : -1}
            onClick={() => setTab(item)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const index = adminTabs.findIndex(([name]) => name === item);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? adminTabs.length - 1
                    : (index + (event.key === "ArrowRight" ? 1 : -1) + adminTabs.length) %
                      adminTabs.length;
              setTab(adminTabs[next][0]);
              document.getElementById(`admin-tab-${adminTabs[next][0]}`)?.focus();
            }}
          >
            {t(label)}
          </button>
        ))}
      </nav>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {link && (
        <section className="issuedLink" aria-label={t("Private access link")}>
          <h2>{t("Share this link privately")}</h2>
          <p>
            {locale === "de"
              ? `Dieser Link funktioniert einmalig und läuft am ${new Date(link.expires_at).toLocaleString("de-DE")} ab. `
              : `This link works once and expires ${new Date(link.expires_at).toLocaleString()}. `}
            {t("It is only shown now.")}
          </p>
          <div className="linkCopyRow">
            <input
              aria-label={t("Single-use access link")}
              value={link.link}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
            <IconButton
              label={t("Copy link")}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link.link);
                  setMessage(t("Link copied."));
                } catch {
                  setMessage(t("Select the link above and copy it manually."));
                }
              }}
            >
              <ActionIcon name="copy" />
            </IconButton>
          </div>
          <Button variant="secondary" onClick={() => setLink(null)}>
            {t("Dismiss")}
          </Button>
        </section>
      )}
      {loading && diagnostics && (
        <p role="status" className="srOnly">
          {t("Loading administration…")}
        </p>
      )}
      {loading && !diagnostics ? (
        <LoadingState label={t("Loading administration…")} />
      ) : !diagnostics && error ? null : (
        <div
          id="admin-panel"
          role="tabpanel"
          aria-label={t(adminTabs.find(([item]) => item === tab)?.[1] || "Users")}
          className="adminPanel"
        >
          {tab === "create" && (
            <section>
              <h2>{t("Create member")}</h2>
              <p>{t("Create an account with an email and password for a team member.")}</p>
              <form className="adminForm" onSubmit={createMember}>
                <fieldset disabled={busy}>
                  <label htmlFor="member-email">{t("Email")}</label>
                  <input
                    id="member-email"
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="off"
                  />
                  <label htmlFor="member-password">{t("Password")}</label>
                  <input
                    id="member-password"
                    name="password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={1024}
                    autoComplete="new-password"
                  />
                  <small>{t("Use a unique password with at least 12 characters.")}</small>
                  <label htmlFor="member-team">{t("Team")}</label>
                  <select id="member-team" name="team" required defaultValue="">
                    <option value="" disabled>
                      {t("Choose team")}
                    </option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="member-role">{t("Team role")}</label>
                  <select id="member-role" name="role">
                    <option value="player">{t("Player")}</option>
                    <option value="coach">{t("Coach")}</option>
                  </select>
                  <Button variant="primary">{t("Create member")}</Button>
                </fieldset>
              </form>
            </section>
          )}
          {tab === "teams" && (
            <section className="adminTeams">
              <h2>{t("Teams")}</h2>
              <p>{t("Delete a team after transferring its members and videos to another team.")}</p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void mutate("teams", "POST", { name: data.get("name") });
                }}
              >
                <label>
                  {t("New team name")}
                  <input name="name" required maxLength={120} />
                </label>
                <Button variant="secondary" disabled={busy}>
                  {t("Create team")}
                </Button>
              </form>
              {teams.map((team) => (
                <form
                  key={team.id + team.name}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void mutate(`teams/${team.id}`, "PATCH", {
                      name: new FormData(event.currentTarget).get("name"),
                    });
                  }}
                >
                  <label>
                    {t("Team name")}
                    <input name="name" required maxLength={120} defaultValue={team.name} />
                  </label>
                  <Button variant="secondary" disabled={busy}>
                    {t("Rename team")}
                  </Button>
                  <div className="adminTeamTransfer">
                    <label htmlFor={`destination-${team.id}`}>{t("Transfer to team")}</label>
                    <select
                      id={`destination-${team.id}`}
                      name="destination"
                      defaultValue=""
                      disabled={busy}
                    >
                      <option value="" disabled>
                        {t("Choose team")}
                      </option>
                      {teams
                        .filter((destination) => destination.id !== team.id)
                        .map((destination) => (
                          <option key={destination.id} value={destination.id}>
                            {destination.name}
                          </option>
                        ))}
                    </select>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy || teams.length < 2}
                      onClick={async (event) => {
                        const form = event.currentTarget.form;
                        const destination = form && new FormData(form).get("destination");
                        if (!destination) {
                          setError(t("Choose a destination team first."));
                          return;
                        }
                        const destinationName = teams.find((item) => item.id === destination)?.name;
                        const prompt =
                          locale === "de"
                            ? `Team ${team.name} löschen und alle Mitglieder und Videos zu ${destinationName} übertragen? Einladungen werden ungültig.`
                            : `Delete ${team.name} and transfer all members and videos to ${destinationName}? Invitations will be invalidated.`;
                        if (await confirm("Delete team", prompt))
                          void mutate(`teams/${team.id}/delete`, "POST", {
                            destination_team_id: destination,
                          });
                      }}
                    >
                      {t("Delete team")}
                    </Button>
                  </div>
                </form>
              ))}
            </section>
          )}
          {tab === "users" && (
            <>
              <h2>{t("Accounts")}</h2>
              <Button variant="primary" onClick={() => setTab("invitations")}>
                {t("Invite a teammate")}
              </Button>
              {Object.entries(tagDrafts)
                .filter(([id, draft]) => {
                  const user = users.find((item) => item.id === id);
                  return (
                    !user ||
                    user.team_id !== draft.teamId ||
                    user.membership_id !== draft.membershipId
                  );
                })
                .map(([id, draft]) => (
                  <section key={id} className="notice" role="alert">
                    <p>
                      {t(
                        "Membership changed or was removed. This draft cannot be saved to the new membership.",
                      )}
                    </p>
                    <strong>
                      {draft.name} — {draft.email}
                    </strong>
                    <p>
                      {t("Your draft")}: {draft.value || "—"}
                    </p>
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => {
                        setTagDrafts((drafts) => {
                          const next = { ...drafts };
                          delete next[id];
                          return next;
                        });
                        setTagError(null);
                        setTagReview(null);
                      }}
                    >
                      {t("Discard draft")}
                    </Button>
                  </section>
                ))}
              <div className="adminRosterFilters">
                <label>
                  {t("Search accounts")}
                  <input
                    id="admin-account-search"
                    value={userQuery}
                    onChange={(event) => setUserQuery(event.target.value)}
                  />
                </label>
                <label>
                  {t("Team")}
                  <select
                    value={teamFilter}
                    onChange={(event) => setTeamFilter(event.target.value)}
                  >
                    <option value="">{t("All teams")}</option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Team role")}
                  <select
                    value={roleFilter}
                    onChange={(event) => setRoleFilter(event.target.value)}
                  >
                    <option value="">{t("All roles")}</option>
                    <option value="coach">{t("Coach")}</option>
                    <option value="player">{t("Player")}</option>
                  </select>
                </label>
                <label>
                  {t("Status")}
                  <select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                  >
                    <option value="">{t("All statuses")}</option>
                    <option value="active">{t("Active")}</option>
                    <option value="disabled">{t("Disabled")}</option>
                  </select>
                </label>
                <label>
                  {t("Member tag")}
                  <select
                    value={activeTagFilter}
                    onChange={(event) => setTagFilter(event.target.value)}
                  >
                    <option value="">{t("All tags")}</option>
                    {allTags.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {visibleUsers.length === 0 &&
                (users.length ? (
                  <EmptyState icon="search" title={t("No matching accounts.")}>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setUserQuery("");
                        setTeamFilter("");
                        setRoleFilter("");
                        setTagFilter("");
                        setStatusFilter("");
                        document
                          .getElementById("admin-account-search")
                          ?.focus({ preventScroll: true });
                      }}
                    >
                      <ActionIcon name="reset" /> {t("Clear filters")}
                    </Button>
                  </EmptyState>
                ) : (
                  <EmptyState icon="team" title={t("No accounts yet.")} />
                ))}
              <div className="adminTableWrap" hidden={!visibleUsers.length}>
                <table className="adminTable">
                  <thead>
                    <tr>
                      <th scope="col">{t("Person")}</th>
                      <th scope="col">{t("Team")}</th>
                      <th scope="col">{t("Team role")}</th>
                      <th scope="col">{t("Maintainer")}</th>
                      <th scope="col">{t("Status")}</th>
                      <th scope="col">{t("Member tags")}</th>
                      <th scope="col">{t("Actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleUsers.map((user) => (
                      <tr key={user.id}>
                        <td>
                          <strong>{user.name}</strong>
                          <small>{user.email}</small>
                        </td>
                        <td>
                          <select
                            aria-label={
                              locale === "de" ? `Team für ${user.email}` : `Team for ${user.email}`
                            }
                            value={user.team_id || ""}
                            disabled={busy}
                            onChange={async (event) => {
                              const team = teams.find((t) => t.id === event.target.value);
                              if (
                                team &&
                                (await confirm(
                                  "Assign team",
                                  locale === "de"
                                    ? `${user.email} zu ${team.name} zuordnen und die aktuellen Sitzungen beenden?`
                                    : `Assign ${user.email} to ${team.name} and end their current sessions?`,
                                ))
                              )
                                void mutate(`users/${user.id}`, "PATCH", { team_id: team.id });
                            }}
                          >
                            <option value="" disabled>
                              {t("No membership")}
                            </option>
                            {teams.map((team) => (
                              <option key={team.id} value={team.id}>
                                {team.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            aria-label={
                              locale === "de"
                                ? `Teamrolle für ${user.email}`
                                : `Team role for ${user.email}`
                            }
                            disabled={busy}
                            value={user.role || ""}
                            onChange={async (event) => {
                              const role = event.target.value;
                              if (
                                await confirm(
                                  "Change role",
                                  locale === "de"
                                    ? `${user.email} auf ${roleLabel(role)} ändern?`
                                    : `Change ${user.email} to ${role}?`,
                                  false,
                                )
                              )
                                void mutate(`users/${user.id}`, "PATCH", {
                                  role,
                                });
                            }}
                          >
                            <option value="" disabled>
                              {t("No membership")}
                            </option>
                            <option value="player">{t("Player")}</option>
                            <option value="coach">{t("Coach")}</option>
                          </select>
                        </td>
                        <td>
                          <Button
                            variant="secondary"
                            disabled={busy}
                            aria-label={
                              locale === "de"
                                ? `Admin-Zugriff für ${user.email} ${user.is_maintainer ? "entfernen" : "erteilen"}`
                                : `${user.is_maintainer ? "Remove" : "Grant"} maintainer access for ${user.email}`
                            }
                            onClick={async () => {
                              if (
                                await confirm(
                                  user.is_maintainer ? "Remove access" : "Grant access",
                                  locale === "de"
                                    ? `Admin-Zugriff für ${user.email} ${user.is_maintainer ? "entfernen" : "erteilen"}?`
                                    : `${user.is_maintainer ? "Remove" : "Grant"} application maintainer access for ${user.email}?`,
                                  user.is_maintainer,
                                )
                              )
                                void mutate(`users/${user.id}`, "PATCH", {
                                  is_maintainer: !user.is_maintainer,
                                });
                            }}
                          >
                            {t(user.is_maintainer ? "Maintainer" : "Team member")}
                          </Button>
                        </td>
                        <td>{t(user.disabled ? "Disabled" : "Active")}</td>
                        <td>
                          {user.team_id &&
                          user.membership_id &&
                          user.tags_version !== null &&
                          (!tagDrafts[user.id] ||
                            (tagDrafts[user.id].teamId === user.team_id &&
                              tagDrafts[user.id].membershipId === user.membership_id)) ? (
                            <form
                              key={`${user.id}-${user.team_id}`}
                              className="memberTagsForm"
                              onSubmit={(event) => {
                                event.preventDefault();
                                const draft = tagDrafts[user.id];
                                if (draft && tagError?.userId !== user.id)
                                  void saveTags(user, draft);
                              }}
                            >
                              <div className="memberTagsIdentity" aria-hidden="true">
                                <strong>{user.name}</strong>
                                <small>{user.email}</small>
                              </div>
                              <input
                                aria-label={
                                  locale === "de"
                                    ? `Mitglieds-Tags für ${user.email}`
                                    : `Member tags for ${user.email}`
                                }
                                name="tags"
                                value={tagDrafts[user.id]?.value ?? user.tags.join(", ")}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setTagDrafts((drafts) => ({
                                    ...drafts,
                                    [user.id]: drafts[user.id]
                                      ? { ...drafts[user.id], value }
                                      : {
                                          teamId: user.team_id!,
                                          membershipId: user.membership_id!,
                                          version: user.tags_version!,
                                          value,
                                          name: user.name,
                                          email: user.email,
                                        },
                                  }));
                                  if (tagError?.userId === user.id && !tagError.conflict)
                                    setTagError(null);
                                }}
                                disabled={busy}
                                aria-invalid={tagError?.userId === user.id}
                              />
                              <Button
                                variant="secondary"
                                disabled={
                                  busy ||
                                  !tagDrafts[user.id] ||
                                  (tagError?.userId === user.id && tagError.conflict)
                                }
                              >
                                {t("Save tags")}
                              </Button>
                              {tagError?.userId === user.id && (
                                <div className="memberTagsError" role="alert">
                                  {tagError.conflict
                                    ? t(
                                        "Tags changed elsewhere. Reload to compare before replacing them.",
                                      )
                                    : t(
                                        "Use up to 20 unique tags, each 1–40 characters, separated by commas. No empty tags or control characters.",
                                      )}
                                  {tagError.conflict && (
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={async () => {
                                        setSaving(true);
                                        try {
                                          setTagFilter("");
                                          const latestUsers = await refresh();
                                          const latest = latestUsers.find(
                                            (item) => item.id === user.id,
                                          );
                                          const draft = tagDrafts[user.id];
                                          if (
                                            draft &&
                                            latest?.team_id === draft.teamId &&
                                            latest.membership_id === draft.membershipId &&
                                            latest.tags_version !== null
                                          ) {
                                            setTagReview({
                                              userId: user.id,
                                              teamId: draft.teamId,
                                              membershipId: draft.membershipId,
                                              version: latest.tags_version,
                                              tags: latest.tags,
                                            });
                                          }
                                        } catch {
                                          setError(t("Could not load administration."));
                                        } finally {
                                          setSaving(false);
                                        }
                                      }}
                                    >
                                      {t("Reload roster")}
                                    </Button>
                                  )}
                                  {tagError.conflict && tagReview?.userId === user.id && (
                                    <div>
                                      <p>
                                        {t("Currently saved tags")}:{" "}
                                        {tagReview.tags.join(", ") || "—"}
                                      </p>
                                      <p>
                                        {t("Your draft")}: {tagDrafts[user.id]?.value || "—"}
                                      </p>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() => {
                                          const draft = tagDrafts[user.id];
                                          if (
                                            draft &&
                                            tagReview.teamId === draft.teamId &&
                                            tagReview.membershipId === draft.membershipId
                                          )
                                            void saveTags(user, draft, tagReview.version);
                                        }}
                                      >
                                        {t("Replace saved tags")}
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </form>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <details>
                            <summary>{t("Actions")}</summary>
                            <div className="adminRowActions">
                              {!user.email.includes("@") && (
                                <form
                                  onSubmit={async (event) => {
                                    event.preventDefault();
                                    const email = new FormData(event.currentTarget).get("email");
                                    if (
                                      await confirm(
                                        "Update email",
                                        t("Update the email and sign this member out?"),
                                      )
                                    )
                                      void mutate(`users/${user.id}/email`, "PUT", { email });
                                  }}
                                >
                                  <label>
                                    {t("Email")}
                                    <input type="email" name="email" required maxLength={254} />
                                  </label>
                                  <Button variant="secondary" disabled={busy}>
                                    {t("Set email")}
                                  </Button>
                                </form>
                              )}
                              <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={async () => {
                                  if (
                                    await confirm(
                                      user.disabled ? "Enable" : "Disable",
                                      locale === "de"
                                        ? `${user.email} ${user.disabled ? "aktivieren" : "deaktivieren"}?`
                                        : `${user.disabled ? "Enable" : "Disable"} ${user.email}?`,
                                      !user.disabled,
                                    )
                                  )
                                    void mutate(`users/${user.id}`, "PATCH", {
                                      disabled: !user.disabled,
                                    });
                                }}
                              >
                                {t(user.disabled ? "Enable" : "Disable")}
                              </Button>
                              <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={async () => {
                                  if (
                                    await confirm(
                                      "Revoke sessions",
                                      locale === "de"
                                        ? `${user.email} auf allen Geräten abmelden?`
                                        : `Sign ${user.email} out of all devices?`,
                                    )
                                  )
                                    void mutate(`users/${user.id}/revoke-sessions`, "POST");
                                }}
                              >
                                {t("Revoke sessions")}
                              </Button>
                              <Button
                                variant="secondary"
                                disabled={busy || user.disabled}
                                onClick={() =>
                                  void mutate(`users/${user.id}/reset-password`, "POST")
                                }
                              >
                                {t("Reset link")}
                              </Button>
                            </div>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {tab === "invitations" && (
            <>
              <h2>{t("Invite a teammate")}</h2>
              <p>{t("Send an email invitation. Your teammate chooses their own password.")}</p>
              <form onSubmit={invite} className="inviteForm">
                <fieldset disabled={busy}>
                  <label htmlFor="invite-email">{t("Email")}</label>
                  <input id="invite-email" name="email" type="email" maxLength={254} required />
                  <label htmlFor="invite-team">{t("Team")}</label>
                  <select required name="team" id="invite-team" defaultValue="">
                    <option value="" disabled>
                      {t("Choose team")}
                    </option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="invite-role">{t("Team role")}</label>
                  <select id="invite-role" name="role">
                    <option value="player">{t("Player")}</option>
                    <option value="coach">{t("Coach")}</option>
                  </select>
                  <Button variant="primary">{t("Send invitation")}</Button>
                </fieldset>
              </form>
              <h2>{t("Invitations")}</h2>
              {invitations.length === 0 ? (
                <p>{t("No invitations yet.")}</p>
              ) : (
                <ul className="invitationList">
                  {invitations.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.email}</strong>
                        <small>
                          {teams.find((team) => team.id === item.team_id)?.name} ·{" "}
                          {roleLabel(item.role)} · {t("Expires")}{" "}
                          {new Date(item.expires_at).toLocaleString(
                            locale === "de" ? "de-DE" : undefined,
                          )}
                          {item.used || item.used_at
                            ? ` · ${t("No longer active")}`
                            : item.cancelled_at
                              ? ` · ${t("Cancelled")}`
                              : ""}
                        </small>
                      </div>
                      <Button
                        variant="secondary"
                        disabled={busy || !!item.used || !!item.used_at || !!item.cancelled_at}
                        onClick={() => void mutate(`invitations/${item.id}`, "DELETE")}
                      >
                        {t("Cancel invitation")}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void mutate("invitations", "POST", {
                            email: item.email,
                            role: item.role,
                            team_id: item.team_id,
                          })
                        }
                      >
                        {t("Reissue link")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {tab === "audit" && (
            <>
              <h2>{t("Audit history")}</h2>
              <p>
                {t(
                  "Recent account activity, uploads, deletion requests, and play-information changes.",
                )}
              </p>
              <label htmlFor="audit-search">{t("Filter audit history")}</label>
              <input
                id="audit-search"
                type="search"
                value={auditQuery}
                onChange={(event) => setAuditQuery(event.target.value)}
                placeholder={t("Person, action, play or change")}
              />
              {audit.length === 0 ? (
                <p>{t("No events recorded yet.")}</p>
              ) : !visibleAudit.length ? (
                <EmptyState icon="search" title={t("No matching events.")}>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setAuditQuery("");
                      document.getElementById("audit-search")?.focus({ preventScroll: true });
                    }}
                  >
                    <ActionIcon name="reset" /> {t("Clear filters")}
                  </Button>
                </EmptyState>
              ) : (
                <div className="adminTableWrap">
                  <table className="adminTable">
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
                        <tr key={item.id}>
                          <td>{new Date(item.created_at).toLocaleString()}</td>
                          <td>
                            {item.actor_name || item.actor || item.actor_id || t("System")}
                            {item.actor_name && <small>{item.actor || item.actor_id}</small>}
                          </td>
                          <td>{t(auditActions[item.action] as TranslationKey) || item.action}</td>
                          <td>
                            {item.details?.title && <strong>{item.details.title}</strong>}
                            <small>{item.target || item.target_id || "—"}</small>
                          </td>
                          <td className="auditDetails">
                            {item.action === "team.delete" && item.details?.destination_team_id ? (
                              <span>
                                {t("Transferred to")}:{" "}
                                {teams.find((team) => team.id === item.details?.destination_team_id)
                                  ?.name || item.details.destination_team_id}
                              </span>
                            ) : item.details?.changes ? (
                              <ul>
                                {Object.entries(item.details.changes).map(([field, change]) => (
                                  <li key={field}>
                                    <strong>
                                      {t(auditFields[field] as TranslationKey) || field}:
                                    </strong>{" "}
                                    {auditValue(field, change.before)} →{" "}
                                    {auditValue(field, change.after)}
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
          )}
          {tab === "diagnostics" && (
            <>
              <h2>{t("Operations")}</h2>
              <p>
                {t("Processing status and recent failures, separate from account audit history.")}
              </p>
              {diagnostics && (
                <>
                  <p>
                    {t("Email delivery:")}{" "}
                    <strong>
                      {t(diagnostics.email_configured ? "SMTP configured" : "Manual links")}
                    </strong>
                    {diagnostics.email_delivery_failed
                      ? ` · ${t(
                          "Latest delivery attempt failed. Share links manually and check SMTP settings.",
                        )}`
                      : ""}
                  </p>
                  <h3>{t("Processing failures")}</h3>
                  {diagnostics.processing_failures.length === 0 ? (
                    <p>{t("No processing failures.")}</p>
                  ) : (
                    <ul className="invitationList">
                      {diagnostics.processing_failures.map((item) => (
                        <li key={item.id}>
                          <div>
                            <strong>
                              {t("Film")} {item.id}
                            </strong>
                            <small>
                              {t("Team")} {item.team_id}
                            </small>
                            <p>{item.error || t("Processing failed.")}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
