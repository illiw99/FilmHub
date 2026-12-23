"use client";
import { useEffect, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { IconButton } from "../../components/ui";
import { apiJson } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import type { ClubTeam, Organization, TeamRole } from "../../lib/types";
import { TeamRoleOptions } from "./admin-memberships";
import { roleNames } from "./team-switcher";
type Account = { id: string; name: string; email: string; disabled: boolean };
type Assignment = { membership_id: string; team_id: string; role: TeamRole };
export type Member = {
  id: string;
  name: string;
  disabled: boolean;
  is_admin: boolean;
  memberships: Assignment[];
};
export type Mutation = (path: string, method: string, body?: object) => Promise<boolean>;
export function AdminGrants({
  api,
  org,
  members,
  mutate,
  busy,
}: {
  api: string;
  org: Organization;
  members: Member[];
  mutate: Mutation;
  busy: boolean;
}) {
  const { t, locale } = useLocale();
  const [users, setUsers] = useState<Account[]>();
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState("");
  const confirm = useConfirm(org.id);
  const admins = members.filter((m) => m.is_admin);
  useEffect(() => {
    const ctrl = new AbortController();
    void apiJson<Account[]>(api + "/admin/users", { signal: ctrl.signal })
      .then((items) => {
        if (!ctrl.signal.aborted) setUsers(items);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [api]);
  const path = "/admin/organizations/" + org.id + "/admins/";
  return (
    <section className="clubRow">
      <h2>{t("Organization admins")}</h2>
      <p>
        {t(
          "Organization admins manage teams and members. Film access requires a separate team membership.",
        )}
      </p>
      {failed && <p role="alert">{t("Could not load administration.")}</p>}
      {users && (
        <form
          className="clubInline"
          onSubmit={async (event) => {
            event.preventDefault();
            const user = users.find((u) => u.id === selected);
            if (!user) return;
            if (
              (await confirm("Add administrator", user.email + " · " + org.name, false)) &&
              (await mutate(path + selected, "PUT"))
            )
              setSelected("");
          }}
        >
          <label>
            {t("Choose account")}
            <select required value={selected} onChange={(event) => setSelected(event.target.value)}>
              <option value="" disabled>
                {t("Choose account")}
              </option>
              {users
                .filter((u) => !u.disabled && !admins.some((a) => a.id === u.id))
                .map((u) => (
                  <option value={u.id} key={u.id}>
                    {u.name} · {u.email}
                  </option>
                ))}
            </select>
          </label>
          <button className="secondary" disabled={busy || !selected}>
            <ActionIcon name="shield" />
            {t("Add administrator")}
          </button>
        </form>
      )}
      {!admins.length && <p>{t("No organization admins yet.")}</p>}
      {admins.map((m) => (
        <div key={m.id} className="clubItem">
          <strong>{m.name}</strong>
          <IconButton
            className="secondary adminDanger"
            disabled={busy}
            label={t("Remove administrator") + ": " + m.name}
            onClick={async () => {
              const message =
                locale === "de"
                  ? m.name +
                    " als Admin von " +
                    org.name +
                    " entfernen? Die Teamrollen bleiben erhalten."
                  : "Remove " +
                    m.name +
                    " as an administrator of " +
                    org.name +
                    "? Team roles are unchanged.";
              if (await confirm("Remove administrator", message))
                await mutate(path + m.id, "DELETE");
            }}
          >
            <ActionIcon name="close" />
          </IconButton>
        </div>
      ))}
    </section>
  );
}

export function MemberRow({
  member,
  teams,
  mutate,
  busy,
  canEdit,
}: {
  member: Member;
  teams: ClubTeam[];
  mutate: Mutation;
  busy: boolean;
  canEdit: boolean;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(member.id);
  const available = teams.filter(
    (team) => !member.memberships.some((ms) => ms.team_id === team.id),
  );
  const teamName = (id: string) => teams.find((team) => team.id === id)?.name || id;
  return (
    <details className="clubRow">
      <summary>
        <span>
          <strong>{member.name}</strong>
          {member.is_admin && <span className="adminStatus">{t("Organization admin")}</span>}
          <small>
            {member.memberships
              .map((ms) => teamName(ms.team_id) + " · " + t(roleNames[ms.role]))
              .join(" / ") || t("No team membership")}
          </small>
        </span>
        <ActionIcon name="chevron" />
      </summary>
      {!canEdit ? (
        <p>{t("Ask another administrator to change your own team permissions.")}</p>
      ) : (
        <>
          {member.memberships.map((ms) => {
            const name = teamName(ms.team_id);
            const path = "/teams/" + ms.team_id + "/memberships/" + ms.membership_id;
            return (
              <div key={ms.membership_id} className="clubItem">
                <strong>{name}</strong>
                <div className="clubInline">
                  <select
                    value={ms.role}
                    disabled={busy}
                    aria-label={t("Team role") + ": " + member.name + " · " + name}
                    onChange={async (event) => {
                      const role = event.target.value as TeamRole;
                      const message =
                        member.name +
                        " · " +
                        name +
                        ": " +
                        t(roleNames[ms.role]) +
                        " → " +
                        t(roleNames[role]);
                      if (await confirm("Change role", message))
                        await mutate(path, "PATCH", { role });
                    }}
                  >
                    <TeamRoleOptions />
                  </select>
                  <IconButton
                    className="secondary adminDanger"
                    disabled={busy}
                    label={t("Remove from team") + ": " + member.name + " · " + name}
                    onClick={async () => {
                      const prompt =
                        locale === "de"
                          ? member.name +
                            " aus " +
                            name +
                            " entfernen? Andere Mitgliedschaften bleiben bestehen."
                          : "Remove " +
                            member.name +
                            " from " +
                            name +
                            "? Other memberships will not change.";
                      if (await confirm("Remove from team", prompt)) await mutate(path, "DELETE");
                    }}
                  >
                    <ActionIcon name="trash" />
                  </IconButton>
                </div>
              </div>
            );
          })}
          {!!available.length && (
            <form
              className="clubInline"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const entries = new FormData(form);
                const team = String(entries.get("team"));
                const role = entries.get("role") as TeamRole;
                if (
                  (await confirm(
                    "Assign team",
                    member.name + " · " + teamName(team) + " · " + t(roleNames[role]),
                    false,
                  )) &&
                  (await mutate("/teams/" + team + "/members/" + member.id, "POST", { role }))
                )
                  form.reset();
              }}
            >
              <label>
                {t("Add team")}
                <select name="team" required defaultValue="">
                  <option disabled value="">
                    {t("Choose team")}
                  </option>
                  {available.map((team) => (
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
              <button className="secondary" disabled={busy}>
                <ActionIcon name="add" />
                {t("Assign team")}
              </button>
            </form>
          )}
        </>
      )}
    </details>
  );
}
