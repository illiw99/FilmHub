"use client";
import { Button } from "../../_shared/ui/ui";

import { useState, type FormEvent } from "react";
import { apiJson } from "../../_shared/api-client";
import { useLocale, type TranslationKey } from "../../_shared/locale";

type InvitationResult = { link: string; expires_at: string; delivered: boolean };

export default function TeamMembers({
  api,
  teamId,
  teamName,
  onClose,
}: {
  api: string;
  teamId: string;
  teamName: string;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const [mode, setMode] = useState<"invite" | "create">("invite");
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
      } else setMessage("Member created. They can sign in now.");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="adminConsole" aria-labelledby="team-members-title">
      <header className="adminHeading">
        <div>
          <h1 id="team-members-title">{t("Team members")}</h1>
          <p>{teamName}</p>
        </div>
        <Button variant="secondary" onClick={onClose}>
          {t("Back to Film Hub")}
        </Button>
      </header>
      <div className="teamMemberModes" role="group" aria-label={t("Member registration")}>
        {(["invite", "create"] as const).map((item) => (
          <Button
            key={item}
            type="button"
            disabled={busy}
            variant="secondary"
            aria-pressed={mode === item}
            onClick={() => {
              setMode(item);
              setError("");
              setMessage("");
              setLink(null);
            }}
          >
            {t(item === "invite" ? "Invite a teammate" : "Create member")}
          </Button>
        ))}
      </div>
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
          <input
            aria-label={t("Single-use access link")}
            value={link.link}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button
            variant="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link.link);
                setMessage("Link copied.");
              } catch {
                setMessage("Select the link above and copy it manually.");
              }
            }}
          >
            {t("Copy link")}
          </Button>
          <Button variant="secondary" onClick={() => setLink(null)}>
            {t("Dismiss")}
          </Button>
        </section>
      )}
      <div className="adminPanel">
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
      </div>
    </section>
  );
}
