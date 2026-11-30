"use client";
import { scoutLabels } from "./game-stats";
import { useEffect, useState, type FormEvent } from "react";
import { apiJson } from "./api-client";

type User = {
  id: string;
  email: string;
  name: string;
  disabled: boolean;
  is_maintainer: boolean;
  role: string | null;
  team_id: string | null;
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
    original_filename?: string;
    filename?: string;
    size_bytes?: number;
    changes?: Record<string, { before: AuditValue; after: AuditValue }>;
  };
};
const auditActions: Record<string, string> = {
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
function auditValue(field: string, value: AuditValue) {
  if (field === "down" && value === 0) return "PAT";
  return (Array.isArray(value) ? value.join(", ") : value === null ? "" : String(value)) || "—";
}
type Diagnostics = {
  email_configured: boolean;
  email_delivery_failed: boolean;
  processing_failures: { id: string; team_id: string; error: string }[];
};
type LinkResult = { link: string; expires_at: string };

export default function AdminConsole({
  api,
  onClose,
  onChanged,
}: {
  api: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState("users");
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [auditQuery, setAuditQuery] = useState("");
  const [link, setLink] = useState<LinkResult | null>(null);
  async function refresh() {
    const [nextUsers, nextInvites, nextAudit, nextDiagnostics, nextTeams] = await Promise.all([
      apiJson<User[]>(`${api}/admin/users`),
      apiJson<Invitation[]>(`${api}/admin/invitations`),
      apiJson<Audit[]>(`${api}/admin/audit`),
      apiJson<Diagnostics>(`${api}/admin/diagnostics`),
      apiJson<Team[]>(`${api}/admin/teams`),
    ]);
    setTeams(nextTeams);
    setUsers(nextUsers);
    setInvitations(nextInvites);
    setAudit(nextAudit);
    setDiagnostics(nextDiagnostics);
  }
  useEffect(() => {
    refresh()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [api]);
  async function mutate(path: string, method: string, body?: object) {
    setBusy(true);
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
      setMessage(result.link ? "Access link created. Share it privately below." : "Changes saved.");
      await refresh();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save changes.");
    } finally {
      setBusy(false);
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
          <span className="roomEyebrow">APPLICATION ADMINISTRATION</span>
          <h1 id="admin-title">Maintainer console</h1>
          <p>Manage access and review application activity.</p>
        </div>
        <button className="secondary" onClick={onClose}>
          Back to Film Hub
        </button>
      </header>
      <nav className="adminTabs" aria-label="Administration sections">
        {["users", "teams", "invitations", "audit", "diagnostics"].map((item) => (
          <button
            className="secondary"
            key={item}
            aria-pressed={tab === item}
            onClick={() => setTab(item)}
          >
            {item === "audit"
              ? "Audit history"
              : item === "diagnostics"
                ? "Operations"
                : item[0].toUpperCase() + item.slice(1)}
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
        <section className="issuedLink" aria-label="Private access link">
          <h2>Share this link privately</h2>
          <p>
            This link works once and expires {new Date(link.expires_at).toLocaleString()}. It is
            only shown now.
          </p>
          <input
            aria-label="Single-use access link"
            value={link.link}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
          <button
            className="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link.link);
                setMessage("Link copied.");
              } catch {
                setMessage("Select the link above and copy it manually.");
              }
            }}
          >
            Copy link
          </button>
          <button className="secondary" onClick={() => setLink(null)}>
            Dismiss
          </button>
        </section>
      )}
      {loading ? (
        <p role="status">Loading administration…</p>
      ) : (
        <>
          {tab === "teams" && (
            <section>
              <h2>Teams</h2>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void mutate("teams", "POST", { name: data.get("name") });
                }}
              >
                <label>
                  New team name
                  <input name="name" required maxLength={120} />
                </label>
                <button disabled={busy}>Create team</button>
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
                    Team name
                    <input name="name" required maxLength={120} defaultValue={team.name} />
                  </label>
                  <button disabled={busy}>Rename team</button>
                </form>
              ))}
            </section>
          )}
          {tab === "users" && (
            <>
              <h2>Accounts</h2>
              <div className="adminTableWrap">
                <table className="adminTable">
                  <thead>
                    <tr>
                      <th scope="col">Person</th>
                      <th scope="col">Team</th>
                      <th scope="col">Team role</th>
                      <th scope="col">Maintainer</th>
                      <th scope="col">Status</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td>
                          <strong>{user.name}</strong>
                          <small>{user.email}</small>
                        </td>
                        <td>
                          <select
                            aria-label={`Team for ${user.email}`}
                            value={user.team_id || ""}
                            disabled={busy}
                            onChange={(event) => {
                              const team = teams.find((t) => t.id === event.target.value);
                              if (
                                team &&
                                window.confirm(
                                  `Assign ${user.email} to ${team.name} and end their current sessions?`,
                                )
                              )
                                void mutate(`users/${user.id}`, "PATCH", { team_id: team.id });
                            }}
                          >
                            <option value="" disabled>
                              No membership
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
                            aria-label={`Team role for ${user.email}`}
                            disabled={busy}
                            value={user.role || ""}
                            onChange={(event) => {
                              if (window.confirm(`Change ${user.email} to ${event.target.value}?`))
                                void mutate(`users/${user.id}`, "PATCH", {
                                  role: event.target.value,
                                });
                            }}
                          >
                            <option value="" disabled>
                              No membership
                            </option>
                            <option value="player">Player</option>
                            <option value="coach">Coach</option>
                          </select>
                        </td>
                        <td>
                          <button
                            className="secondary"
                            disabled={busy}
                            aria-label={`${user.is_maintainer ? "Remove" : "Grant"} maintainer access for ${user.email}`}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `${user.is_maintainer ? "Remove" : "Grant"} application maintainer access for ${user.email}?`,
                                )
                              )
                                void mutate(`users/${user.id}`, "PATCH", {
                                  is_maintainer: !user.is_maintainer,
                                });
                            }}
                          >
                            {user.is_maintainer ? "Maintainer" : "Team member"}
                          </button>
                        </td>
                        <td>{user.disabled ? "Disabled" : "Active"}</td>
                        <td>
                          <div className="adminRowActions">
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `${user.disabled ? "Enable" : "Disable"} ${user.email}?`,
                                  )
                                )
                                  void mutate(`users/${user.id}`, "PATCH", {
                                    disabled: !user.disabled,
                                  });
                              }}
                            >
                              {user.disabled ? "Enable" : "Disable"}
                            </button>
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => {
                                if (window.confirm(`Sign ${user.email} out of all devices?`))
                                  void mutate(`users/${user.id}/revoke-sessions`, "POST");
                              }}
                            >
                              Revoke sessions
                            </button>
                            <button
                              className="secondary"
                              disabled={busy || user.disabled}
                              onClick={() => void mutate(`users/${user.id}/reset-password`, "POST")}
                            >
                              Reset link
                            </button>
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
              <h2>Invite a teammate</h2>
              <p>Send a private link. Your teammate chooses their own password.</p>
              <form onSubmit={invite} className="inviteForm">
                <fieldset disabled={busy}>
                  <label htmlFor="invite-email">Email</label>
                  <input id="invite-email" name="email" type="email" maxLength={254} required />
                  <label htmlFor="invite-team">Team</label>
                  <select required name="team" id="invite-team" defaultValue="">
                    <option value="" disabled>
                      Choose team
                    </option>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="invite-role">Team role</label>
                  <select id="invite-role" name="role">
                    <option value="player">Player</option>
                    <option value="coach">Coach</option>
                  </select>
                  <button className="primary">Create invitation</button>
                </fieldset>
              </form>
              <h2>Invitations</h2>
              {invitations.length === 0 ? (
                <p>No invitations yet.</p>
              ) : (
                <ul className="invitationList">
                  {invitations.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.email}</strong>
                        <small>
                          {teams.find((team) => team.id === item.team_id)?.name} · {item.role} ·
                          Expires {new Date(item.expires_at).toLocaleString()}
                          {item.used || item.used_at
                            ? " · No longer active"
                            : item.cancelled_at
                              ? " · Cancelled"
                              : ""}
                        </small>
                      </div>
                      <button
                        className="secondary"
                        disabled={busy || !!item.used || !!item.used_at || !!item.cancelled_at}
                        onClick={() => void mutate(`invitations/${item.id}`, "DELETE")}
                      >
                        Cancel invitation
                      </button>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void mutate("invitations", "POST", { email: item.email, role: item.role })
                        }
                      >
                        Reissue link
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {tab === "audit" && (
            <>
              <h2>Audit history</h2>
              <p>
                Recent account activity, uploads, deletion requests, and play-information changes.
              </p>
              <label htmlFor="audit-search">Filter audit history</label>
              <input
                id="audit-search"
                type="search"
                value={auditQuery}
                onChange={(event) => setAuditQuery(event.target.value)}
                placeholder="Person, action, play or change"
              />
              {audit.length === 0 ? (
                <p>No events recorded yet.</p>
              ) : (
                <div className="adminTableWrap">
                  <table className="adminTable">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Person</th>
                        <th>Action</th>
                        <th>Record</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {audit
                        .filter((item) =>
                          `${item.actor_name || ""} ${item.actor || item.actor_id} ${item.action} ${auditActions[item.action] || ""} ${item.target || item.target_id} ${JSON.stringify(item.details || {})}`
                            .toLowerCase()
                            .includes(auditQuery.toLowerCase()),
                        )
                        .map((item) => (
                          <tr key={item.id}>
                            <td>{new Date(item.created_at).toLocaleString()}</td>
                            <td>
                              {item.actor_name || item.actor || item.actor_id || "System"}
                              {item.actor_name && <small>{item.actor || item.actor_id}</small>}
                            </td>
                            <td>{auditActions[item.action] || item.action}</td>
                            <td>
                              {item.details?.title && <strong>{item.details.title}</strong>}
                              <small>{item.target || item.target_id || "—"}</small>
                            </td>
                            <td className="auditDetails">
                              {item.details?.changes ? (
                                <ul>
                                  {Object.entries(item.details.changes).map(([field, change]) => (
                                    <li key={field}>
                                      <strong>{auditFields[field] || field}:</strong>{" "}
                                      {auditValue(field, change.before)} →{" "}
                                      {auditValue(field, change.after)}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <>
                                  {item.details?.original_filename || item.details?.filename || "—"}
                                  {item.details?.size_bytes !== undefined && (
                                    <small>
                                      {(item.details.size_bytes / 1048576).toFixed(1)} MB
                                    </small>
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
              <h2>Operations</h2>
              <p>Processing status and recent failures, separate from account audit history.</p>
              {diagnostics && (
                <>
                  <p>
                    Email delivery:{" "}
                    <strong>
                      {diagnostics.email_configured ? "SMTP configured" : "Manual links"}
                    </strong>
                    {diagnostics.email_delivery_failed
                      ? " · Latest delivery attempt failed. Share links manually and check SMTP settings."
                      : ""}
                  </p>
                  <h3>Processing failures</h3>
                  {diagnostics.processing_failures.length === 0 ? (
                    <p>No processing failures.</p>
                  ) : (
                    <ul className="invitationList">
                      {diagnostics.processing_failures.map((item) => (
                        <li key={item.id}>
                          <div>
                            <strong>Film {item.id}</strong>
                            <small>Team {item.team_id}</small>
                            <p>{item.error || "Processing failed."}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      <button
        className="secondary"
        disabled={busy || loading}
        onClick={() => {
          setError("");
          setLoading(true);
          refresh()
            .catch((e) => setError(e.message))
            .finally(() => setLoading(false));
        }}
      >
        Refresh
      </button>
    </section>
  );
}
