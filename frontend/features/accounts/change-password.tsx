"use client";
import ActionIcon from "../../components/action-icon";
import { Button } from "../../components/ui";

import { useState, type FormEvent } from "react";
import { apiJson } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";

export default function ChangePassword({ api, onClose }: { api: string; onClose: () => void }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (data.get("password") !== data.get("confirmation")) {
      setError(t("The passwords do not match."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiJson(`${api}/auth/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_password: data.get("current_password"),
          password: data.get("password"),
        }),
      });
      form.reset();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not change password."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="accessCard" aria-labelledby="change-password-heading">
      <h1 id="change-password-heading">{t("Change password")}</h1>
      <p>{t("Other sessions will be signed out.")}</p>
      <form onSubmit={submit}>
        <label htmlFor="current-password">{t("Current password")}</label>
        <input
          id="current-password"
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
        />
        <label htmlFor="new-password">{t("New password")}</label>
        <input
          id="new-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={1024}
        />
        <label htmlFor="confirm-new-password">{t("Confirm password")}</label>
        <input
          id="confirm-new-password"
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={1024}
        />
        <small>{t("Use a unique password with at least 12 characters.")}</small>
        {error && (
          <p className="notice error" role="alert">
            {error === "Current password is incorrect."
              ? t("Current password is incorrect.")
              : error}
          </p>
        )}
        {saved && (
          <p className="notice" role="status">
            {t("Password changed.")}
          </p>
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {t(busy ? "Saving…" : "Change password")}
        </Button>
      </form>
      <Button
        type="button"
        variant="secondary"
        className="labelledTool"
        disabled={busy}
        onClick={onClose}
      >
        <ActionIcon name="back" />
        {t("Back to film")}
      </Button>
    </section>
  );
}
