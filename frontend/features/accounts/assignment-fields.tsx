"use client";
import { useState } from "react";
import type { Organization } from "../../lib/types";
import { useLocale } from "../../lib/locale";
import { TeamRoleOptions } from "./admin-memberships";

type TeamOption = { id: string; name: string; organization_id?: string; rawName?: string };

// Platform forms choose a club first. Legacy API responses have no club list.
export function AssignmentFields({
  prefix,
  organizations,
  teams,
}: {
  prefix: "member" | "invite";
  organizations?: Organization[];
  teams: TeamOption[];
}) {
  const { t } = useLocale();
  const [club, setClub] = useState(prefix === "member" && organizations ? "none" : "");
  const [team, setTeam] = useState("");
  const choices = organizations ? teams.filter((item) => item.organization_id === club) : teams;
  const locked = !!organizations && (!club || club === "none");
  return (
    <>
      {organizations && (
        <>
          <label htmlFor={prefix + "-organization"}>{t("Club")}</label>
          <select
            id={prefix + "-organization"}
            name="organization"
            value={club}
            required
            onChange={(event) => {
              setClub(event.target.value);
              setTeam("");
            }}
          >
            <option value="" disabled>
              {t("Choose club")}
            </option>
            {organizations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            {prefix === "member" && <option value="none">{t("No club")}</option>}
          </select>
        </>
      )}
      {(!organizations || club !== "none") && (
        <>
          <label htmlFor={prefix + "-team"}>{t("Team")}</label>
          <select
            id={prefix + "-team"}
            name="team"
            value={team}
            required={!organizations}
            disabled={locked}
            onChange={(event) => setTeam(event.target.value)}
          >
            <option value="" disabled={!organizations}>
              {t(
                !organizations
                  ? "Choose team"
                  : !club
                    ? "Choose a club first"
                    : "Assign team later",
              )}
            </option>
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.rawName ?? item.name}
              </option>
            ))}
          </select>
          {(!organizations || !!team) && (
            <>
              <label htmlFor={prefix + "-role"}>{t("Team role")}</label>
              <select id={prefix + "-role"} key={club + ":" + team} name="role">
                <TeamRoleOptions />
              </select>
            </>
          )}
        </>
      )}
    </>
  );
}

export function assignmentFromForm(data: FormData) {
  const org = data.get("organization");
  const team = data.get("team");
  return {
    organization_id: org === "none" ? null : (org ?? undefined),
    team_id: team || null,
    role: team ? data.get("role") : undefined,
  };
}
