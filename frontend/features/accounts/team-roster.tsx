"use client";
import WorkspaceManager from "../studio/workspace-manager";
import { StaffAssignments } from "../studio/staff";
import { useEffect, useState, type FormEvent } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { Button, IconButton } from "../../components/ui";
import { apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { TeamRole } from "../../lib/types";

type Member = { membership_id: string; name: string; role: TeamRole };
type TeamCode = { token: string; expires_at: string };

export function JoinCode({ api }: { api: string }) {
  const { t, locale } = useLocale();
  const [code, setCode] = useState<TeamCode>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<TranslationKey>();
  const [error, setError] = useState(false);
  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const role = new FormData(event.currentTarget).get("role");
    setPending(true);
    setError(false);
    setMessage(undefined);
    try {
      const issued = await apiJson<TeamCode>(api + "/api/team/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (!issued.token || !issued.expires_at) throw new Error();
      setCode(issued);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <h2>
        <ActionIcon name="key" />
        {t("Join code")}
      </h2>
      <p>{t("Share this code privately. An existing account can use it once within 24 hours.")}</p>
      <form className="adminForm" onSubmit={generate}>
        <fieldset disabled={pending || !!code}>
          <label htmlFor="code-role">{t("Team role")}</label>
          <select id="code-role" name="role">
            <option value="player">{t("Member")}</option>
            <option value="coach">{t("Coach")}</option>
          </select>
          {!code && <Button variant="primary">{t("Create code")}</Button>}
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="notice error">
          {t("Could not save changes.")}
        </p>
      )}
      {code && (
        <section className="issuedLink" aria-label={t("Join code")}>
          <p>
            {t("Expires")}: {new Date(code.expires_at).toLocaleString(locale)}
          </p>
          <div className="linkCopyRow">
            <input
              aria-label={t("Join code")}
              readOnly
              value={code.token}
              onFocus={(event) => event.currentTarget.select()}
            />
            <IconButton
              label={t("Copy code")}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code.token);
                  setMessage("Code copied.");
                } catch {
                  setMessage("Select the code above and copy it manually.");
                }
              }}
            >
              <ActionIcon name="copy" />
            </IconButton>
          </div>
          {message && <p role="status">{t(message)}</p>}
          <Button variant="secondary" onClick={() => setCode(undefined)}>
            {t("Dismiss")}
          </Button>
        </section>
      )}
    </>
  );
}

export default function TeamRoster({
  api,
  teamName,
  revision,
  readOnly = false,
}: {
  api: string;
  teamName: string;
  revision: number;
  readOnly?: boolean;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm();
  const [members, setMembers] = useState<Member[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<TranslationKey>();
  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError(undefined);
    apiJson<Member[]>(api + "/api/team/members", { signal: controller.signal })
      .then((items) => {
        if (!controller.signal.aborted) setMembers(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load administration.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [api, refresh, revision]);
  async function edit(member: Member, role?: string) {
    const message = role
      ? locale === "de"
        ? `${member.name} bei ${teamName} auf ${t(role === "coach" ? "Coach" : "Member")} ändern?`
        : `Change ${member.name} to ${t(role === "coach" ? "Coach" : "Member")} on ${teamName}?`
      : locale === "de"
        ? `${member.name} aus ${teamName} entfernen? Das Konto und andere Mitgliedschaften bleiben bestehen.`
        : `Remove ${member.name} from ${teamName}? Their account and other memberships will not change.`;
    if (!(await confirm(role ? "Change role" : "Remove from team", message, !role))) return;
    setPending(true);
    setError(undefined);
    try {
      await apiJson(
        api + "/api/team/members/" + member.membership_id,
        role
          ? {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ role }),
            }
          : { method: "DELETE" },
      );
      setRefresh((value) => value + 1);
    } catch {
      setPending(false);
      setError("Could not save changes.");
    }
  }
  return (
    <section className="teamRoster adminSurface" aria-labelledby="team-roster" aria-busy={pending}>
      <header className="adminSectionBar">
        <h2 id="team-roster">
          <ActionIcon name="team" />
          {t("Team roster")} <span className="adminTotal">{members.length}</span>
        </h2>
        <IconButton
          label={t("Refresh")}
          disabled={pending}
          onClick={() => setRefresh((value) => value + 1)}
        >
          <ActionIcon name="refresh" />
        </IconButton>
      </header>
      {error && (
        <p role="alert" className="notice error">
          {t(error)}
        </p>
      )}
      {!readOnly && !pending && !error && <StaffAssignments api={api} members={members} />}
      {!readOnly && <WorkspaceManager api={api} />}
      {members.map((member) => (
        <div className="adminMembershipRow" key={member.membership_id}>
          <strong>{member.name}</strong>
          {readOnly || member.role === "manager" ? (
            <span className="adminStatus" data-state="active">
              {t(
                member.role === "manager"
                  ? "Manager"
                  : member.role === "coach"
                    ? "Coach"
                    : "Member",
              )}
            </span>
          ) : (
            <>
              <select
                aria-label={t("Team role") + ": " + member.name}
                value={member.role}
                disabled={pending}
                onChange={(event) => void edit(member, event.target.value)}
              >
                <option value="player">{t("Member")}</option>
                <option value="coach">{t("Coach")}</option>
              </select>
              <IconButton
                label={t("Remove from team") + ": " + member.name}
                disabled={pending}
                className="adminDanger"
                onClick={() => void edit(member)}
              >
                <ActionIcon name="trash" />
              </IconButton>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
