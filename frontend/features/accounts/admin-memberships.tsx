"use client";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { Button, IconButton } from "../../components/ui";
import { useLocale } from "../../lib/locale";
import { teamRoles, type Organization, type TeamRole } from "../../lib/types";

export type Membership = {
  role: TeamRole;
  team_id: string;
  tags: string[];
  tags_version: number;
  membership_id: string;
};

export function TeamRoleOptions({ allowManager = true }: { allowManager?: boolean } = {}) {
  const { t } = useLocale();
  return teamRoles
    .filter((role) => allowManager || role !== "manager")
    .map((role) => (
      <option value={role} key={role}>
        {t(role === "manager" ? "Manager" : role === "coach" ? "Coach" : "Player")}
      </option>
    ));
}

type Props = {
  user: { id: string; email: string; memberships: Membership[]; organization_ids?: string[] };
  organizations?: Organization[];
  teams: { id: string; name: string; organization_id?: string }[];
  opener: HTMLButtonElement;
  busy: boolean;
  onClose: () => void;
  onEnroll: (id: string) => Promise<boolean>;
  onChange: (path: string, method: string, data?: object) => void;
};

export default function AdminMemberships({
  user,
  organizations,
  teams,
  opener,
  busy,
  onClose,
  onEnroll,
  onChange,
}: Props) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(user.id);
  const dialog = useRef<HTMLDialogElement>(null);
  const clubs = organizations?.filter((org) => user.organization_ids?.includes(org.id));
  const others = organizations?.filter((org) => !user.organization_ids?.includes(org.id));
  const [club, setClub] = useState(clubs?.length === 1 ? clubs[0].id : "");
  const available = teams.filter(
    (team) =>
      (!organizations || team.organization_id === club) &&
      !user.memberships.some((m) => m.team_id === team.id),
  );
  const name = (id: string) => teams.find((team) => team.id === id)?.name ?? id;
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      node.close();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          (opener.isConnected && !opener.disabled
            ? opener
            : document.getElementById("admin-account-search")
          )?.focus({ preventScroll: true });
        }
      });
    };
  }, [opener]);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const teamId = String(data.get("team"));
    const role = String(data.get("role"));
    const transfer = data.get("transfer") === "on";
    if (transfer) {
      const current = name(user.memberships[0].team_id);
      if (
        !(await confirm(
          "Transfer to team",
          locale === "de"
            ? `${user.email} von ${current} zu ${name(teamId)} verschieben? Die bisherigen Tags werden gelöscht und alle Sitzungen beendet.`
            : `Move ${user.email} from ${current} to ${name(teamId)}? This clears their previous team tags and ends all sessions.`,
        ))
      )
        return;
      onChange(`users/${user.id}`, "PATCH", { team_id: teamId, role });
    } else {
      onChange(`teams/${teamId}/members/${user.id}`, "POST", { role });
    }
  }

  return (
    <dialog
      ref={dialog}
      className="adminMemberships"
      aria-labelledby="membership-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <div>
          <h2 id="membership-title">
            <ActionIcon name="team" />
            {t("Memberships")}
          </h2>
          <p>{user.email}</p>
        </div>
        <IconButton label={t("Close")} onClick={onClose} disabled={busy}>
          <ActionIcon name="close" />
        </IconButton>
      </header>
      {!!others?.length && (
        <form
          className="adminForm addClub"
          onSubmit={async (event) => {
            event.preventDefault();
            const id = String(new FormData(event.currentTarget).get("organization"));
            const name = others.find((o) => o.id === id)?.name;
            if (
              name &&
              (await confirm("Add to organization", user.email + " · " + name, false)) &&
              (await onEnroll(id))
            ) {
              setClub(id);
              requestAnimationFrame(() =>
                dialog.current?.querySelector<HTMLSelectElement>("#membership-team")?.focus(),
              );
            }
          }}
        >
          <fieldset disabled={busy}>
            <label htmlFor="membership-add-organization">{t("Add to organization")}</label>
            <select
              key={user.organization_ids?.join(",")}
              id="membership-add-organization"
              name="organization"
              required
              defaultValue=""
            >
              <option value="" disabled>
                {t("Choose organization")}
              </option>
              {others.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
            <button type="submit" className="secondary">
              <ActionIcon name="organization" />
              {t("Add to organization")}
            </button>
          </fieldset>
        </form>
      )}
      {!!clubs?.length && (
        <label className="membershipClub">
          {t("Organization")}
          <select value={club} onChange={(event) => setClub(event.target.value)}>
            <option value="" disabled>
              {t("Choose organization")}
            </option>
            {clubs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {user.memberships
        .filter(
          (m) =>
            !club || teams.some((team) => team.id === m.team_id && team.organization_id === club),
        )
        .map((member) => {
          const team = name(member.team_id);
          return (
            <div className="adminMembershipRow" key={member.membership_id}>
              <strong>{team}</strong>
              <span>
                {t(
                  member.role === "manager"
                    ? "Manager"
                    : member.role === "coach"
                      ? "Coach"
                      : "Player",
                )}
              </span>
              <IconButton
                className="adminDanger"
                label={t("Remove from team") + ": " + team}
                disabled={busy}
                onClick={async () => {
                  if (
                    await confirm(
                      "Remove from team",
                      locale === "de"
                        ? `${user.email} aus ${team} entfernen? Das Konto und andere Mitgliedschaften bleiben bestehen.`
                        : `Remove ${user.email} from ${team}? Their account and other memberships will not change.`,
                    )
                  )
                    onChange(
                      `teams/${member.team_id}/memberships/${member.membership_id}`,
                      "DELETE",
                    );
                }}
              >
                <ActionIcon name="trash" />
              </IconButton>
            </div>
          );
        })}
      {available.length ? (
        <form key={club} className="adminForm" onSubmit={assign}>
          <fieldset disabled={busy}>
            <label htmlFor="membership-team">{t("Add team")}</label>
            <select id="membership-team" name="team" required defaultValue="">
              <option value="" disabled>
                {t("Choose team")}
              </option>
              {available.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
            <label htmlFor="membership-role">{t("Team role")}</label>
            <select id="membership-role" name="role">
              <TeamRoleOptions />
            </select>
            {user.memberships.length === 1 && (
              <label className="membershipTransfer">
                <input type="checkbox" name="transfer" />
                {locale === "de" ? "Bisheriges Team ersetzen" : "Replace current team instead"}
              </label>
            )}
            <Button variant="primary">
              <ActionIcon name="add" />
              {t("Assign team")}
            </Button>
          </fieldset>
        </form>
      ) : (
        <p>
          {t(
            organizations && !club
              ? clubs?.length
                ? "Choose an organization first"
                : "Add a team after assigning an organization."
              : "No other teams available.",
          )}
        </p>
      )}
    </dialog>
  );
}
