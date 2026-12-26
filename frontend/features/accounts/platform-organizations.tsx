"use client";
import { useEffect, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { Button, IconButton } from "../../components/ui";
import { useLocale } from "../../lib/locale";
import type { Organization } from "../../lib/types";
import { memberLabel } from "./profile-avatar";
import { BrandMark } from "./branding";
import type { Team } from "./admin-console";
import type { Mutation } from "./organization-members";

export type PlatformOrganization = Organization & {
  admin_ids?: string[];
  trashed_team_count?: number;
};
type Account = {
  id: string;
  name: string;
  email: string;
  disabled: boolean;
  organization_ids?: string[];
};
type Props = {
  api: string;
  clubs: PlatformOrganization[];
  teams: Team[];
  users: Account[];
  onOpen: (id: string) => void;
  busy: boolean;
  mutate: Mutation;
};
export function TeamTransfer({
  team,
  teams,
  busy,
  onDelete,
  merge = false,
}: {
  team: Team;
  teams: Team[];
  busy: boolean;
  merge?: boolean;
  onDelete: (destinationId: string) => void;
}) {
  const { t, locale } = useLocale();
  const [destinationId, setDestinationId] = useState("");
  const options = teams.filter(
    (item) => item.id !== team.id && item.organization_id === team.organization_id,
  );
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
        {t(merge ? "Transfer and delete" : "Delete team")}
      </Button>
    </div>
  );
}

export default function PlatformOrganizations(props: Props) {
  const { t } = useLocale();
  const { clubs, busy, mutate } = props;
  return (
    <section className="platformClubs">
      <div>
        <h2>
          {t("Clubs")} <span className="adminTotal">{clubs.length}</span>
        </h2>
        <p>
          {t(
            "Assign club managers and transfer teams here. Use the team huddle to manage its roster, branding and invitations.",
          )}
        </p>
      </div>
      <form
        className="adminSurface clubInline newClubForm"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = String(new FormData(form).get("name") || "").trim();
          if (name && (await mutate("organizations", "POST", { name }))) form.reset();
        }}
      >
        <label>
          {t("Club name")}
          <input name="name" required maxLength={120} pattern=".*\S.*" />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          <ActionIcon name="add" />
          {t("Create club")}
        </button>
      </form>
      {clubs.map((org) => (
        <PlatformClub key={org.id} {...props} org={org} />
      ))}
    </section>
  );
}

function PlatformClub({
  org,
  api,
  teams,
  users,
  clubs,
  busy,
  mutate,
  onOpen,
}: Props & { org: PlatformOrganization }) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(org.id);
  const [selected, setSelected] = useState("");
  const [source, setSource] = useState("");
  const roster = users
    .filter((u) => u.organization_ids?.includes(org.id))
    .map((user) => ({ ...user, name: memberLabel(user.name, user.id) }));
  const admins = roster.filter((user) => org.admin_ids?.includes(user.id));
  const available = roster.filter((u) => !u.disabled && !org.admin_ids?.includes(u.id));
  const local = teams.filter((team) => team.organization_id === org.id);
  const team = local.find((item) => item.id === source);
  const path = "organizations/" + org.id;
  const user = available.find((u) => u.id === selected);
  return (
    <section className="clubRow platformClub">
      <div className="clubItem">
        <BrandMark name={org.name} brand={org} base={api + "/api/organizations/" + org.id} />
        <div>
          <h3>{org.name}</h3>
          <small>
            {t("Teams")}: {local.length} · {t("Members")}: {roster.length} · {t("Club managers")}:{" "}
            {admins.length}
          </small>
        </div>
        <button className="secondary" disabled={busy} onClick={() => onOpen(org.id)}>
          {t("Open club")}
          <ActionIcon name="forward" />
        </button>
      </div>
      <details>
        <summary>
          <ActionIcon name="shield" />
          {t("Manager access")}
          <ActionIcon name="chevron" />
        </summary>
        <p>
          {t(
            "Club managers manage members and can view and edit film and statistics for every team in the club.",
          )}
        </p>
        {available.length ? (
          <form
            className="clubInline"
            onSubmit={async (event) => {
              event.preventDefault();
              if (
                user &&
                (await confirm(
                  "Add manager",
                  user.email +
                    " · " +
                    org.name +
                    "\n" +
                    t("This grants access to every team in this club."),
                  false,
                )) &&
                (await mutate(path + "/admins/" + user.id, "PUT"))
              )
                setSelected("");
            }}
          >
            <label>
              {t("Club member")}
              <select
                value={user?.id || ""}
                onChange={(event) => setSelected(event.target.value)}
                required
              >
                <option disabled value="">
                  {t("Choose account")}
                </option>
                {available.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} · {u.email}
                  </option>
                ))}
              </select>
            </label>
            <button className="secondary" disabled={busy || !user}>
              <ActionIcon name="shield" />
              {t("Add manager")}
            </button>
          </form>
        ) : (
          <p>{t("Add the person to this club under Members first.")}</p>
        )}
        {admins.map((person) => (
          <div key={person.id} className="clubItem">
            <strong>{person.name}</strong>
            <IconButton
              className="secondary adminDanger"
              disabled={busy}
              label={t("Remove manager") + ": " + person.name}
              onClick={async () => {
                const message =
                  locale === "de"
                    ? person.name +
                      " als Manager von " +
                      org.name +
                      " entfernen? Die Teamrollen bleiben erhalten."
                    : "Remove " +
                      person.name +
                      " as a manager of " +
                      org.name +
                      "? Team roles are unchanged.";
                if (await confirm("Remove manager", message))
                  await mutate(path + "/admins/" + person.id, "DELETE");
              }}
            >
              <ActionIcon name="close" />
            </IconButton>
          </div>
        ))}
      </details>
      {!!local.length && (
        <details>
          <summary>
            <ActionIcon name="move" />
            {t("Team transfers")}
            <ActionIcon name="chevron" />
          </summary>
          <label>
            {t("Team")}
            <select
              disabled={busy}
              value={team?.id || ""}
              onChange={(event) => setSource(event.target.value)}
            >
              <option disabled value="">
                {t("Choose team")}
              </option>
              {local.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.rawName || item.name}
                </option>
              ))}
            </select>
          </label>
          {team && (
            <div key={team.id} className="clubTransfers">
              {clubs.length > 1 && (
                <form
                  className="clubInline"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const id = String(new FormData(event.currentTarget).get("organization"));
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
                      (await mutate("teams/" + team.id, "PATCH", { organization_id: id }))
                    )
                      setSource("");
                  }}
                >
                  <label>
                    {t("Move to club")}
                    <select name="organization" required defaultValue="">
                      <option disabled value="">
                        {t("Choose club")}
                      </option>
                      {clubs
                        .filter((c) => c.id !== org.id)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button className="secondary" disabled={busy}>
                    {t("Move team")}
                  </button>
                </form>
              )}
              {local.length > 1 && (
                <TeamTransfer
                  team={team}
                  teams={local}
                  busy={busy}
                  merge
                  onDelete={(id) =>
                    void mutate("teams/" + team.id + "/delete", "POST", { destination_team_id: id })
                  }
                />
              )}
              {local.length === 1 && clubs.length === 1 && (
                <p>{t("Choose a destination team first.")}</p>
              )}
            </div>
          )}
        </details>
      )}
      <details className="clubRemove">
        <summary>
          <ActionIcon name="trash" />
          {t("Delete club")}
          <ActionIcon name="chevron" />
        </summary>
        <div className="orgDelete">
          {!!org.trashed_team_count && (
            <small>
              {t("Teams in Trash")}: {org.trashed_team_count}.{" "}
              {t("Restore and move them or wait for permanent deletion.")}
            </small>
          )}
          {local.length > 0 && (
            <small>
              {t("Move or delete all teams before deleting this club.")}{" "}
              {t("Teams to move or delete")}:{" "}
              {local.map((team) => team.rawName || team.name).join(", ")}.
            </small>
          )}
          <button
            type="button"
            className="secondary adminDanger"
            disabled={busy || !!local.length || !!org.trashed_team_count}
            onClick={async () => {
              const text =
                locale === "de"
                  ? "Verein „" +
                    org.name +
                    "“ löschen? Mitgliedschaften, Managerrechte und Einladungen des Vereins werden entfernt. Konten und Audit-Verlauf bleiben bestehen."
                  : "Delete " +
                    org.name +
                    "? This removes its memberships, admin grants and invitations. User accounts and audit history are retained.";
              if (await confirm("Delete club", text)) await mutate(path, "DELETE");
            }}
          >
            <ActionIcon name="trash" />
            {t("Delete club")}
          </button>
        </div>
      </details>
    </section>
  );
}
