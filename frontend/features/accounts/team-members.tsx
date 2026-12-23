"use client";
import TeamRoster, { JoinCode } from "./team-roster";
import IdentitySettings, { SettingsDrafts } from "./club-settings";
import { useConfirm } from "../../components/confirmation";
import type { Organization, TeamRole, TeamMembership } from "../../lib/types";
import ActionIcon from "../../components/action-icon";
import SegmentedChoice from "../../components/segmented-choice";
import { Button, IconButton } from "../../components/ui";

import { useContext, useState, type FormEvent } from "react";
import { apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";

type InvitationResult = { link: string; expires_at: string; delivered: boolean };

export default function TeamMembers({
  api,
  teamId,
  membership,
  club,
  onChanged,
  role,
  teamName,
  onClose,
}: {
  api: string;
  teamId: string;
  membership?: TeamMembership;
  club?: Organization;
  onChanged: () => Promise<void>;
  role: TeamRole;
  teamName: string;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const manager = role === "manager";
  const drafts = useContext(SettingsDrafts);
  const [editing, setEditing] = useState(
    () => drafts?.saved.get("roster:" + membership?.organization_id)?.id === teamId,
  );
  const [updating, setUpdating] = useState(false);
  const confirm = useConfirm(teamId);
  const organizationId = manager ? membership?.organization_id : undefined;
  const showSettings = editing && !!organizationId;
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<"invite" | "create" | "code">("code");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState<TranslationKey | "">("");
  const [link, setLink] = useState<InvitationResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    setMessage("");
    setLink(null);
    try {
      const result = await apiJson<Partial<InvitationResult>>(
        `${api}/api/team/${mode === "invite" ? "invitations" : "members"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: data.get("email"),
            role: data.get("role"),
            team_id: teamId,
            ...(mode === "create" ? { password: data.get("password") } : {}),
          }),
        },
      );
      form.reset();
      if (mode === "invite" && result.link && result.expires_at) {
        setLink({
          link: result.link,
          expires_at: result.expires_at,
          delivered: !!result.delivered,
        });
        setMessage(
          result.delivered
            ? "Invitation email sent."
            : "Email was not sent. Share the link privately.",
        );
      } else {
        setMessage("Member created. They can sign in now.");
        setRevision((value) => value + 1);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="adminConsole teamConsole" aria-labelledby="team-members-title">
      <header className="adminHeading">
        <div>
          <h1 id="team-members-title">{showSettings ? teamName : t("Team members")}</h1>
          {!showSettings && <p>{teamName}</p>}
        </div>
        <div className="adminHeaderTools">
          {organizationId && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy || updating}
              onClick={async () => {
                if (
                  showSettings &&
                  document.querySelector(".teamConsole [data-color-dirty=true]") &&
                  !(await confirm("Discard", t("Discard unsaved team changes?")))
                )
                  return;
                setEditing(!showSettings);
              }}
            >
              <ActionIcon name={showSettings ? "back" : "tune"} />
              {t(showSettings ? "Back to members" : "Team settings")}
            </Button>
          )}
          {!showSettings && (
            <Button
              type="button"
              variant="secondary"
              className="adminBack"
              aria-label={t("Back to Film Hub")}
              title={t("Back to Film Hub")}
              onClick={onClose}
            >
              <ActionIcon name="back" />
              <span>{t("Back to Film Hub")}</span>
            </Button>
          )}
        </div>
      </header>
      {showSettings && (
        <IdentitySettings
          roster
          key={teamId}
          club={club ?? { id: organizationId, name: membership?.organization_name || t("Club") }}
          base={api + "/api/organizations/" + organizationId}
          team={{ ...membership, id: teamId, name: teamName }}
          settingsUrl={api + "/api/team/settings"}
          onSaved={onChanged}
          onPendingChange={setUpdating}
          disabled={updating}
        />
      )}
      <div className={manager ? "teamManagement" : undefined} hidden={showSettings}>
        {manager && (
          <div className="adminPanel teamRegistration adminSurface">
            <SegmentedChoice
              className="teamMemberModes"
              label={t("Member registration")}
              showLabel={false}
              required
              disabled={busy}
              value={mode}
              options={[
                { value: "code", label: "Code" },
                { value: "invite", label: "Invite" },
                { value: "create", label: "Create" },
              ]}
              onChange={(next) => {
                setMode(next === "code" ? "code" : next === "create" ? "create" : "invite");
                setError("");
                setMessage("");
                setLink(null);
              }}
            />
            {mode === "code" ? (
              <JoinCode api={api} />
            ) : (
              <>
                {error && (
                  <p className="notice error" role="alert">
                    {error}
                  </p>
                )}
                {message && (
                  <p className="notice" role="status">
                    {t(message)}
                  </p>
                )}
                {link && (
                  <section className="issuedLink" aria-label={t("Private access link")}>
                    <h2>{t("Share this link privately")}</h2>
                    <p>
                      {locale === "de"
                        ? `Dieser Link funktioniert einmalig und läuft am ${new Date(link.expires_at).toLocaleString("de-DE")} ab.`
                        : `This link works once and expires ${new Date(link.expires_at).toLocaleString()}.`}{" "}
                      {t("It is only shown now.")}
                    </p>
                    <div className="linkCopyRow">
                      <input
                        aria-label={t("Single-use access link")}
                        value={link.link}
                        readOnly
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      <IconButton
                        label={t("Copy link")}
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(link.link);
                            setMessage("Link copied.");
                          } catch {
                            setMessage("Select the link above and copy it manually.");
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
                <h2>{t(mode === "invite" ? "Invite a teammate" : "Create member")}</h2>
                <p>
                  {t(
                    mode === "invite"
                      ? "Send an email invitation. Your teammate chooses their own password."
                      : "Create an account with an email and password for a team member.",
                  )}
                </p>
                <form className="adminForm" onSubmit={submit}>
                  <fieldset disabled={busy}>
                    <label htmlFor="team-member-email">{t("Email")}</label>
                    <input
                      id="team-member-email"
                      name="email"
                      type="email"
                      required
                      maxLength={254}
                      autoComplete="off"
                    />
                    {mode === "create" && (
                      <>
                        <label htmlFor="team-member-password">{t("Password")}</label>
                        <input
                          id="team-member-password"
                          name="password"
                          type="password"
                          required
                          minLength={12}
                          maxLength={1024}
                          autoComplete="new-password"
                        />
                        <small>{t("Use a unique password with at least 12 characters.")}</small>
                      </>
                    )}
                    <label htmlFor="team-member-role">{t("Team role")}</label>
                    <select id="team-member-role" name="role">
                      <option value="player">{t("Player")}</option>
                      <option value="coach">{t("Coach")}</option>
                    </select>
                    <Button variant="primary">
                      {t(mode === "invite" ? "Send invitation" : "Create member")}
                    </Button>
                  </fieldset>
                </form>
              </>
            )}
          </div>
        )}
        <TeamRoster api={api} teamName={teamName} revision={revision} readOnly={!manager} />
      </div>
    </section>
  );
}
