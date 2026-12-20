"use client";

import { useState, type FormEvent } from "react";
import { Actions, Button, Feedback, Field, FormGrid } from "../../components/ui";
import { ApiResponseError, apiJson } from "../../lib/api-client";
import { validIdentity } from "../../lib/library-response";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity } from "../../lib/types";

type Props = {
  identity: Identity;
  api: string;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
  onSaved: (updated: Identity) => void;
  onCancel: () => void;
};

function profileError(reason: unknown): TranslationKey {
  if (reason instanceof ApiResponseError) {
    if (reason.status === 429) return "Too many attempts. Try again later.";
    switch (reason.message) {
      case "Current password is incorrect.":
      case "This email is already in use.":
      case "Enter a valid email address.":
      case "This account changed. Refresh and try again.":
      case "Invalid profile details.":
        return reason.message;
    }
  }
  return "Could not update your profile. Please try again.";
}

export default function ProfileEditor({
  identity,
  api,
  saving,
  onSavingChange,
  onSaved,
  onCancel,
}: Props) {
  const { t } = useLocale();
  const [name, setName] = useState(identity.username);
  const [email, setEmail] = useState(identity.email || "");
  const [error, setError] = useState<TranslationKey>();
  const changedName = name.trim() !== identity.username;
  const changedEmail = email.trim().toLowerCase() !== (identity.email || "").toLowerCase();
  const legacy = identity.email && !identity.email.includes("@");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || (!changedName && !changedEmail)) return;
    if (!name.trim()) return setError("Please enter a name.");
    if (changedEmail && !email.trim()) return setError("Enter a valid email address.");
    const password = event.currentTarget.querySelector<HTMLInputElement>("#profile-password");
    const payload = {
      expected_user_id: identity.user_id ?? undefined,
      name: changedName ? name.trim() : undefined,
      email: changedEmail ? email.trim() : undefined,
      current_password: changedEmail ? password?.value : undefined,
    };
    if (password) password.value = "";
    setError(undefined);
    onSavingChange(true);
    try {
      const updated = await apiJson<Identity>(api + "/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (
        !validIdentity(updated) ||
        updated.mode !== "accounts" ||
        updated.user_id !== identity.user_id ||
        !updated.email
      ) {
        throw new Error();
      }
      onSaved(updated);
    } catch (reason) {
      setError(profileError(reason));
    } finally {
      onSavingChange(false);
    }
  }

  return (
    <form className="profileEditor" aria-label={t("Edit profile")} onSubmit={submit}>
      <FormGrid>
        <Field label={t("Your name")} htmlFor="profile-name">
          <input
            id="profile-name"
            autoComplete="name"
            required
            maxLength={120}
            value={name}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label={t(legacy ? "Username or email" : "Email")} htmlFor="profile-email">
          <input
            id="profile-email"
            autoComplete="username"
            inputMode="email"
            type={legacy ? "text" : "email"}
            maxLength={254}
            required={!!identity.email}
            aria-describedby="profile-email-help"
            value={email}
            disabled={saving}
            onChange={(event) => setEmail(event.target.value)}
          />
          <small id="profile-email-help">
            {t(
              legacy
                ? "You can replace your username with an email address for sign-in."
                : "Use this email address to sign in.",
            )}
          </small>
        </Field>
      </FormGrid>
      {changedEmail && (
        <Field label={t("Current password")} htmlFor="profile-password">
          <input
            id="profile-password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={1024}
            disabled={saving}
            aria-describedby="profile-sign-out"
          />
          <small id="profile-sign-out">
            {t("Changing your email signs you out on other devices.")}
          </small>
        </Field>
      )}
      {saving && (
        <span className="srOnly" role="status">
          {t("Saving…")}
        </span>
      )}
      {error && <Feedback kind="error">{t(error)}</Feedback>}
      <Actions>
        <Button
          type="submit"
          variant="primary"
          disabled={saving || (!changedName && !changedEmail)}
          aria-busy={saving}
        >
          {t("Save changes")}
        </Button>
        <Button type="button" variant="secondary" disabled={saving} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </Actions>
    </form>
  );
}
