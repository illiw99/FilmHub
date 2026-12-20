"use client";
import { Button, Field, IconButton } from "../../components/ui";
import { useState, type FormEvent } from "react";
import { apiJson } from "../../lib/api-client";
import ThemeToggle from "../../components/theme-toggle";
import LocaleSwitch from "../../components/locale-switch";
import ActionIcon from "../../components/action-icon";
import BrandMark from "../../components/brand-mark";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity } from "../../lib/types";
import "./account-access.css";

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
  const [showPassword, setShowPassword] = useState(false);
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
    setShowPassword(false);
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
  function toggleRecovery() {
    setShowPassword(false);
    setForgot(!forgot);
    setError("");
    setValidationError(false);
    setMessage("");
  }

  return (
    <main className="filmApp accessScreen playbookAccess">
      <div className="accessIllustration" aria-hidden="true">
        <div className="accessFilmstrip">
          <span>00:04</span>
          <span className="accessProgress" />
          <span>00:11</span>
        </div>
      </div>
      <div className="appTopbar">
        <div className="teamBrand">
          <BrandMark />
          <strong>Film Hub</strong>
        </div>
        <div className="accountActions">
          <LocaleSwitch compact />
          <ThemeToggle standalone icon={<ActionIcon name="moon" />} />
        </div>
      </div>
      <div className="accessPanel">
        <section className="accessCard" aria-labelledby="access-title">
          <h1 id="access-title">{t(title)}</h1>
          <p>
            {t(
              forgot
                ? "Enter your account email to request a reset link."
                : mode === "invite"
                  ? "Your invitation gives you access to your team’s private film room."
                  : mode === "reset"
                    ? "Use a unique password with at least 12 characters."
                    : "Sign in to your team’s film room.",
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
          <form key={mode} onSubmit={submit}>
            <fieldset disabled={busy || !api}>
              {(forgot || mode === "login") && (
                <Field label={t("Email")} htmlFor="account-email">
                  <input
                    id="account-email"
                    name="email"
                    type={forgot ? "email" : "text"}
                    autoComplete="username"
                    inputMode="email"
                    placeholder={t("name@example.com")}
                    maxLength={254}
                    required
                  />
                </Field>
              )}
              {!forgot && mode === "invite" && (
                <Field label={t("Your name")} htmlFor="account-name">
                  <input
                    id="account-name"
                    name="name"
                    autoComplete="name"
                    maxLength={120}
                    required
                  />
                </Field>
              )}
              {!forgot && (
                <div className="accessPasswordField">
                  <label htmlFor="account-password">
                    {t(mode === "login" ? "Password" : "New password")}
                  </label>
                  <div className="accessPassword">
                    <input
                      id="account-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      autoCapitalize="none"
                      spellCheck={false}
                      minLength={mode === "login" ? undefined : 12}
                      maxLength={1024}
                      required
                    />
                    <IconButton
                      className="accessPasswordToggle"
                      label={t(showPassword ? "Hide password" : "Show password")}
                      aria-controls="account-password"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      <ActionIcon name={showPassword ? "eyeOff" : "eye"} />
                    </IconButton>
                  </div>
                  {mode === "login" && (
                    <button type="button" className="accountTextButton" onClick={toggleRecovery}>
                      {t("Forgot password?")}
                    </button>
                  )}
                </div>
              )}
              {!forgot && mode !== "login" && (
                <Field label={t("Confirm password")} htmlFor="account-confirmation">
                  <input
                    id="account-confirmation"
                    name="confirmation"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={1024}
                    required
                  />
                </Field>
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
                <ActionIcon name="forward" />
              </Button>
            </fieldset>
          </form>
          {forgot && (
            <button
              className="accountTextButton"
              type="button"
              disabled={busy}
              onClick={toggleRecovery}
            >
              {t("Back to sign in")}
            </button>
          )}
          {mode !== "login" && !forgot && <a href="/">{t("Back to sign in")}</a>}
        </section>
      </div>
    </main>
  );
}
