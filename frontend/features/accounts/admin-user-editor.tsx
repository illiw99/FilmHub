"use client";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { Button, IconButton } from "../../components/ui";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { PersonalFields, usePersonalDetails } from "./personal-details";
import type { PersonalDetails } from "../../lib/types";
import { initials, photoTypes, invalidImage } from "./profile-avatar";
import "./admin-user-editor.css";

export type MemberProfile = PersonalDetails & {
  id: string;
  name: string;
  email: string;
  avatar_version?: string | null;
};

function errorLabel(error: unknown, photo = false): TranslationKey {
  if (error instanceof ApiResponseError) {
    if (error.status === 429) return "Too many attempts. Try again later.";
    if (error.status === 404 || error.message === "This account changed. Refresh and try again.")
      return "This account changed. Refresh and try again.";
    if (photo) {
      if (error.status === 422) return "Choose a valid still image up to 16 megapixels.";
      if ([413, 415].includes(error.status)) return invalidImage;
    }
    switch (error.message) {
      case "Enter a valid email address.":
      case "This email is already in use.":
      case "Current password is incorrect.":
        return error.message;
      case "Invalid member details.":
        return "Invalid profile details.";
    }
  }
  return "Could not save changes.";
}

type Props = {
  api: string;
  actorId: string;
  user: MemberProfile;
  opener: HTMLButtonElement;
  onClose: () => void;
  onSaved: (changes: Partial<MemberProfile>, photo: boolean) => Promise<void>;
};

export default function AdminUserEditor({ api, actorId, user, opener, onClose, onSaved }: Props) {
  const { t, locale } = useLocale();
  const confirm = useConfirm(user.id);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const draft = usePersonalDetails(user.name, user);
  const [email, setEmail] = useState(user.email);
  const [changePassword, setChangePassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const [photoMessage, setPhotoMessage] = useState<TranslationKey>();
  const [version, setVersion] = useState(user.avatar_version);
  const emailChanged = email.trim().toLowerCase() !== user.email.toLowerCase();
  const sensitive = emailChanged || changePassword;
  const legacy = !user.email.includes("@");
  const resource = api + "/admin/users/" + encodeURIComponent(user.id);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node
      .querySelector<HTMLInputElement>("#admin-member-first-name")
      ?.focus({ preventScroll: true });
    return () => {
      node.close();
      // The refresh can disable or filter away the original row until React commits.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const target =
          opener.isConnected && !opener.disabled
            ? opener
            : document.getElementById("admin-account-search");
        target?.focus({ preventScroll: true });
      });
    };
  }, [opener]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (!draft.changed && !sensitive)) return;
    if (draft.error) return setError(draft.error);
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = values.get("newPassword");
    if (changePassword && password !== values.get("repeat"))
      return setError("The passwords do not match.");
    const body = JSON.stringify({
      expected_actor_id: actorId,
      expected_name: user.name,
      expected_email: user.email,
      expected_profile: draft.changed
        ? {
            first_name: user.first_name ?? null,
            last_name: user.last_name ?? null,
            jersey_number: user.jersey_number ?? null,
            position: user.position ?? null,
          }
        : undefined,
      ...draft.changes,
      email: emailChanged ? email.trim() : undefined,
      new_password: changePassword ? password : undefined,
      current_password: sensitive ? values.get("current") : undefined,
    });
    form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => {
      input.value = "";
    });
    setError(undefined);
    setPending(true);
    try {
      const updated = await apiJson<MemberProfile>(resource + "/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (updated.id !== user.id || typeof updated.name !== "string" || !updated.email)
        throw new Error();
      await onSaved(
        {
          name: updated.name,
          email: updated.email,
          first_name: updated.first_name,
          last_name: updated.last_name,
          jersey_number: updated.jersey_number,
          position: updated.position,
        },
        false,
      );
    } catch (reason) {
      setError(errorLabel(reason));
    } finally {
      setPending(false);
    }
  }

  async function photo(file: File | null) {
    if (pending) return;
    setError(undefined);
    setPhotoMessage(undefined);
    if (file && (!photoTypes.includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)) {
      setError(invalidImage);
      return;
    }
    const action = file ? (version ? "Change photo" : "Upload photo") : "Remove photo";
    const prompt =
      locale === "de"
        ? file
          ? `„${file.name}“ als Profilbild für ${user.email} speichern?`
          : `Profilbild von ${user.email} entfernen?`
        : file
          ? `Save “${file.name}” as the profile photo for ${user.email}?`
          : `Remove the profile photo for ${user.email}?`;
    if (!(await confirm(action, prompt, !file))) return;
    setPending(true);
    const params = new URLSearchParams({ expected_actor_id: actorId, version: version ?? "none" });
    try {
      const result = await apiJson<{ avatar_version?: string }>(
        resource + "/avatar?" + params,
        file
          ? { method: "PUT", headers: { "Content-Type": file.type }, body: file }
          : { method: "DELETE" },
      );
      if (file && !result.avatar_version) throw new Error();
      const next = file ? result.avatar_version : null;
      setVersion(next);
      setPhotoMessage(file ? "Photo updated." : "Photo removed.");
      await onSaved({ avatar_version: next }, true);
    } catch (reason) {
      setError(errorLabel(reason, true));
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      id="admin-user-editor"
      ref={dialog}
      aria-labelledby="admin-editor-title"
      aria-describedby="admin-editor-login"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <header>
        <span className="adminInitials" aria-hidden="true">
          {initials(draft.fullName)}
        </span>
        <div>
          <h2 id="admin-editor-title">{t("Edit user")}</h2>
          <small id="admin-editor-login" title={user.email}>
            {user.email}
          </small>
        </div>
        <IconButton label={t("Close")} disabled={pending} onClick={onClose}>
          <ActionIcon name="close" />
        </IconButton>
      </header>
      <form onSubmit={submit} autoComplete="off">
        <div className="memberEditScroll">
          <fieldset disabled={pending} className="memberEditFields">
            <PersonalFields prefix="admin-member" draft={draft} disabled={pending} />
            <label>
              {t(legacy ? "Username or email" : "Login email")}
              <input
                id="admin-member-email"
                maxLength={254}
                required
                type={legacy ? "text" : "email"}
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {legacy && (
                <small>
                  {t("You can replace your username with an email address for sign-in.")}
                </small>
              )}
            </label>
            <Button
              type="button"
              className="memberPasswordToggle"
              variant="secondary"
              aria-expanded={changePassword}
              onClick={() => {
                setChangePassword(!changePassword);
                setError(undefined);
              }}
            >
              <ActionIcon name="key" />
              {t("Change password")}
              <ActionIcon name="chevron" />
            </Button>
            {changePassword && (
              <div className="memberPasswords">
                <label>
                  {t("New password")}
                  <input
                    type="password"
                    autoComplete="new-password"
                    name="newPassword"
                    id="admin-member-new-password"
                    required
                    minLength={12}
                    maxLength={1024}
                  />
                </label>
                <label>
                  {t("Confirm password")}
                  <input
                    type="password"
                    autoComplete="new-password"
                    name="repeat"
                    id="admin-member-repeat"
                    required
                    minLength={12}
                    maxLength={1024}
                  />
                </label>
                <small>{t("Use a unique password with at least 12 characters.")}</small>
              </div>
            )}
            {sensitive && (
              <label className="memberConfirm">
                {t("Your maintainer password")}
                <input
                  type="password"
                  autoComplete="current-password"
                  name="current"
                  id="admin-member-current"
                  required
                  maxLength={1024}
                />
                <small>
                  {t(
                    user.id === actorId
                      ? "Other sessions and reset links will be revoked."
                      : "This member will be signed out on all devices. Reset links will expire.",
                  )}
                </small>
              </label>
            )}
            <div className="memberEditPhoto">
              <input
                type="file"
                ref={picker}
                hidden
                accept={photoTypes.join(",")}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void photo(file);
                }}
              />
              <Button type="button" variant="secondary" onClick={() => picker.current?.click()}>
                <ActionIcon name="upload" />
                {t(version ? "Change photo" : "Upload photo")}
              </Button>
              {version && (
                <Button
                  type="button"
                  variant="secondary"
                  className="adminDanger"
                  onClick={() => void photo(null)}
                >
                  <ActionIcon name="trash" />
                  {t("Remove photo")}
                </Button>
              )}
              <small role="status">
                {t(photoMessage ?? "Photos save separately. JPEG, PNG or WebP · up to 5 MB")}
              </small>
            </div>
          </fieldset>
        </div>
        <footer>
          {error && <p role="alert">{t(error)}</p>}
          <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            aria-busy={pending}
            disabled={pending || (!draft.changed && !sensitive)}
          >
            {t(pending ? "Saving…" : "Save changes")}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}
