"use client";
import ActionIcon from "../../components/action-icon";
import { Button } from "../../components/ui";

import { useState, type FormEvent } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";

export default function ChangePassword({ api }: { api: string }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSaved(false);
    if (data.get("password") !== data.get("confirmation")) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError(undefined);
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
      setError(
        e instanceof ApiResponseError && e.status === 429
          ? "Too many attempts. Try again later."
          : e instanceof ApiResponseError && e.message === "Current password is incorrect."
            ? "Current password is incorrect."
            : "Could not change password.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="accessCard passwordSettings" aria-labelledby="change-password-heading">
      <h2 id="change-password-heading">
        <ActionIcon name="key" />
        {t("Change password")}
      </h2>
      <p>{t("Other sessions will be signed out.")}</p>
      <form
        onSubmit={submit}
        onChange={() => {
          setSaved(false);
          setError(undefined);
        }}
      >
        <label htmlFor="current-password">{t("Current password")}</label>
        <input
          id="current-password"
          name="current_password"
          disabled={busy}
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
        />
        <label htmlFor="new-password">{t("New password")}</label>
        <input
          id="new-password"
          name="password"
          disabled={busy}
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
          disabled={busy}
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={1024}
        />
        <small>{t("Use a unique password with at least 12 characters.")}</small>
        {error && (
          <p className="notice error" role="alert">
            {t(error)}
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
    </section>
  );
}
