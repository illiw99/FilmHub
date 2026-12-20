"use client";

import { useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import ThemeToggle from "../../components/theme-toggle";
import { Actions, Button, Feedback } from "../../components/ui";
import { useLocale } from "../../lib/locale";
import type { Identity } from "../../lib/types";
import ProfileEditor from "./profile-editor";
import ChangePassword from "./change-password";
import { AvatarEditor } from "./profile-avatar";

type Section = "Profile" | "Preferences" | "Security";

type Props = {
  identity: Identity;
  api: string;
  busy: boolean;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
  onProfileChange: (updated: Identity) => void;
  photoBusy: boolean;
  onPhotoBusyChange: (busy: boolean) => void;
  onPhotoChange: (version: string | null) => void;
  onClose: () => void;
  onManage?: () => void;
  onSignOut: () => void;
  error: string;
};

export default function ProfilePage({
  identity,
  api,
  busy,
  saving,
  onSavingChange,
  onProfileChange,
  photoBusy,
  onPhotoBusyChange,
  onPhotoChange,
  onClose,
  onManage,
  onSignOut,
  error,
}: Props) {
  const { t, locale, setLocale } = useLocale();
  const [section, setSection] = useState<Section>("Profile");
  const [edit, setEdit] = useState<"idle" | "editing" | "saved">("idle");
  const tabs = useRef<HTMLDivElement>(null);
  const sections: Section[] = ["Profile", "Preferences"];
  if (identity.mode === "accounts") sections.push("Security");

  return (
    <section className="profilePage" aria-labelledby="profile-title">
      <div className="profileHeading">
        <h1 id="profile-title">{t("My profile")}</h1>
        <Button type="button" className="labelledTool" variant="secondary" onClick={onClose}>
          <ActionIcon name="back" />
          {t("Back to film")}
        </Button>
      </div>
      <div className="profileSurface">
        <div ref={tabs} className="profileTabs" role="tablist" aria-label={t("Account sections")}>
          {sections.map((name, index) => (
            <button
              type="button"
              role="tab"
              id={`account-tab-${name}`}
              key={name}
              aria-selected={section === name}
              aria-controls={`account-panel-${name}`}
              tabIndex={section === name ? 0 : -1}
              onClick={() => setSection(name)}
              onKeyDown={(event) => {
                let next;
                switch (event.key) {
                  case "ArrowRight":
                    next = (index + 1) % sections.length;
                    break;
                  case "ArrowLeft":
                    next = (index + sections.length - 1) % sections.length;
                    break;
                  case "Home":
                    next = 0;
                    break;
                  case "End":
                    next = sections.length - 1;
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                setSection(sections[next]);
                tabs.current?.querySelectorAll("button")[next].focus();
              }}
            >
              {t(name)}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="account-panel-Profile"
          aria-labelledby="account-tab-Profile"
          hidden={section !== "Profile"}
        >
          <AvatarEditor
            api={api}
            identity={identity}
            onChange={onPhotoChange}
            busy={photoBusy}
            onBusyChange={onPhotoBusyChange}
          />
          {edit === "editing" && (
            <ProfileEditor
              api={api}
              identity={identity}
              saving={saving}
              onSavingChange={onSavingChange}
              onSaved={(updated) => {
                onProfileChange(updated);
                setEdit("saved");
              }}
              onCancel={() => setEdit("idle")}
            />
          )}
          <dl className="profileFacts">
            {edit !== "editing" && (
              <>
                <div>
                  <dt>{t("Your name")}</dt>
                  <dd>{identity.username}</dd>
                </div>
                {identity.email && (
                  <div>
                    <dt>{t("Email")}</dt>
                    <dd>{identity.email}</dd>
                  </div>
                )}
              </>
            )}
            <div>
              <dt>{t("Team")}</dt>
              <dd>{identity.team_name || t("No team assigned")}</dd>
            </div>
            {identity.team_id && (
              <div>
                <dt>{t("Team role")}</dt>
                <dd>{t(identity.role === "coach" ? "Coach" : "Player")}</dd>
              </div>
            )}
          </dl>
          {edit === "saved" && <Feedback kind="status">{t("Profile saved.")}</Feedback>}
          {edit !== "editing" && identity.mode === "accounts" && (
            <Actions className="profileActions">
              <Button
                variant="secondary"
                type="button"
                className="labelledTool"
                disabled={busy || photoBusy}
                onClick={() => setEdit("editing")}
              >
                <ActionIcon name="rename" /> {t("Edit profile")}
              </Button>
              {onManage && (
                <Button
                  variant="secondary"
                  type="button"
                  className="labelledTool"
                  disabled={busy || photoBusy}
                  onClick={onManage}
                >
                  <ActionIcon name="team" />
                  {t(identity.is_maintainer ? "Admin console" : "Team members")}
                </Button>
              )}
            </Actions>
          )}
        </div>
        <div
          role="tabpanel"
          id="account-panel-Preferences"
          aria-labelledby="account-tab-Preferences"
          hidden={section !== "Preferences"}
        >
          <div className="profileLanguage" role="group" aria-label={t("Language")}>
            <strong>{t("Language")}</strong>
            <div className="playToggle">
              {(["en", "de"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  aria-pressed={locale === code}
                  onClick={() => setLocale(code)}
                >
                  {code === "en" ? "English" : "Deutsch"}
                </button>
              ))}
            </div>
          </div>
          <ThemeToggle />
        </div>
        {identity.mode === "accounts" && (
          <div
            role="tabpanel"
            id="account-panel-Security"
            aria-labelledby="account-tab-Security"
            hidden={section !== "Security"}
          >
            <ChangePassword api={api} />
          </div>
        )}
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {identity.mode === "accounts" && (
        <Button
          type="button"
          variant="secondary"
          className="labelledTool profileLogout"
          disabled={busy || photoBusy || saving}
          onClick={onSignOut}
        >
          <ActionIcon name="signOut" />
          {t("Log out")}
        </Button>
      )}
    </section>
  );
}
