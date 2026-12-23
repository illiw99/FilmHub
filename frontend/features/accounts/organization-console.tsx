"use client";
import { useEffect, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { IconButton } from "../../components/ui";
import { LoadingState } from "../../components/content-state";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity, ClubTeam, Organization, TeamRole } from "../../lib/types";
import { AdminGrants, MemberRow, type Member, type Mutation } from "./organization-members";
import { TeamRoleOptions } from "./admin-memberships";
import AuditHistory, { type Audit } from "./audit-history";
import { BrandEditor, BrandMark } from "./branding";
import { roleNames } from "./team-switcher";
import "./admin-console.css";
import "./organizations.css";

type Invite = {
  id: string;
  email: string;
  role: TeamRole;
  team_id: string;
  expires_at: string;
  used: boolean;
};
type Directory = Organization & { teams: ClubTeam[]; members: Member[]; invitations: Invite[] };
const sections = [
  ["teams", "Teams", "team"],
  ["members", "Members", "person"],
  ["invitations", "Invitations", "mail"],
  ["audit", "Audit history", "history"],
] as const;
type Section = (typeof sections)[number][0];
const request = (method: string, data?: object) => ({
  method,
  ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
});

// A form in another section must never be resubmitted to a different club.
function useDiscardChanges() {
  const confirm = useConfirm();
  const { t } = useLocale();
  return (scope: string) => {
    const changed =
      Array.from(
        document.querySelectorAll<HTMLInputElement>(scope + " input:is([name=email],[name=name])"),
      ).some((input) => input.value !== input.defaultValue) ||
      document.querySelector(scope + " [data-color-dirty=true]");
    return !changed || confirm("Discard", t("Discard unsaved organization changes?"));
  };
}

export default function OrganizationConsole({
  identity,
  api,
  onChanged,
  onClose,
  onPlatform,
}: {
  identity: Identity;
  api: string;
  onChanged: () => void;
  onClose: () => void;
  onPlatform?: () => void;
}) {
  const { t } = useLocale();
  const canDiscard = useDiscardChanges();
  const [clubs, setClubs] = useState<Organization[]>();
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get("club"));
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const platform = identity.is_maintainer;
  useEffect(() => {
    if (!platform) {
      setClubs(identity.organizations?.filter((org) => org.is_admin) ?? []);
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
  }, [api, platform, revision, identity.organizations]);
  // Only an unscoped landing may pick the first club. An old bookmark must
  // not turn a write intended for one club into a write to another.
  const active = selected === null ? clubs?.[0] : clubs?.find((org) => org.id === selected);
  // A rename can change alphabetical order. Keep the same club open.
  useEffect(() => {
    if (active && selected !== active.id) setSelected(active.id);
  }, [active?.id, selected]);
  function choose(id: string) {
    setSelected(id);
    setCreating(false);
    setError("");
    const url = new URL(location.href);
    url.searchParams.set("club", id);
    history.replaceState({ filmhubProfile: history.state?.filmhubProfile }, "", url);
  }
  async function create(name: string) {
    if (
      !name ||
      pending ||
      !(await canDiscard(".orgConsole .clubPanel")) ||
      !(await canDiscard(".orgConsole .clubTools"))
    )
      return;
    setPending(true);
    setError("");
    try {
      const org = await apiJson<Organization>(
        api + "/admin/organizations",
        request("POST", { name }),
      );
      setClubs((items) => [...(items || []), org]);
      choose(org.id);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="adminConsole orgConsole" aria-labelledby="org-title">
      <header className="adminHeading">
        <h1 id="org-title">
          <ActionIcon name="team" />
          {t("Organizations")}
        </h1>
        <div className="adminHeaderTools">
          {onPlatform && (
            <button type="button" className="secondary" onClick={onPlatform}>
              <ActionIcon name="shield" />
              {t("Admin console")}
            </button>
          )}
          <button
            className="secondary adminBack"
            type="button"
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
          <div className="orgSelector">
            {!!clubs.length && (
              <>
                {active && (
                  <BrandMark
                    name={active.name}
                    brand={active}
                    base={api + "/api/organizations/" + active.id}
                  />
                )}
                <label>
                  {t("Organization")}
                  <select
                    disabled={pending || (!!active && clubs.length === 1)}
                    value={active?.id ?? ""}
                    onChange={async (event) => {
                      const id = event.target.value;
                      if (await canDiscard(".orgConsole")) choose(id);
                    }}
                  >
                    {!active && (
                      <option value="" disabled>
                        {t("Choose organization")}
                      </option>
                    )}
                    {clubs.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {platform && (
              <button
                type="button"
                className="secondary"
                aria-expanded={creating}
                onClick={() => {
                  setCreating(!creating);
                  setError("");
                }}
              >
                <ActionIcon name={creating ? "close" : "add"} />
                {t(creating ? "Cancel" : "New organization")}
              </button>
            )}
          </div>
          {platform && creating && (
            <form
              className="adminSurface clubInline"
              onSubmit={(event) => {
                event.preventDefault();
                void create(String(new FormData(event.currentTarget).get("name")).trim());
              }}
            >
              <label>
                {t("Organization name")}
                <input autoFocus required maxLength={120} pattern=".*\S.*" name="name" />
              </label>
              <button className="primary" disabled={pending}>
                {t("Create organization")}
              </button>
            </form>
          )}
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          {active ? (
            <OrganizationWorkspace
              key={active.id}
              api={api}
              identity={identity}
              org={active}
              clubs={clubs}
              onChanged={() => {
                setRevision((n) => n + 1);
                onChanged();
              }}
            />
          ) : clubs.length ? (
            <p role="alert" className="notice error">
              {t("This organization is unavailable. Select another organization.")}
            </p>
          ) : (
            <p>{t("Create an organization before adding teams.")}</p>
          )}
        </>
      )}
    </section>
  );
}

function OrganizationWorkspace({
  api,
  org,
  clubs,
  identity,
  onChanged,
}: {
  api: string;
  org: Organization;
  clubs: Organization[];
  identity: Identity;
  onChanged: () => void;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(org.id);
  const canDiscard = useDiscardChanges();
  const [section, setSection] = useState<Section>("teams");
  const [data, setData] = useState<Directory>();
  const [audit, setAudit] = useState<Audit[]>();
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [link, setLink] = useState("");
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const root = api + "/api/organizations/" + org.id;
  const platform = !!identity.is_maintainer;
  const url = (path: string) => (path.startsWith("/admin/") ? api + path : root + path);
  useEffect(() => {
    const ctrl = new AbortController();
    setProblem("");
    setRefreshing(true);
    setAudit(undefined);
    void Promise.all([
      apiJson<Directory>(root, { signal: ctrl.signal }),
      section === "audit" ? apiJson<Audit[]>(root + "/audit", { signal: ctrl.signal }) : undefined,
    ])
      .then(([directory, events]) => {
        if (!ctrl.signal.aborted) {
          setData(directory);
          setAudit(events);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setProblem(t("Unable to load this organization."));
          setData(undefined);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setRefreshing(false);
      });
    return () => ctrl.abort();
  }, [root, retry, section]);
  async function reload() {
    const fresh = await apiJson<Directory>(root);
    setData(fresh);
    onChanged();
  }
  const mutate: Mutation = async (path, method, payload) => {
    if (saving || refreshing) return false;
    setProblem("");
    setNotice("");
    setLink("");
    setSaving(true);
    try {
      const result = await apiJson<{ link?: string; delivered?: boolean }>(
        url(path),
        request(method, payload),
      );
      if (result.link) setLink(result.link);
      setNotice(
        t(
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
        setProblem(t("Unable to load this organization."));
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
  const visible =
    data?.members.filter(
      (m) =>
        (!filter || m.memberships.some((ms) => ms.team_id === filter)) &&
        m.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ) ?? [];
  const invites =
    data?.invitations.filter(
      (invite) => !invite.used && Date.parse(invite.expires_at) > Date.now(),
    ) ?? [];
  async function show(next: Section, teamId?: string) {
    if (next === section || !(await canDiscard(".clubPanel"))) return;
    if (teamId) {
      setFilter(teamId);
      setQuery("");
    }
    setSection(next);
    setLink("");
    setNotice("");
    setProblem("");
    setEditing("");
  }
  return (
    <>
      {data && (
        <div className="clubTools">
          <details>
            <summary>
              <ActionIcon name="tune" />
              {t("Organization settings")}
            </summary>
            <BrandEditor
              key={data.name}
              base={root}
              record={data}
              onSaved={reload}
              disabled={saving || refreshing}
            />
          </details>
          <IconButton
            className="secondary"
            label={t("Refresh")}
            disabled={saving}
            onClick={() => setRetry((n) => n + 1)}
          >
            <ActionIcon name="refresh" />
          </IconButton>
        </div>
      )}
      <nav aria-label={t("Organization console")} className="orgSections">
        {sections.map(([key, label, icon]) => (
          <button
            type="button"
            key={key}
            aria-pressed={section === key}
            disabled={saving}
            onClick={() => show(key)}
          >
            <ActionIcon name={icon} />
            {t(label)}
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
          {section === "teams" && (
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
                <label>
                  {t("New team name")}
                  <input type="text" name="name" required maxLength={120} pattern=".*\S.*" />
                </label>
                <button className="primary" disabled={saving}>
                  <ActionIcon name="add" />
                  {t("Create team")}
                </button>
              </form>
              {!data.teams.length && <p>{t("No teams yet.")}</p>}
              {data.teams.map((team) => {
                const members = data.members.filter((m) =>
                  m.memberships.some((ms) => ms.team_id === team.id),
                );
                const managed = members.some(
                  (m) =>
                    !m.disabled &&
                    m.memberships.some((ms) => ms.team_id === team.id && ms.role === "manager"),
                );
                const path = root + "/teams/" + team.id;
                return (
                  <section className="clubRow" key={team.id}>
                    <div className="clubItem">
                      <BrandMark name={team.name} brand={team} base={path} />
                      <div>
                        <h3>{team.name}</h3>
                        <small>
                          {t("Members")}: {members.length}
                          {!managed && <> · {t("No active manager")}</>}
                        </small>
                      </div>
                      <div className="clubInline">
                        <button
                          type="button"
                          className="secondary"
                          disabled={saving}
                          onClick={() => void show("members", team.id)}
                        >
                          <ActionIcon name="person" />
                          {t("Members")}
                        </button>
                        <IconButton
                          label={t("Team settings") + ": " + team.name}
                          aria-expanded={editing === team.id}
                          disabled={saving}
                          className="secondary"
                          onClick={async () => {
                            if (await canDiscard(".clubPanel .brandForm"))
                              setEditing(editing === team.id ? "" : team.id);
                          }}
                        >
                          <ActionIcon name="tune" />
                        </IconButton>
                      </div>
                    </div>
                    {editing === team.id && (
                      <>
                        <BrandEditor
                          key={team.name}
                          base={path}
                          record={team}
                          team
                          onSaved={reload}
                          disabled={saving}
                        />
                        {platform && clubs.length > 1 && (
                          <form
                            className="clubInline clubMove"
                            onSubmit={async (event) => {
                              event.preventDefault();
                              const id = String(
                                new FormData(event.currentTarget).get("organization"),
                              );
                              const destination = clubs.find((c) => c.id === id);
                              if (!destination) return;
                              const message =
                                locale === "de"
                                  ? team.name +
                                    " mit allen Mitgliedern und Videos nach " +
                                    destination.name +
                                    " verschieben? Offene Einladungen und Codes werden ungültig."
                                  : "Move " +
                                    team.name +
                                    " with all its members and footage to " +
                                    destination.name +
                                    "? Pending invitations and codes will expire.";
                              if (
                                (await confirm("Move team", message)) &&
                                (await mutate("/admin/teams/" + team.id, "PATCH", {
                                  organization_id: id,
                                }))
                              ) {
                                setEditing("");
                                setFilter("");
                              }
                            }}
                          >
                            <label>
                              {t("Move to organization")}
                              <select name="organization" required defaultValue="">
                                <option disabled value="">
                                  {t("Choose organization")}
                                </option>
                                {clubs
                                  .filter((c) => c.id !== org.id)
                                  .map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                              </select>
                            </label>
                            <button className="secondary adminDanger" disabled={saving}>
                              {t("Move team")}
                            </button>
                          </form>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
            </>
          )}
          {section === "members" && (
            <>
              {platform && (
                <AdminGrants
                  api={api}
                  org={org}
                  members={data.members}
                  mutate={mutate}
                  busy={saving}
                />
              )}
              <div className="clubInline">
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
                  <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                    <option value="">{t("All teams")}</option>
                    {data.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {!visible.length && (
                <div className="clubInline">
                  <p>{t(data.members.length ? "No matching members." : "No members yet.")}</p>
                  {(filter || query) && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setFilter("");
                        setQuery("");
                      }}
                    >
                      {t("Clear filters")}
                    </button>
                  )}
                  <button type="button" className="secondary" onClick={() => show("invitations")}>
                    {t("New invitation")}
                  </button>
                </div>
              )}
              {visible.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  teams={data.teams}
                  busy={saving}
                  mutate={mutate}
                  canEdit={platform || member.id !== identity.user_id}
                />
              ))}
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
                  if (await mutate("/invitations", "POST", Object.fromEntries(entries)))
                    form.reset();
                }}
              >
                <label>
                  {t("Email")}
                  <input required name="email" type="email" maxLength={254} />
                </label>
                <label>
                  {t("Team")}
                  <select name="team_id" defaultValue="" required>
                    <option value="" disabled>
                      {t("Choose team")}
                    </option>
                    {data.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Team role")}
                  <select name="role">
                    <TeamRoleOptions />
                  </select>
                </label>
                <button className="primary" disabled={saving || !data.teams.length}>
                  <ActionIcon name="mail" />
                  {t("Send invitation")}
                </button>
              </form>
              {!invites.length && <p>{t("No active invitations.")}</p>}
              {invites.map((item) => (
                <div className="clubItem clubRow" key={item.id}>
                  <div>
                    <strong>{item.email}</strong>
                    <p>
                      {teamName(item.team_id)} · {t(roleNames[item.role])} · {t("Expires")}:{" "}
                      {new Date(item.expires_at).toLocaleDateString(locale)}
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
                          item.email + " · " + teamName(item.team_id),
                        )
                      )
                        await mutate("/invitations/" + item.id, "DELETE");
                    }}
                  >
                    <ActionIcon name="trash" />
                  </IconButton>
                </div>
              ))}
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
