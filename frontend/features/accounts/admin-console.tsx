"use client";
import AdminMemberships, { TeamRoleOptions, type Membership } from "./admin-memberships";
import { initials } from "./profile-avatar";
import AdminUserEditor, { type MemberProfile } from "./admin-user-editor";
import "./admin-console.css";
import { useConfirm } from "../../components/confirmation";
import { EmptyState, LoadingState } from "../../components/content-state";
import ActionIcon from "../../components/action-icon";
import { Button, IconButton } from "../../components/ui";
import { scoutLabels } from "../library/game-stats";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch, apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";

type User = MemberProfile & {
  disabled: boolean;
  is_maintainer: boolean;
  memberships: Membership[];
  role: string | null;
  team_id: string | null;
  tags: string[];
  tags_version: number | null;
  membership_id: string | null;
};
type TagDraft = {
  userId: string;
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
  "users.update": "Account updated",
  "user.password.change": "Password changed.",
  "user.photo.update": "Photo updated.",
  "user.photo.remove": "Photo removed.",
  "team.delete": "Deleted team",
  "film.upload": "Uploaded play",
  "film.delete": "Requested play deletion",
  "film.metadata.update": "Updated play information",
};
const auditFields: Record<string, string> = {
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
const adminTabs = [
  ["users", "Users", "person"],
  ["create", "Create member", "personAdd"],
  ["teams", "Teams", "team"],
  ["invitations", "Invitations", "mail"],
  ["audit", "Audit history", "history"],
  ["diagnostics", "Operations", "activity"],
] as const;
type AdminTab = (typeof adminTabs)[number][0];

function currentSection(): AdminTab {
  if (typeof window === "undefined" || location.pathname !== "/profile/admin") return "users";
  const section = new URLSearchParams(location.search).get("section");
  return adminTabs.find(([name]) => name === section)?.[0] ?? "users";
}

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
  actorId,
  api,
  onClose,
  onChanged,
  onTagDraftsChange,
}: {
  actorId: string;
  api: string;
  onClose: () => void;
  onChanged: () => void;
  onTagDraftsChange: (dirty: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm();
  const roleLabel = (role: string) =>
    t(role === "manager" ? "Manager" : role === "coach" ? "Coach" : "Player");
  const [rosterEditor, setRosterEditor] = useState<{
    user: User;
    opener: HTMLButtonElement;
  } | null>(null);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [editor, setEditor] = useState<{ user: User; opener: HTMLButtonElement } | null>(null);
  const [tab, setTab] = useState(currentSection);
  useEffect(() => {
    const sync = () => {
      setEditor(null);
      setRosterEditor(null);
      if (location.pathname === "/profile/admin") setTab(currentSection());
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  function chooseTab(next: AdminTab) {
    setTab(next);
    if (location.pathname !== "/profile/admin") return;
    const url = new URL(location.href);
    if (next === "users") url.searchParams.delete("section");
    else url.searchParams.set("section", next);
    const markers = Object.fromEntries(
      Object.entries(history.state ?? {}).filter(([key]) => key.startsWith("filmhub")),
    );
    history.replaceState(markers, "", url);
  }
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
  const [tagError, setTagError] = useState<{ membershipId: string; conflict: boolean } | null>(
    null,
  );
  const [tagDrafts, setTagDrafts] = useState<Record<string, TagDraft>>({});
  const hasTagDrafts = Object.keys(tagDrafts).length > 0;
  useEffect(() => {
    onTagDraftsChange(hasTagDrafts);
    return () => onTagDraftsChange(false);
  }, [hasTagDrafts, onTagDraftsChange]);
  const [tagReview, setTagReview] = useState<TagReview | null>(null);
  const [link, setLink] = useState<LinkResult | null>(null);
  const allTags = [
    ...new Set(users.flatMap((user) => user.memberships.flatMap((member) => member.tags))),
  ].sort();
  const activeTagFilter = allTags.some((tag) => tag === tagFilter) ? tagFilter : "";
  useEffect(() => {
    if (tagFilter && !allTags.includes(tagFilter)) setTagFilter("");
  }, [users, tagFilter]);
  const query = userQuery.trim().toLocaleLowerCase();
  const activeFilters = [teamFilter, roleFilter, statusFilter, activeTagFilter].filter(
    Boolean,
  ).length;
  const [showFilters, setShowFilters] = useState(false);
  function resetFilters() {
    setUserQuery("");
    setTeamFilter("");
    setRoleFilter("");
    setTagFilter("");
    setStatusFilter("");
    document.getElementById("admin-account-search")?.focus({ preventScroll: true });
  }
  // Match every membership-level condition on the same team, then display that team’s role and tags.
  const visibleUsers = users.flatMap((user) => {
    if (
      (query && !`${user.name} ${user.email}`.toLocaleLowerCase().includes(query)) ||
      (statusFilter && (statusFilter === "disabled") !== user.disabled)
    )
      return [];
    const matching = user.memberships.filter(
      (member) =>
        (!teamFilter || member.team_id === teamFilter) &&
        (!roleFilter || member.role === roleFilter) &&
        (!activeTagFilter ||
          member.tags.some(
            (tag) => tag.toLocaleLowerCase() === activeTagFilter.toLocaleLowerCase(),
          )),
    );
    if (!matching.length && (teamFilter || roleFilter || activeTagFilter)) return [];
    const selected =
      matching.find((m) => m.team_id === selection[user.id]) ??
      matching.find((m) => m.team_id === user.team_id) ??
      matching[0];
    return [{ ...user, ...selected, matching }];
  });
  const orphanDrafts = Object.entries(tagDrafts).filter(
    ([, draft]) =>
      !users
        .find((user) => user.id === draft.userId)
        ?.memberships.some(
          (item) => item.team_id === draft.teamId && item.membership_id === draft.membershipId,
        ),
  );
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
      // Accept the previous API response during a rolling upgrade.
      memberships:
        user.memberships ??
        (user.team_id && user.role
          ? [
              {
                team_id: user.team_id,
                role: user.role as Membership["role"],
                tags: user.tags ?? [],
                tags_version: user.tags_version,
                membership_id: user.membership_id,
              } as Membership,
            ]
          : []),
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
      setTagError({ membershipId: draft.membershipId, conflict: true });
      return;
    }
    const value = draft.value;
    const tags = value.trim() ? value.split(",").map((tag) => tag.trim()) : [];
    if (
      tags.length > 20 ||
      tags.some((tag) => !tag || [...tag].length > 40 || /[\u0000-\u001f]/.test(tag)) ||
      new Set(tags.map((tag) => tag.toLowerCase())).size !== tags.length
    ) {
      setTagError({ membershipId: draft.membershipId, conflict: false });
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
        setTagError({ membershipId: draft.membershipId, conflict: response.status !== 422 });
        return;
      }
      if (!response.ok) throw new Error();
      setTagDrafts((drafts) => {
        const next = { ...drafts };
        delete next[draft.membershipId];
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
      {rosterEditor && tab === "users" && (
        <AdminMemberships
          {...rosterEditor}
          teams={teams}
          busy={busy}
          onClose={() => setRosterEditor(null)}
          onChange={(path, method, data) => {
            setRosterEditor(null);
            void mutate(path, method, data);
          }}
        />
      )}
      {editor && tab === "users" && (
        <AdminUserEditor
          api={api}
          actorId={actorId}
          user={editor.user}
          opener={editor.opener}
          onClose={() => setEditor(null)}
          onSaved={async (changes, photo) => {
            const id = editor.user.id;
            setUsers((current) =>
              current.map((person) => (person.id === id ? { ...person, ...changes } : person)),
            );
            if (!photo) {
              setTagDrafts((current) =>
                Object.fromEntries(
                  Object.entries(current).map(([key, draft]) => [
                    key,
                    draft.userId === id ? { ...draft, ...changes } : draft,
                  ]),
                ),
              );
              setLink(null);
              setMessage(t("Changes saved."));
            }
            setError("");
            onChanged();
            setSaving(true);
            try {
              await refresh();
            } catch {
              setError(t("Could not load administration."));
            } finally {
              setSaving(false);
              if (!photo) setEditor(null);
            }
          }}
        />
      )}
      <header className="adminHeading">
        <div>
          <h1 id="admin-title">
            <ActionIcon name="shield" />
            {t("Maintainer console")}
          </h1>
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
          <Button
            variant="secondary"
            className="adminBack"
            aria-label={t("Back to Film Hub")}
            title={t("Back to Film Hub")}
            onClick={onClose}
          >
            <ActionIcon name="back" />
            <span>{t("Back to Film Hub")}</span>
          </Button>
        </div>
      </header>
      <nav className="adminTabs" role="tablist" aria-label={t("Administration sections")}>
        {adminTabs.map(([item, label, icon]) => (
          <button
            type="button"
            role="tab"
            key={item}
            id={`admin-tab-${item}`}
            aria-controls="admin-panel"
            aria-selected={tab === item}
            tabIndex={tab === item ? 0 : -1}
            aria-label={t(label)}
            onClick={() => chooseTab(item)}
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
              chooseTab(adminTabs[next][0]);
              document.getElementById(`admin-tab-${adminTabs[next][0]}`)?.focus();
            }}
          >
            <ActionIcon name={icon} />
            {item === "create" || item === "audit" ? (
              <>
                <span className="adminFullLabel">{t(label)}</span>
                <span className="adminShortLabel">
                  {t(item === "create" ? "New member" : "Audit")}
                </span>
              </>
            ) : (
              t(label)
            )}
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
              key={link.link}
              value={link.link}
              autoFocus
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
          data-section={tab}
        >
          {tab === "create" && (
            <section className="adminCreate adminSurface">
              <h2>
                <ActionIcon name="personAdd" />
                {t("Create member")}
              </h2>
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
                    <TeamRoleOptions />
                  </select>
                  <Button variant="primary">
                    <ActionIcon name="personAdd" />
                    {t("Create member")}
                  </Button>
                </fieldset>
              </form>
            </section>
          )}
          {tab === "teams" && (
            <section className="adminTeams">
              <h2>
                {t("Teams")} <span className="adminTotal">{teams.length}</span>
              </h2>
              <p>{t("Delete a team after transferring its members and videos to another team.")}</p>
              <form
                className="adminTeamNew adminSurface"
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void mutate("teams", "POST", { name: data.get("name") });
                }}
              >
                <label htmlFor="admin-new-team">{t("New team name")}</label>
                <input id="admin-new-team" name="name" required maxLength={120} />
                <Button variant="primary" disabled={busy}>
                  <ActionIcon name="add" />
                  {t("Create team")}
                </Button>
              </form>
              {teams.map((team) => (
                <form
                  className="adminTeamRow adminSurface"
                  key={team.id + team.name}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void mutate(`teams/${team.id}`, "PATCH", {
                      name: new FormData(event.currentTarget).get("name"),
                    });
                  }}
                >
                  <div className="adminTeamName">
                    <label>
                      {t("Team name")}
                      <input name="name" required maxLength={120} defaultValue={team.name} />
                    </label>
                    <Button
                      variant="secondary"
                      aria-label={t("Rename team")}
                      title={t("Rename team")}
                      disabled={busy}
                    >
                      <ActionIcon name="rename" />
                      <span>{t("Rename team")}</span>
                    </Button>
                  </div>
                  <TeamTransfer
                    team={team}
                    teams={teams}
                    busy={busy}
                    onDelete={(destinationId) =>
                      void mutate(`teams/${team.id}/delete`, "POST", {
                        destination_team_id: destinationId,
                      })
                    }
                  />
                </form>
              ))}
            </section>
          )}
          {tab === "users" && (
            <>
              <div className="adminSectionBar">
                <h2>
                  {t("Accounts")}
                  <span
                    role="status"
                    className="adminTotal"
                    style={{ minWidth: `${String(users.length).length * 2 + 3}ch` }}
                  >
                    {visibleUsers.length}/{users.length}
                  </span>
                </h2>
                <Button
                  variant="primary"
                  aria-label={t("Invite a teammate")}
                  onClick={() => chooseTab("invitations")}
                >
                  <ActionIcon name="mail" />
                  <span className="adminFullLabel">{t("Invite a teammate")}</span>
                  <span className="adminShortLabel">{t("Invite")}</span>
                </Button>
              </div>
              {orphanDrafts.map(([id, draft]) => (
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
              <div className="adminRosterFilters adminSurface" data-expanded={showFilters}>
                <label className="adminSearch">
                  <ActionIcon name="search" />
                  <span className="srOnly">{t("Search accounts")}</span>
                  <input
                    id="admin-account-search"
                    type="search"
                    placeholder={t("Search accounts")}
                    value={userQuery}
                    onChange={(event) => setUserQuery(event.target.value)}
                  />
                </label>
                <IconButton
                  className="adminFiltersToggle"
                  aria-expanded={showFilters}
                  aria-controls="admin-account-filters"
                  aria-description={
                    activeFilters ? t("Active filters") + ": " + activeFilters : undefined
                  }
                  label={t("Filters")}
                  onClick={() => setShowFilters(!showFilters)}
                >
                  <ActionIcon name="tune" />
                  {activeFilters > 0 && <span className="adminFilterBadge">{activeFilters}</span>}
                </IconButton>
                <div id="admin-account-filters">
                  <label>
                    <span className="srOnly">{t("Team")}</span>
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
                    <span className="srOnly">{t("Team role")}</span>
                    <select
                      value={roleFilter}
                      onChange={(event) => setRoleFilter(event.target.value)}
                    >
                      <option value="">{t("All roles")}</option>
                      <TeamRoleOptions />
                    </select>
                  </label>
                  <label>
                    <span className="srOnly">{t("Status")}</span>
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
                    <span className="srOnly">{t("Member tag")}</span>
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
                <IconButton
                  className="adminClear"
                  label={t("Clear filters")}
                  disabled={!userQuery && !activeFilters}
                  onClick={resetFilters}
                >
                  <ActionIcon name="reset" />
                </IconButton>
              </div>
              {visibleUsers.length === 0 &&
                (users.length ? (
                  <EmptyState icon="search" title={t("No matching accounts.")} />
                ) : (
                  <EmptyState icon="team" title={t("No accounts yet.")} />
                ))}
              <div className="adminTableWrap" hidden={!visibleUsers.length}>
                <table className="adminTable adminRoster" role="table" aria-label={t("Accounts")}>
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
                      <tr role="row" key={user.id}>
                        <td className="adminIdentity">
                          <div>
                            <button
                              type="button"
                              className="adminEditUser"
                              disabled={busy || !actorId}
                              aria-label={t("Edit user") + ": " + user.email}
                              title={t("Edit user") + ": " + user.email}
                              aria-haspopup="dialog"
                              onClick={(event) => setEditor({ user, opener: event.currentTarget })}
                            >
                              <span className="adminInitials" aria-hidden="true">
                                {initials(user.name || user.email)}
                              </span>
                              <ActionIcon name="rename" />
                            </button>
                            <div>
                              <strong>{user.name}</strong>
                              <small>{user.email}</small>
                            </div>
                          </div>
                        </td>
                        <td data-label={t("Team")}>
                          <div className="adminTeamPicker">
                            <select
                              aria-label={
                                locale === "de"
                                  ? `Team für ${user.email}`
                                  : `Team for ${user.email}`
                              }
                              value={user.team_id || ""}
                              disabled={busy || user.matching.length < 2}
                              title={teams.find((team) => team.id === user.team_id)?.name}
                              onChange={(event) => {
                                const teamId = event.target.value;
                                setSelection((selected) => ({ ...selected, [user.id]: teamId }));
                              }}
                            >
                              {!user.matching.length && (
                                <option value="">{t("No membership")}</option>
                              )}
                              {user.matching.map((member) => (
                                <option key={member.team_id} value={member.team_id}>
                                  {teams.find((team) => team.id === member.team_id)?.name ??
                                    member.team_id}
                                </option>
                              ))}
                            </select>
                            <IconButton
                              label={t("Memberships") + ": " + user.email}
                              aria-haspopup="dialog"
                              disabled={busy}
                              onClick={(event) =>
                                setRosterEditor({ user, opener: event.currentTarget })
                              }
                            >
                              <ActionIcon name="team" />
                              {user.memberships.length > 1 && (
                                <span aria-hidden="true">{user.memberships.length}</span>
                              )}
                            </IconButton>
                          </div>
                        </td>
                        <td data-label={t("Team role")}>
                          <select
                            aria-label={
                              locale === "de"
                                ? `Teamrolle für ${user.email}`
                                : `Team role for ${user.email}`
                            }
                            disabled={busy || !user.membership_id}
                            value={user.role || ""}
                            onChange={async (event) => {
                              const role = event.target.value;
                              if (
                                await confirm(
                                  "Change role",
                                  locale === "de"
                                    ? `${user.email} bei ${teams.find((team) => team.id === user.team_id)?.name} auf ${roleLabel(role)} ändern?`
                                    : `Change ${user.email} to ${role} on ${teams.find((team) => team.id === user.team_id)?.name}?`,
                                  false,
                                )
                              )
                                void mutate(
                                  `teams/${user.team_id}/memberships/${user.membership_id}`,
                                  "PATCH",
                                  { role },
                                );
                            }}
                          >
                            <option value="" disabled>
                              {t("No membership")}
                            </option>
                            <TeamRoleOptions />
                          </select>
                        </td>
                        <td>
                          <Button
                            variant="secondary"
                            disabled={busy}
                            className="adminPermission"
                            aria-pressed={user.is_maintainer}
                            title={t(user.is_maintainer ? "Remove access" : "Grant access")}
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
                            <ActionIcon name={user.is_maintainer ? "shield" : "person"} />
                            <span>{t(user.is_maintainer ? "Maintainer" : "Member")}</span>
                          </Button>
                        </td>
                        <td>
                          <span
                            className="adminStatus"
                            data-state={user.disabled ? "disabled" : "active"}
                          >
                            {t(user.disabled ? "Disabled" : "Active")}
                          </span>
                        </td>
                        <td>
                          {user.team_id &&
                          user.membership_id &&
                          user.tags_version !== null &&
                          !orphanDrafts.some(([, draft]) => draft.userId === user.id) ? (
                            <form
                              key={`${user.id}-${user.team_id}`}
                              className="memberTagsForm"
                              onSubmit={(event) => {
                                event.preventDefault();
                                const draft = tagDrafts[user.membership_id!];
                                if (draft && tagError?.membershipId !== user.membership_id)
                                  void saveTags(user, draft);
                              }}
                            >
                              <input
                                aria-label={
                                  locale === "de"
                                    ? `Mitglieds-Tags für ${user.email}`
                                    : `Member tags for ${user.email}`
                                }
                                name="tags"
                                placeholder={t("Member tags")}
                                title={t("Comma-separated tags")}
                                value={
                                  tagDrafts[user.membership_id!]?.value ?? user.tags.join(", ")
                                }
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setTagDrafts((drafts) => ({
                                    ...drafts,
                                    [user.membership_id!]: drafts[user.membership_id!]
                                      ? { ...drafts[user.membership_id!], value }
                                      : {
                                          userId: user.id,
                                          teamId: user.team_id!,
                                          membershipId: user.membership_id!,
                                          version: user.tags_version!,
                                          value,
                                          name: user.name,
                                          email: user.email,
                                        },
                                  }));
                                  if (
                                    tagError?.membershipId === user.membership_id &&
                                    !tagError.conflict
                                  )
                                    setTagError(null);
                                }}
                                disabled={busy}
                                aria-invalid={tagError?.membershipId === user.membership_id}
                              />
                              <IconButton
                                type="submit"
                                label={t("Save tags")}
                                disabled={
                                  busy ||
                                  !tagDrafts[user.membership_id!] ||
                                  (tagError?.membershipId === user.membership_id &&
                                    tagError.conflict)
                                }
                              >
                                <ActionIcon name="save" />
                              </IconButton>
                              {tagError?.membershipId === user.membership_id && (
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
                                          const latest = latestUsers
                                            .find((item) => item.id === user.id)
                                            ?.memberships.find(
                                              (item) => item.membership_id === user.membership_id,
                                            );
                                          const draft = tagDrafts[user.membership_id!];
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
                                  {tagError.conflict &&
                                    tagReview?.membershipId === user.membership_id && (
                                      <div>
                                        <p>
                                          {t("Currently saved tags")}:{" "}
                                          {tagReview.tags.join(", ") || "—"}
                                        </p>
                                        <p>
                                          {t("Your draft")}:{" "}
                                          {tagDrafts[user.membership_id!]?.value || "—"}
                                        </p>
                                        <Button
                                          type="button"
                                          variant="secondary"
                                          disabled={busy}
                                          onClick={() => {
                                            const draft = tagDrafts[user.membership_id!];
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
                          <div className="adminRowActions" role="group" aria-label={user.email}>
                            <IconButton
                              className={user.disabled ? "" : "adminDanger"}
                              label={t(user.disabled ? "Enable" : "Disable")}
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
                              <ActionIcon name={user.disabled ? "enable" : "block"} />
                            </IconButton>
                            <IconButton
                              label={t("Revoke sessions")}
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
                              <ActionIcon name="signOut" />
                            </IconButton>
                            <IconButton
                              label={t("Reset link")}
                              disabled={busy || user.disabled}
                              onClick={async () => {
                                if (
                                  await confirm(
                                    "Reset link",
                                    locale === "de"
                                      ? `Einen einmaligen Link zum Zurücksetzen des Passworts für ${user.email} erstellen?`
                                      : `Create a single-use password reset link for ${user.email}?`,
                                    false,
                                  )
                                )
                                  void mutate(`users/${user.id}/reset-password`, "POST");
                              }}
                            >
                              <ActionIcon name="key" />
                            </IconButton>
                          </div>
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
              <section className="adminSurface adminInvite">
                <h2>
                  <ActionIcon name="mail" />
                  {t("Invite a teammate")}
                </h2>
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
                      <TeamRoleOptions />
                    </select>
                    <Button variant="primary">
                      <ActionIcon name="mail" />
                      {t("Send invitation")}
                    </Button>
                  </fieldset>
                </form>
              </section>
              <section className="adminInviteHistory">
                <h2>
                  {t("Invitations")}
                  <span className="adminTotal">{invitations.length}</span>
                </h2>
                {invitations.length === 0 ? (
                  <EmptyState icon="team" title={t("No invitations yet.")} />
                ) : (
                  <ul className="invitationList">
                    {invitations.map((item) => {
                      const state = item.cancelled_at
                        ? "Cancelled"
                        : item.used || item.used_at
                          ? "No longer active"
                          : Date.parse(item.expires_at) < Date.now()
                            ? "Expired"
                            : "Pending";
                      return (
                        <li key={item.id}>
                          <div>
                            <strong>{item.email}</strong>
                            <small>
                              {teams.find((team) => team.id === item.team_id)?.name} ·{" "}
                              {roleLabel(item.role)} · {t("Expires")}{" "}
                              {new Date(item.expires_at).toLocaleString(
                                locale === "de" ? "de-DE" : undefined,
                              )}
                            </small>
                          </div>
                          <span
                            className="adminStatus"
                            data-state={state === "Pending" ? "active" : "inactive"}
                          >
                            {t(state)}
                          </span>
                          <div className="adminInviteActions">
                            <Button
                              className="adminDanger"
                              variant="secondary"
                              disabled={
                                busy || !!item.used || !!item.used_at || !!item.cancelled_at
                              }
                              onClick={async () => {
                                if (
                                  await confirm(
                                    "Cancel invitation",
                                    locale === "de"
                                      ? `Einladung für ${item.email} stornieren?`
                                      : `Cancel the invitation for ${item.email}?`,
                                  )
                                )
                                  void mutate(`invitations/${item.id}`, "DELETE");
                              }}
                            >
                              <ActionIcon name="close" />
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
                              <ActionIcon name="refresh" />
                              {t("Reissue link")}
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          )}
          {tab === "audit" && (
            <>
              <div className="adminAuditBar">
                <div>
                  <h2>
                    {t("Audit history")}{" "}
                    <span className="adminTotal">
                      {visibleAudit.length}/{audit.length}
                    </span>
                  </h2>
                  <p>
                    {t(
                      "Recent account activity, uploads, deletion requests, and play-information changes.",
                    )}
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
              {audit.length === 0 ? (
                <EmptyState icon="search" title={t("No events recorded yet.")} />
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
                  <table
                    className="adminTable adminAudit"
                    role="table"
                    aria-label={t("Audit history")}
                  >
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
                              {t(auditActions[item.action] as TranslationKey) || item.action}
                            </strong>
                          </td>
                          <td data-label={t("Record")}>
                            {item.details?.title && <strong>{item.details.title}</strong>}
                            <small>{item.target || item.target_id || "—"}</small>
                          </td>
                          <td className="auditDetails" data-label={t("Details")}>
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
                  <div className="adminDiagnostics">
                    <section className="adminSurface">
                      <h3>
                        <ActionIcon name="mail" />
                        {t("Email delivery:")}
                      </h3>
                      <p
                        className="adminStatus"
                        data-state={
                          diagnostics.email_delivery_failed
                            ? "disabled"
                            : diagnostics.email_configured
                              ? "active"
                              : "inactive"
                        }
                      >
                        <strong>
                          {t(diagnostics.email_configured ? "SMTP configured" : "Manual links")}
                        </strong>
                      </p>
                      {diagnostics.email_delivery_failed && (
                        <p className="adminFailure">
                          {t(
                            "Latest delivery attempt failed. Share links manually and check SMTP settings.",
                          )}
                        </p>
                      )}
                    </section>
                    <section className="adminSurface">
                      <h3>
                        <ActionIcon name="activity" />
                        {t("Processing failures")}{" "}
                        <span className="adminTotal">{diagnostics.processing_failures.length}</span>
                      </h3>
                      {diagnostics.processing_failures.length === 0 ? (
                        <p className="adminStatus" data-state="active">
                          {t("No processing failures.")}
                        </p>
                      ) : (
                        <ul className="invitationList">
                          {diagnostics.processing_failures.map((item) => (
                            <li key={item.id}>
                              <div>
                                <strong>
                                  {t("Film")} {item.id}
                                </strong>
                                <small>
                                  {t("Team")}:{" "}
                                  {teams.find((team) => team.id === item.team_id)?.name ??
                                    item.team_id}
                                </small>
                                <p className="adminFailure">
                                  {item.error || t("Processing failed.")}
                                </p>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function TeamTransfer({
  team,
  teams,
  busy,
  onDelete,
}: {
  team: Team;
  teams: Team[];
  busy: boolean;
  onDelete: (destinationId: string) => void;
}) {
  const { t, locale } = useLocale();
  const [destinationId, setDestinationId] = useState("");
  const options = teams.filter((item) => item.id !== team.id);
  const destination = options.find((item) => item.id === destinationId);
  const confirm = useConfirm(destination?.id);
  useEffect(() => {
    // A transfer in a different row or a refresh can remove this destination.
    if (!destination && destinationId) setDestinationId("");
  }, [destination, destinationId]);
  return (
    <div className="adminTeamTransfer">
      <label htmlFor={`destination-${team.id}`}>{t("Transfer to team")}</label>
      <select
        id={`destination-${team.id}`}
        name="destination"
        value={destination?.id ?? ""}
        onChange={(event) => setDestinationId(event.target.value)}
        disabled={busy || !options.length}
      >
        <option value="" disabled>
          {t("Choose team")}
        </option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      <Button
        type="button"
        variant="secondary"
        className="adminDanger"
        disabled={busy || !destination}
        title={t(destination ? "Delete team" : "Choose a destination team first.")}
        onClick={async () => {
          if (!destination) return;
          const prompt =
            locale === "de"
              ? `Team ${team.name} löschen und alle Mitglieder und Videos zu ${destination.name} übertragen? Mitglieder beider Teams behalten nur die Rolle und Tags des Zielteams. Einladungen und Beitrittscodes des gelöschten Teams werden ungültig.`
              : `Delete ${team.name} and transfer all members and videos to ${destination.name}? Members of both teams keep only their role and tags from the destination team. Invitations and join codes for the deleted team will stop working.`;
          if (await confirm("Delete team", prompt)) onDelete(destination.id);
        }}
      >
        <ActionIcon name="trash" />
        {t("Delete team")}
      </Button>
    </div>
  );
}
