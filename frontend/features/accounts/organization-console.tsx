"use client";
import { useContext, useEffect, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { IconButton } from "../../components/ui";
import { LoadingState } from "../../components/content-state";
import { apiJson, ApiResponseError, bindTeam } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity, ClubTeam, Organization, TeamRole } from "../../lib/types";
import {
  AssignMember,
  AddAccount,
  MemberRow,
  type Member,
  type Mutation,
} from "./organization-members";
import { TeamRoleOptions } from "./admin-memberships";
import AuditHistory, { type Audit } from "./audit-history";
import IdentitySettings, { SettingsDrafts } from "./club-settings";
import { BrandMark } from "./branding";
import { roleNames } from "./team-switcher";
import "./admin-console.css";
import "./organizations.css";

type Invite = {
  id: string;
  email: string;
  role: TeamRole | null;
  team_id: string | null;
  expires_at: string;
  used: boolean;
};
type Directory = Organization & {
  trash?: (ClubTeam & { deleted_at: string; purge_at: string })[];
  teams: ClubTeam[];
  members: Member[];
  invitations: Invite[];
};
const sections = [
  ["teams", "Teams", "team"],
  ["members", "Members", "person"],
  ["invitations", "Invitations", "mail"],
  ["audit", "Audit history", "history"],
  ["trash", "Trash", "trash"],
  ["settings", "Settings", "tune"],
] as const;
type Section = (typeof sections)[number][0];
function currentSection(): Section {
  const section = new URLSearchParams(location.search).get("section");
  return sections.find(([key]) => key === section)?.[0] ?? "teams";
}
function onClubPage() {
  return location.pathname === "/clubs" || location.pathname === "/organizations";
}
const request = (method: string, data?: object) => ({
  method,
  ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
});

// A form in another section must never be resubmitted to a different club.
function useDiscardChanges() {
  const confirm = useConfirm();
  const { t } = useLocale();
  return (scope: string) => {
    const team = document.querySelector(scope + " .teamIdentity");
    const changed =
      Array.from(
        document.querySelectorAll<HTMLInputElement>(scope + " input:is([name=email],[name=name])"),
      ).some((input) => input.value !== input.defaultValue) ||
      document.querySelector(scope + " [data-color-dirty=true]");
    return (
      !changed ||
      confirm(
        "Discard",
        t(team ? "Discard unsaved team changes?" : "Discard unsaved club changes?"),
      )
    );
  };
}

export default function OrganizationConsole({
  identity,
  api,
  onChanged,
  onClose,
  onRoster,
  onActiveRemoved,
}: {
  identity: Identity;
  api: string;
  onChanged: () => Promise<void>;
  onClose: () => void;
  onRoster: () => void;
  onActiveRemoved: () => void;
}) {
  const { t } = useLocale();
  const canDiscard = useDiscardChanges();
  const [clubs, setClubs] = useState<Organization[]>();
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get("club"));

  useEffect(() => {
    const sync = () => {
      if (onClubPage()) setSelected(new URLSearchParams(location.search).get("club"));
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState(false);

  const [revision, setRevision] = useState(0);
  const platform = identity.is_maintainer;
  const current = identity.memberships?.find((m) => m.team_id === identity.team_id);
  // Older servers only expose management of the active team.
  const managedClub = current?.role === "manager" ? current.organization_id : undefined;
  useEffect(() => {
    if (!platform) {
      setClubs(
        identity.organizations?.filter((org) => org.is_admin || org.id === managedClub) ?? [],
      );
      return;
    }
    const ctrl = new AbortController();
    setFailed(false);
    void apiJson<Organization[]>(api + "/admin/organizations", { signal: ctrl.signal })
      .then((rows) => {
        if (!ctrl.signal.aborted) setClubs(rows);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setFailed(true);
          setClubs(undefined);
        }
      });
    return () => ctrl.abort();
  }, [api, platform, revision, identity.organizations, managedClub]);
  // Only an unscoped landing may pick the first club. An old bookmark must
  // not turn a write intended for one club into a write to another.
  const active =
    selected === null
      ? (clubs?.find((org) => org.id === current?.organization_id) ?? clubs?.[0])
      : clubs?.find((org) => org.id === selected);
  // A rename can change alphabetical order. Keep the same club open.
  useEffect(() => {
    if (active && selected !== active.id) setSelected(active.id);
  }, [active?.id, selected]);
  function choose(id: string) {
    setSelected(id);

    const url = new URL(location.href);
    url.searchParams.set("club", id);
    url.searchParams.delete("section");
    history.pushState({ filmhubProfile: history.state?.filmhubProfile }, "", url);
  }
  return (
    <section className="adminConsole orgConsole" aria-labelledby="org-title">
      <header className="adminHeading">
        {active && clubs?.length === 1 ? (
          <h1 id="org-title" className="singleClub">
            <BrandMark
              name={active.name}
              brand={active}
              base={api + "/api/organizations/" + active.id}
            />
            <span>
              <small>{t("Club")}</small>
              {active.name}
            </span>
          </h1>
        ) : (
          <>
            <h1 id="org-title">
              <ActionIcon name="huddle" />
              {t("Clubs")}
            </h1>
            {!!clubs?.length && (
              <div className="orgSelector">
                {active && (
                  <BrandMark
                    name={active.name}
                    brand={active}
                    base={api + "/api/organizations/" + active.id}
                  />
                )}
                <label>
                  {t(active ? "Switch club" : "Choose club")}
                  <select
                    disabled={updating}
                    value={active?.id ?? ""}
                    onChange={async (event) => {
                      const id = event.target.value;
                      if (await canDiscard(".orgConsole")) choose(id);
                    }}
                  >
                    {!active && (
                      <option value="" disabled>
                        {t("Choose club")}
                      </option>
                    )}
                    {clubs.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </>
        )}
        <div className="adminHeaderTools">
          <button
            className="secondary adminBack"
            type="button"
            disabled={updating}
            onClick={async () => {
              if (await canDiscard(".orgConsole")) onClose();
            }}
            aria-label={t("Back to Film Hub")}
            title={t("Back to Film Hub")}
          >
            <ActionIcon name="back" />
            <span>{t("Back to Film Hub")}</span>
          </button>
        </div>
      </header>
      {failed ? (
        <p role="alert" className="notice error">
          {t("Could not load administration.")}
          <button className="secondary" onClick={() => setRevision((n) => n + 1)}>
            {t("Retry")}
          </button>
        </p>
      ) : !clubs ? (
        <LoadingState label={t("Loading administration…")} />
      ) : (
        <>
          {active &&
          !platform &&
          managedClub === active.id &&
          current &&
          !identity.organizations?.some((org) => org.id === active.id && org.is_admin) ? (
            <section className="ownTeam">
              <div className="teamSettingsBar">
                <p>{t("Manage this team’s branding and members.")}</p>
                <button className="secondary" type="button" disabled={updating} onClick={onRoster}>
                  <ActionIcon name="person" />
                  {t("Team members")}
                </button>
              </div>
              <IdentitySettings
                key={current.team_id}
                club={active}
                base={api + "/api/organizations/" + active.id}
                settingsUrl={api + "/api/team/settings"}
                team={{ ...current, id: current.team_id, name: current.team_name }}
                disabled={updating}
                onPendingChange={setUpdating}
                onSaved={onChanged}
              />
            </section>
          ) : active ? (
            <OrganizationWorkspace
              key={active.id}
              api={api}
              identity={identity}
              org={active}
              onActiveRemoved={onActiveRemoved}
              onPendingChange={setUpdating}
              onChanged={() => {
                setRevision((n) => n + 1);
                return onChanged();
              }}
            />
          ) : clubs.length ? (
            <p role="alert" className="notice error">
              {t("This club is unavailable. Select another club.")}
            </p>
          ) : (
            <p>{t("Create a club under Shield → Clubs first.")}</p>
          )}
        </>
      )}
    </section>
  );
}

function OrganizationWorkspace({
  api,
  org,
  identity,
  onChanged,
  onActiveRemoved,
  onPendingChange,
}: {
  onPendingChange: (pending: boolean) => void;
  onActiveRemoved: () => void;
  api: string;
  org: Organization;
  identity: Identity;
  onChanged: () => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(org.id);
  const canDiscard = useDiscardChanges();
  const [section, setSection] = useState(currentSection);
  const [data, setData] = useState<Directory>();
  const [audit, setAudit] = useState<Audit[]>();
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [link, setLink] = useState("");
  const [inviteTeam, setInviteTeam] = useState("");
  const [retry, setRetry] = useState(0);
  const drafts = useContext(SettingsDrafts);
  const [editing, setEditing] = useState(() =>
    section === "teams" ? (drafts?.saved.get("team:" + org.id)?.id ?? "") : "",
  );
  const [adding, setAdding] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  // Back/Forward can change sections without remounting this club. Do not
  // carry an open form or generated invitation link into another section.
  useEffect(() => {
    const sync = () => {
      if (!onClubPage()) return;
      const next = currentSection();
      if (next === section) return;
      setSection(next);
      setEditing(next === "teams" ? (drafts?.saved.get("team:" + org.id)?.id ?? "") : "");
      setAdding("");
      setInviteTeam("");
      setFilter("");
      setQuery("");
      setLink("");
      setNotice("");
      setProblem("");
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [section, org.id, drafts]);
  const editedTeam = data?.teams.find((team) => team.id === editing);
  useEffect(() => {
    // A team may have been removed or transferred while the user was away.
    // Never open a different team or leave an unrecoverable unload warning.
    if (data && editing && !editedTeam) {
      drafts?.saved.delete("team:" + org.id);
      setEditing("");
    }
  }, [data, editing, editedTeam, drafts, org.id]);
  const returnTo = useRef("");
  useEffect(() => {
    if (editing || !returnTo.current) return;
    document
      .querySelector<HTMLButtonElement>(
        '.clubPanel [data-team-settings="' + CSS.escape(returnTo.current) + '"]',
      )
      ?.focus();
    returnTo.current = "";
  }, [editing]);
  async function backToTeams() {
    if (!(await canDiscard(".clubPanel"))) return;
    returnTo.current = editing;
    setEditing("");
    setProblem("");
  }
  function pendingChanged(pending: boolean) {
    setSaving(pending);
    onPendingChange(pending);
  }
  const root = api + "/api/organizations/" + org.id;
  const platform = !!identity.is_maintainer;
  const url = (path: string) => (path.startsWith("/admin/") ? api + path : root + path);
  useEffect(() => {
    const ctrl = new AbortController();
    setProblem("");
    setRefreshing(true);
    void apiJson<Directory>(root, { signal: ctrl.signal })
      .then((directory) => {
        if (!ctrl.signal.aborted) setData(directory);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setProblem(t("Unable to load this club."));
          setData(undefined);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setRefreshing(false);
      });
    return () => ctrl.abort();
  }, [root, retry]);
  // The directory is shared by the first three sections. Opening their forms
  // should not trigger another read or make the first keystroke disappear.
  useEffect(() => {
    setAudit(undefined);
    if (section !== "audit") return;
    const controller = new AbortController();
    void apiJson<Audit[]>(root + "/audit", { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setAudit(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProblem(t("Unable to load this club."));
          setData(undefined);
        }
      });
    return () => controller.abort();
  }, [root, retry, section]);
  async function reload() {
    const fresh = await apiJson<Directory>(root);
    setData(fresh);
    await onChanged();
  }
  const mutate: Mutation = async (path, method, payload) => {
    if (saving || refreshing) return false;
    setProblem("");
    setNotice("");
    setLink("");
    setSaving(true);
    try {
      const result = await apiJson<{
        link?: string;
        delivered?: boolean;
        active_team_id?: string | null;
        purge_at?: string;
      }>(url(path), request(method, payload));
      // The first team assignment also selects the team in this login session.
      // Refresh using that expected ID only after the server accepted the grant.
      if (method === "POST" && !identity.team_id && identity.user_id) {
        const assigned = data?.teams.find(
          (team) => path === "/teams/" + team.id + "/members/" + identity.user_id,
        );
        if (assigned) bindTeam(assigned.id);
      }
      if ("active_team_id" in result && result.active_team_id !== identity.team_id) {
        onActiveRemoved();
        return true;
      }
      const activeMembership = data?.members
        .find((m) => m.id === identity.user_id)
        ?.memberships.find((ms) => ms.team_id === identity.team_id);
      if (
        method === "DELETE" &&
        activeMembership &&
        path === "/teams/" + identity.team_id + "/memberships/" + activeMembership.membership_id
      ) {
        onActiveRemoved();
        return true;
      }
      if (result.link) setLink(result.link);
      setNotice(
        result.purge_at
          ? t("Team moved to Trash") +
              " · " +
              t("Permanently deleted on") +
              ": " +
              new Date(result.purge_at).toLocaleString(locale)
          : path.endsWith("/restore")
            ? t("Team restored")
            : t(
                result.link
                  ? result.delivered
                    ? "Invitation email sent."
                    : "Email was not sent. Share the link privately."
                  : "Changes saved.",
              ),
      );
      try {
        await reload();
      } catch {
        setProblem(t("Unable to load this club."));
        setData(undefined);
      }
      return true;
    } catch (e) {
      if (e instanceof ApiResponseError && e.status === 403) setData(undefined);
      setProblem(
        e instanceof Error
          ? t(e.message as TranslationKey) || e.message
          : t("Could not save changes."),
      );
      return false;
    } finally {
      setSaving(false);
    }
  };
  const teamName = (id: string) => data?.teams.find((team) => team.id === id)?.name || id;
  const selectedTeam = data?.teams.find((team) => team.id === filter);
  const search = query.trim().toLocaleLowerCase();
  const visible =
    data?.members.filter(
      (m) =>
        (!selectedTeam || m.memberships.some((ms) => ms.team_id === selectedTeam.id)) &&
        m.name.toLocaleLowerCase().includes(search),
    ) ?? [];
  const searchMiss = !!search && !visible.length;
  const invites =
    data?.invitations.filter(
      (invite) => !invite.used && Date.parse(invite.expires_at) > Date.now(),
    ) ?? [];
  async function show(next: Section, teamId?: string) {
    if (next === section) {
      if (next === "teams" && editing) await backToTeams();
      return;
    }
    if (!(await canDiscard(".clubPanel"))) return;
    if (!data) setRetry((n) => n + 1);
    if (next === "members") {
      setFilter(teamId || "");
      setQuery("");
    }
    setAdding("");
    setSection(next);
    const url = new URL(location.href);
    if (next === "teams") url.searchParams.delete("section");
    else url.searchParams.set("section", next);
    history.pushState({ filmhubProfile: history.state?.filmhubProfile }, "", url);
    setInviteTeam(next === "invitations" ? teamId || "" : "");
    setLink("");
    setNotice("");
    setProblem("");
    setEditing("");
  }
  return (
    <>
      <nav aria-label={t("Club management")} className="orgSections">
        {sections.map(([key, label, icon]) => (
          <button
            type="button"
            key={key}
            aria-pressed={section === key}
            disabled={saving}
            onClick={() => show(key)}
          >
            <ActionIcon name={icon} />
            <span>{t(label)}</span>
          </button>
        ))}
      </nav>
      {problem && (
        <p role="alert" className="notice error">
          {problem}{" "}
          <button type="button" className="secondary" onClick={() => setRetry((n) => n + 1)}>
            {t("Retry")}
          </button>
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {link && (
        <section className="issuedLink">
          <h2>{t("Share this link privately")}</h2>
          <p>{t("It is only shown now.")}</p>
          <div className="linkCopyRow">
            <input
              readOnly
              aria-label={t("Single-use access link")}
              value={link}
              onFocus={(event) => event.target.select()}
            />
            <button type="button" className="secondary" onClick={() => setLink("")}>
              {t("Dismiss")}
            </button>
          </div>
        </section>
      )}
      {!data && !problem && <LoadingState label={t("Loading administration…")} />}
      {data && (
        <div className="adminPanel clubPanel" inert={refreshing} aria-busy={saving || refreshing}>
          {section === "settings" && (
            <IdentitySettings
              onPendingChange={pendingChanged}
              base={root}
              club={data}
              onSaved={reload}
              teams={data.teams.length}
              members={data.members.length}
              disabled={saving || refreshing}
            />
          )}
          {section === "trash" && (
            <>
              <div className="adminSectionBar">
                <h2>
                  {t("Trash")}
                  <span className="adminTotal">{data.trash?.length || 0}</span>
                </h2>
                <IconButton
                  className="secondary"
                  label={t("Refresh")}
                  disabled={saving}
                  onClick={() => setRetry((n) => n + 1)}
                >
                  <ActionIcon name="refresh" />
                </IconButton>
              </div>
              <p>
                {t(
                  "Teams in Trash are hidden for 30 days. You can restore their film and memberships until the date shown.",
                )}
              </p>
              {!data.trash?.length && <p className="adminSurface">{t("No teams in Trash.")}</p>}
              <div className="clubDirectory">
                {data.trash?.map((team) => {
                  const expired = Date.parse(team.purge_at) <= Date.now();
                  return (
                    <div key={team.id} className="clubItem clubRow">
                      <div>
                        <h3>{team.name}</h3>
                        <small>
                          {t("Deleted on")}: {new Date(team.deleted_at).toLocaleString(locale)}
                        </small>
                        <small>
                          {t("Permanently deleted on")}:{" "}
                          {new Date(team.purge_at).toLocaleString(locale)}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="secondary"
                        disabled={saving || expired}
                        onClick={async () => {
                          if (
                            await confirm(
                              "Restore team",
                              team.name + " · " + t("Restore the team and its memberships?"),
                              false,
                            )
                          )
                            await mutate("/teams/" + team.id + "/restore", "POST");
                        }}
                      >
                        <ActionIcon name="reset" />
                        {t(expired ? "Retention expired" : "Restore team")}
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {section === "teams" && editedTeam && (
            <>
              <div className="teamSettingsBar">
                <button
                  type="button"
                  className="secondary"
                  autoFocus
                  disabled={saving}
                  onClick={backToTeams}
                >
                  <ActionIcon name="back" />
                  {t("Back to teams")}
                </button>
              </div>
              <IdentitySettings
                key={editedTeam.id}
                base={root}
                club={data}
                team={editedTeam}
                members={
                  data.members.filter((m) =>
                    m.memberships.some((ms) => ms.team_id === editedTeam.id),
                  ).length
                }
                onSaved={reload}
                onPendingChange={pendingChanged}
                disabled={saving || refreshing}
              />
              <div className="teamTrash">
                <small>
                  {t("You can restore this team, its film and its members for 30 days.")}
                </small>
                <button
                  className="secondary adminDanger"
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (!(await canDiscard(".clubPanel"))) return;
                    const until = new Date(Date.now() + 30 * 86400000).toLocaleDateString(locale);
                    const text =
                      locale === "de"
                        ? "„" +
                          editedTeam.name +
                          "“ aus „" +
                          org.name +
                          "“ in den Papierkorb verschieben? Der Zugriff endet sofort. Einladungen und Codes verfallen. Wiederherstellung bis " +
                          until +
                          ", danach werden Team und Daten endgültig gelöscht."
                        : "Move " +
                          editedTeam.name +
                          " from " +
                          org.name +
                          " to Trash? Access stops immediately and invitations and codes expire. Restore by " +
                          until +
                          " or the team and its data will be permanently deleted.";
                    if (
                      (await confirm("Move to Trash", text)) &&
                      (await mutate("/teams/" + editedTeam.id + "/trash", "POST"))
                    ) {
                      setEditing("");
                      setAdding("");
                      setFilter("");
                    }
                  }}
                >
                  <ActionIcon name="trash" />
                  {t("Move to Trash")}
                </button>
              </div>
            </>
          )}
          {section === "teams" && !editedTeam && (
            <>
              <form
                className="clubInline clubAdd"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const name = String(new FormData(form).get("name")).trim();
                  if (name && (await mutate("/teams", "POST", { name }))) form.reset();
                }}
              >
                <input
                  type="text"
                  aria-label={t("New team name")}
                  placeholder={t("Team name")}
                  name="name"
                  required
                  maxLength={120}
                  pattern=".*\S.*"
                />
                <button className="primary" disabled={saving}>
                  <ActionIcon name="add" />
                  {t("Create team")}
                </button>
              </form>
              {!data.teams.length && <p>{t("No teams yet.")}</p>}
              <div className="clubDirectory">
                {data.teams.map((team) => {
                  const members = data.members.filter((m) =>
                    m.memberships.some((ms) => ms.team_id === team.id),
                  );
                  const path = root + "/teams/" + team.id;
                  return (
                    <section className="clubRow" key={team.id}>
                      <div className="clubItem">
                        <BrandMark
                          name={team.name}
                          brand={{
                            color: team.color || data.color,
                            logo_version: team.logo_version || data.logo_version,
                          }}
                          base={team.logo_version ? path : root}
                        />
                        <div>
                          <h3>{team.name}</h3>
                          <small>
                            {t("Members")}: {members.length}
                          </small>
                        </div>
                        <div className="teamActions">
                          <button
                            type="button"
                            className="secondary"
                            aria-label={t("Members")}
                            title={t("Members")}
                            disabled={saving}
                            onClick={() => void show("members", team.id)}
                          >
                            <ActionIcon name="person" />
                            <span>{t("Members")}</span>
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            aria-expanded={adding === team.id}
                            aria-label={t("Add member")}
                            title={t("Add member")}
                            disabled={saving}
                            onClick={() => setAdding(adding === team.id ? "" : team.id)}
                          >
                            <ActionIcon name="personAdd" />
                            <span>{t("Add member")}</span>
                          </button>
                          <IconButton
                            label={t("Team settings") + ": " + team.name}
                            data-team-settings={team.id}
                            disabled={saving}
                            className="secondary"
                            onClick={async () => {
                              if (!(await canDiscard(".clubPanel"))) return;
                              setAdding("");
                              setNotice("");
                              setProblem("");
                              setEditing(team.id);
                            }}
                          >
                            <ActionIcon name="tune" />
                          </IconButton>
                        </div>
                      </div>
                      {adding === team.id && (
                        <AssignMember
                          onInvite={() => void show("invitations", team.id)}
                          members={data.members}
                          team={team}
                          actor={identity.user_id}
                          busy={saving}
                          mutate={mutate}
                        />
                      )}
                    </section>
                  );
                })}
              </div>
            </>
          )}
          {section === "members" && (
            <>
              <div className="clubInline clubMemberTitle">
                <h2>
                  {t("Members")}{" "}
                  <span className="adminTotal">
                    {visible.length}/{data.members.length}
                  </span>
                </h2>
                <IconButton
                  className="secondary"
                  label={t("Refresh")}
                  disabled={saving}
                  onClick={() => setRetry((n) => n + 1)}
                >
                  <ActionIcon name="refresh" />
                </IconButton>
                {(selectedTeam || search) && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setFilter("");
                      setQuery("");
                    }}
                  >
                    <ActionIcon name="reset" />
                    {t("All members")}
                  </button>
                )}
              </div>
              {platform && !selectedTeam && !search && (
                <AddAccount
                  api={api}
                  org={org}
                  members={data.members}
                  mutate={mutate}
                  busy={saving}
                />
              )}
              <div className="clubInline clubFilters">
                <label>
                  {t("Search members")}
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <label>
                  {t("Team")}
                  <select
                    value={selectedTeam?.id || ""}
                    onChange={(event) => setFilter(event.target.value)}
                  >
                    <option value="">{t("All teams")}</option>
                    {data.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {searchMiss ? (
                <p role="status">{t("No matching members.")}</p>
              ) : selectedTeam ? (
                <section className="clubRow" key={selectedTeam.id}>
                  <h3>
                    {t("Add member")} · {selectedTeam.name}
                  </h3>
                  <AssignMember
                    onInvite={() => void show("invitations", selectedTeam.id)}
                    members={data.members}
                    team={selectedTeam}
                    actor={identity.user_id}
                    busy={saving}
                    mutate={mutate}
                  />
                </section>
              ) : (
                !data.members.length && (
                  <div className="clubInline clubInvitePrompt">
                    <p>{t("No members yet.")}</p>
                    <button
                      type="button"
                      className="secondary"
                      disabled={saving}
                      onClick={() => show("invitations")}
                    >
                      <ActionIcon name="mail" />
                      {t("New invitation")}
                    </button>
                  </div>
                )
              )}
              <div className="clubDirectory">
                {visible.map((member) => (
                  <MemberRow
                    key={member.id}
                    member={member}
                    teams={data.teams}
                    busy={saving}
                    mutate={mutate}
                    self={member.id === identity.user_id}
                  />
                ))}
              </div>
            </>
          )}
          {section === "invitations" && (
            <>
              <div>
                <h2>{t("New invitation")}</h2>
                <p>
                  {t(
                    "For a new account, send an invitation. Existing members can be assigned to more teams under Members.",
                  )}
                </p>
              </div>
              <form
                className="clubInline"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const entries = new FormData(form);
                  if (
                    await mutate("/invitations", "POST", {
                      email: entries.get("email"),
                      team_id: inviteTeam || null,
                      role: inviteTeam ? entries.get("role") : undefined,
                    })
                  ) {
                    form.reset();
                    setInviteTeam("");
                  }
                }}
              >
                <label>
                  {t("Email")}
                  <input required name="email" type="email" maxLength={254} />
                </label>
                <label>
                  {t("Team")}
                  <select
                    name="team_id"
                    value={inviteTeam}
                    onChange={(event) => setInviteTeam(event.target.value)}
                  >
                    <option value="">{t("Assign team later")}</option>
                    {data.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Team role")}
                  <select name="role" key={inviteTeam} disabled={!inviteTeam}>
                    {inviteTeam ? <TeamRoleOptions /> : <option>{t("No team membership")}</option>}
                  </select>
                </label>
                <button className="primary" disabled={saving}>
                  <ActionIcon name="mail" />
                  {t("Send invitation")}
                </button>
              </form>
              {!invites.length && <p>{t("No active invitations.")}</p>}
              <div className="clubDirectory">
                {invites.map((item) => (
                  <div className="clubItem clubRow" key={item.id}>
                    <div>
                      <strong>{item.email}</strong>
                      <p>
                        {item.team_id && item.role
                          ? teamName(item.team_id) + " · " + t(roleNames[item.role])
                          : t("Club member")}{" "}
                        · {t("Expires")}: {new Date(item.expires_at).toLocaleDateString(locale)}
                      </p>
                    </div>
                    <IconButton
                      label={t("Cancel invitation") + ": " + item.email}
                      className="secondary adminDanger"
                      disabled={saving}
                      onClick={async () => {
                        if (
                          await confirm(
                            "Cancel invitation",
                            item.email + " · " + (item.team_id ? teamName(item.team_id) : org.name),
                          )
                        )
                          await mutate("/invitations/" + item.id, "DELETE");
                      }}
                    >
                      <ActionIcon name="trash" />
                    </IconButton>
                  </div>
                ))}
              </div>
            </>
          )}
          {section === "audit" &&
            (audit ? (
              <AuditHistory
                members={data.members}
                organization={org}
                audit={audit}
                teams={data.teams}
              />
            ) : (
              <LoadingState label={t("Loading administration…")} />
            ))}
        </div>
      )}
    </>
  );
}
