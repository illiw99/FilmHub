"use client";
import { useEffect, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { IconButton } from "../../components/ui";
import { apiJson } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import type { ClubTeam, Organization, TeamRole } from "../../lib/types";
import { TeamRoleOptions } from "./admin-memberships";
import { memberLabel } from "./profile-avatar";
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
export function AddAccount({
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
  const { t } = useLocale();
  const [users, setUsers] = useState<Account[]>();
  const [failed, setFailed] = useState(false);
  const [account, setAccount] = useState("");
  const confirm = useConfirm(org.id);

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

  return (
    <>
      {users && (
        <details className="clubRow addClubAccount">
          <summary>
            <ActionIcon name="personAdd" />
            {t("Add an existing account")}
            <ActionIcon name="chevron" />
          </summary>
          <p>
            {t("Club membership does not grant film access. Choose a team and role separately.")}
          </p>
          <form
            className="clubInline"
            onSubmit={async (event) => {
              event.preventDefault();
              const user = users.find((u) => u.id === account);
              if (!user) return;
              if (
                (await confirm("Add to club", user.email + " · " + org.name, false)) &&
                (await mutate("/admin/organizations/" + org.id + "/members/" + account, "PUT"))
              )
                setAccount("");
            }}
          >
            <label>
              {t("Choose account")}
              <select
                name="account"
                value={account}
                onChange={(event) => setAccount(event.target.value)}
                required
              >
                <option value="" disabled>
                  {t("Choose account")}
                </option>
                {users
                  .filter((u) => !u.disabled && !members.some((m) => m.id === u.id))
                  .map((user) => (
                    <option key={user.id} value={user.id}>
                      {memberLabel(user.name, user.id)} · {user.email}
                    </option>
                  ))}
              </select>
            </label>
            <button className="primary" disabled={busy || !account}>
              <ActionIcon name="personAdd" />
              {t("Add to club")}
            </button>
          </form>
        </details>
      )}
      {failed && <p role="alert">{t("Could not load administration.")}</p>}
    </>
  );
}

export function MemberRow({
  member,
  teams,
  mutate,
  busy,
  self,
  platform,
}: {
  member: Member;
  teams: ClubTeam[];
  mutate: Mutation;
  busy: boolean;
  self: boolean;
  platform: boolean;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(member.id);
  const ownAccess = self && !platform;
  const available = teams.filter(
    (team) => !member.memberships.some((ms) => ms.team_id === team.id),
  );
  const teamName = (id: string) => teams.find((team) => team.id === id)?.name || id;
  return (
    <details className="clubRow">
      <summary>
        <span>
          <strong>
            {member.name}
            {self && " (" + t("You") + ")"}
          </strong>
          {member.is_admin && <span className="adminStatus">{t("Club admin")}</span>}
          <small>
            {member.memberships
              .map((ms) => teamName(ms.team_id) + " · " + t(roleNames[ms.role]))
              .join(" / ") || t("No team membership")}
          </small>
        </span>
        <ActionIcon name="chevron" />
      </summary>
      {ownAccess && (
        <p>
          {t(
            "You can assign yourself as a player or coach. Only another administrator can change your manager role.",
          )}
        </p>
      )}
      {!member.memberships.length && !member.is_admin && (
        <div className="orgDelete">
          <button
            type="button"
            className="secondary adminDanger"
            disabled={busy}
            onClick={async () => {
              const message =
                locale === "de"
                  ? member.name + " aus diesem Verein entfernen? Das Konto bleibt erhalten."
                  : "Remove " + member.name + " from this club? Their account will not be deleted.";
              if (await confirm("Remove from club", message))
                await mutate("/members/" + member.id, "DELETE");
            }}
          >
            <ActionIcon name="trash" />
            {t("Remove from club")}
          </button>
        </div>
      )}
      {member.memberships.map((ms) => {
        const name = teamName(ms.team_id);
        if (ownAccess && ms.role === "manager")
          return (
            <div key={ms.membership_id} className="clubItem">
              <strong>{name}</strong>
              <span>{t("Manager")}</span>
            </div>
          );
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
                  if (await confirm("Change role", message)) await mutate(path, "PATCH", { role });
                }}
              >
                <TeamRoleOptions allowManager={!ownAccess} />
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
              <TeamRoleOptions allowManager={!ownAccess} />
            </select>
          </label>
          <button className="secondary" disabled={busy}>
            <ActionIcon name="add" />
            {t("Assign team")}
          </button>
        </form>
      )}
    </details>
  );
}

export function AssignMember({
  onInvite,
  members,
  team,
  actor,
  platform,
  busy,
  mutate,
}: {
  onInvite: () => void;
  members: Member[];
  team: ClubTeam;
  actor?: string | null;
  platform: boolean;
  busy: boolean;
  mutate: Mutation;
}) {
  const { t } = useLocale();
  const confirm = useConfirm(team.id);
  const [selected, setSelected] = useState("");
  const choices = members
    .filter((m) => !m.disabled && !m.memberships.some((ms) => ms.team_id === team.id))
    .sort((a, b) => Number(b.id === actor) - Number(a.id === actor));
  const member = choices.find((m) => m.id === selected);
  if (!choices.length)
    return (
      <div className="clubInline clubInvitePrompt">
        <p>
          {t(
            members.some((m) => !m.disabled)
              ? "All active members already belong to this team."
              : "No active club members.",
          )}
        </p>
        <button type="button" className="secondary" disabled={busy} onClick={onInvite}>
          <ActionIcon name="mail" />
          {t("New invitation")}
        </button>
      </div>
    );
  return (
    <form
      className="clubInline addTeamMember"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!member) return;
        const form = e.currentTarget;
        const role = new FormData(form).get("role") as TeamRole;
        if (
          (await confirm(
            "Assign member",
            member.name + " · " + team.name + " · " + t(roleNames[role]),
            false,
          )) &&
          (await mutate("/teams/" + team.id + "/members/" + member.id, "POST", { role }))
        )
          setSelected("");
      }}
    >
      <label>
        {t("Club member")}
        <select
          name="person"
          value={member?.id || ""}
          required
          disabled={busy}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option disabled value="">
            {t("Choose member")}
          </option>
          {choices.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {actor === m.id ? " (" + t("You") + ")" : ""}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("Team role")}
        <select name="role" key={member?.id || ""} disabled={!member || busy}>
          <TeamRoleOptions allowManager={platform || actor !== member?.id} />
        </select>
      </label>
      <button className="primary" type="submit" disabled={!member || busy}>
        {t("Assign member")}
      </button>
    </form>
  );
}
