"use client";
import { Button } from "../../_shared/ui/ui";
import { useState, type FormEvent } from "react";
import { apiJson } from "../../_shared/api-client";
import ThemeToggle from "../../_shared/ui/theme-toggle";
import LocaleSwitch from "../../_shared/ui/locale-switch";
import BrandMark from "../../_shared/ui/brand-mark";
import { useLocale, type TranslationKey } from "../../_shared/locale";
import type { Identity } from "../../_shared/types";

export default function AccountAccess({
  api,
  action,
  token,
  onSignedIn,
}: {
  api: string;
  action: "login" | "invite" | "reset";
  token: string;
  onSignedIn: (identity: Identity) => void;
}) {
  const { t } = useLocale();
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [validationError, setValidationError] = useState(false);
  const [message, setMessage] = useState<TranslationKey | "">("");
  const [completed, setCompleted] = useState(false);
  const mode = completed ? "login" : action;
  const title = forgot
    ? "Reset your password"
    : mode === "invite"
      ? "Join your team"
      : mode === "reset"
        ? "Choose a new password"
        : "Welcome back";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setValidationError(false);
    setMessage("");
    try {
      const password = String(data.get("password") || "");
      if (
        (mode === "invite" || mode === "reset") &&
        !forgot &&
        password !== data.get("confirmation")
      ) {
        setValidationError(true);
        return;
      }
      const path = forgot
        ? "forgot-password"
        : mode === "invite"
          ? "accept-invite"
          : mode === "reset"
            ? "reset-password"
            : "login";
      const body = forgot
        ? { email: data.get("email") }
        : mode === "invite"
          ? { token, name: data.get("name"), password }
          : mode === "reset"
            ? { token, password }
            : { email: data.get("email"), password };
      const result = await apiJson<Identity>(`${api}/auth/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (forgot)
        setMessage(
          "If this address has an account, password reset instructions will be sent when email delivery is configured. You can also contact your maintainer.",
        );
      else if (mode === "reset") {
        history.replaceState(history.state, "", location.pathname + location.search);
        setCompleted(true);
        setMessage("Password updated. Sign in with your new password.");
      } else {
        history.replaceState(history.state, "", location.pathname + location.search);
        onSignedIn(result);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="filmApp accessScreen">
      <div className="appTopbar">
        <div className="teamBrand">
          <BrandMark />
          <strong>Film Hub</strong>
        </div>
        <div className="accountActions">
          <LocaleSwitch />
          <ThemeToggle standalone />
        </div>
      </div>
      <section className="accessCard" aria-labelledby="access-title">
        <span className="roomEyebrow">{t("PRIVATE TEAM ACCESS")}</span>
        <h1 id="access-title">{t(title)}</h1>
        <p>
          {t(
            forgot
              ? "Enter your account email to request a reset link."
              : mode === "invite"
                ? "Your invitation gives you access to your team’s private film room."
                : mode === "reset"
                  ? "Use a unique password with at least 12 characters."
                  : "Sign in to review film with your team.",
          )}
        </p>
        {(error || validationError) && (
          <p className="notice error" role="alert">
            {validationError
              ? t("The passwords do not match.")
              : error === "Invalid email or password." ||
                  error === "This link is invalid or expired." ||
                  error === "Please try again."
                ? t(error)
                : error}
          </p>
        )}
        {message && (
          <p className="notice" role="status">
            {t(message)}
          </p>
        )}
        <form onSubmit={submit}>
          <fieldset disabled={busy || !api}>
            {(forgot || mode === "login") && (
              <>
                <label htmlFor="account-email">{t("Email")}</label>
                <input
                  id="account-email"
                  name="email"
                  type={forgot ? "email" : "text"}
                  autoComplete="username"
                  inputMode="email"
                  maxLength={254}
                  required
                />
              </>
            )}
            {!forgot && mode === "invite" && (
              <>
                <label htmlFor="account-name">{t("Your name")}</label>
                <input id="account-name" name="name" autoComplete="name" maxLength={120} required />
              </>
            )}
            {!forgot && (
              <>
                <label htmlFor="account-password">
                  {t(mode === "login" ? "Password" : "New password")}
                </label>
                <input
                  id="account-password"
                  name="password"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  minLength={mode === "login" ? undefined : 12}
                  maxLength={1024}
                  required
                />
                {mode !== "login" && (
                  <>
                    <label htmlFor="account-confirmation">{t("Confirm password")}</label>
                    <input
                      id="account-confirmation"
                      name="confirmation"
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={1024}
                      required
                    />
                  </>
                )}
              </>
            )}
            <Button variant="primary" type="submit">
              {t(
                busy
                  ? "Please wait…"
                  : forgot
                    ? "Send reset link"
                    : mode === "invite"
                      ? "Accept invitation"
                      : mode === "reset"
                        ? "Update password"
                        : "Sign in",
              )}
            </Button>
          </fieldset>
        </form>
        {(mode === "login" || forgot) && (
          <button
            className="accountTextButton"
            disabled={busy}
            onClick={() => {
              setForgot(!forgot);
              setError("");
              setValidationError(false);
              setMessage("");
            }}
          >
            {t(forgot ? "Back to sign in" : "Forgot your password?")}
          </button>
        )}
        {mode !== "login" && !forgot && <a href="/">{t("Back to sign in")}</a>}
      </section>
    </main>
  );
}
