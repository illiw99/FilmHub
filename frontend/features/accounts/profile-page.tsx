"use client";

import { useLayoutEffect, useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { DefaultTeam, roleNames, type TeamProps } from "./team-switcher";
import PalettePicker from "./palette-picker";
import { isIphoneTab, prefersInlineControls, saveInlineControls } from "../film/iphone-fullscreen";
import { Button, Feedback } from "../../components/ui";
import { useLocale } from "../../lib/locale";
import type { Identity } from "../../lib/types";
import { SessionSort, type useSessionSort } from "../library/session-sort";
import ProfileEditor from "./profile-editor";
import ChangePassword from "./change-password";
import { AvatarEditor } from "./profile-avatar";

type Section = "Profile" | "Preferences" | "Security";

type Props = {
  sortPreference: ReturnType<typeof useSessionSort>["preference"];
  identity: Identity;
  api: string;
  busy: boolean;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
  teamActions: Omit<TeamProps, "api" | "identity">;
  onTeams: () => void;
  onProfileChange: (updated: Identity) => void;
  photoBusy: boolean;
  onPhotoBusyChange: (busy: boolean) => void;
  onPhotoChange: (version: string | null) => void;
  onClose: () => void;
  onManage?: () => void;
  onSignOut: () => void;
  error: string;
};

function IphoneFullscreenPreference() {
  const { t } = useLocale();
  const [inline, setInline] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    if (isIphoneTab()) setInline(prefersInlineControls());
  }, []);
  if (inline === null) return null;
  return (
    <label className="profilePreference">
      {t("Portrait fullscreen on this iPhone")}
      <select
        value={inline ? "inline" : "native"}
        onChange={(event) => {
          const useInline = event.target.value === "inline";
          setInline(useInline);
          saveInlineControls(useInline);
        }}
      >
        <option value="inline">{t("Film Hub · in browser")}</option>
        <option value="native">{t("iPhone · no address bar")}</option>
      </select>
    </label>
  );
}

export default function ProfilePage({
  identity,
  sortPreference,
  api,
  busy,
  saving,
  onSavingChange,
  teamActions,
  onTeams,
  onProfileChange,
  photoBusy,
  onPhotoBusyChange,
  onPhotoChange,
  onClose,
  onManage,
  onSignOut,
  error,
}: Props) {
  const { t } = useLocale();
  const account = identity.mode === "accounts";
  function currentSection(): Section {
    const tab = new URLSearchParams(location.search).get("tab");
    return tab === "preferences"
      ? "Preferences"
      : tab === "security" && account
        ? "Security"
        : "Profile";
  }
  const [section, setSection] = useState(currentSection);
  useLayoutEffect(() => {
    const sync = () => {
      if (location.pathname === "/profile") setSection(currentSection());
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [account]);
  function chooseSection(next: Section) {
    if (section === next) return;
    const url = next === "Profile" ? "/profile" : "/profile?tab=" + next.toLowerCase();
    history.pushState(
      {
        filmhubProfile: history.state?.filmhubProfile,
        filmhubManagement: history.state?.filmhubManagement,
        filmhubProfileTabs: (history.state?.filmhubProfileTabs ?? 0) + 1,
      },
      "",
      url,
    );
    setSection(next);
  }
  const [edit, setEdit] = useState<"idle" | "editing" | "saved">("idle");
  const tabs = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const focusEdit = useRef(false);
  useLayoutEffect(() => {
    // Focus once, in the same commit that makes the form visible. A delayed
    // callback could otherwise steal focus from someone already typing.
    if (!focusEdit.current || section !== "Profile") return;
    focusEdit.current = false;
    if (edit === "editing") document.getElementById("profile-first-name")?.focus();
    else if (document.activeElement === document.body)
      editButton.current?.focus({ preventScroll: true });
  }, [edit, section]);
  const clubs = identity.organizations ?? [];
  const activeRole = identity.team_id ? identity.role : null;
  const icons = { Profile: "person", Preferences: "tune", Security: "shield" } as const;
  const facts = [
    {
      label: t("Team"),
      icon: "team",
      value: activeRole ? identity.team_name : t("No team assigned"),
    },
    ...(activeRole
      ? [
          {
            label: t(activeRole === "manager" ? "Club role" : "Team role"),
            icon: "person",
            value: t(roleNames[activeRole]),
          } as const,
        ]
      : [
          {
            label: t(clubs.length > 1 ? "Clubs" : "Club"),
            icon: "huddle",
            value: clubs.map((club) => club.name).join(" · ") || t("No club"),
          } as const,
        ]),
    ...(account
      ? ([
          {
            label: t("Jersey number"),
            icon: "jersey",
            value: identity.jersey_number && "#" + identity.jersey_number,
          },
          { label: t("Position"), icon: "field", value: identity.position },
        ] as const)
      : []),
  ] as const;
  function finishEdit(state: "idle" | "saved") {
    focusEdit.current = section === "Profile";
    setEdit(state);
  }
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
      <div className="profileHero">
        <AvatarEditor
          api={api}
          identity={identity}
          onChange={onPhotoChange}
          busy={photoBusy}
          onBusyChange={onPhotoBusyChange}
        />
        {account && (
          <div className="profileActions">
            <button
              ref={editButton}
              aria-label={t("Edit profile")}
              title={t("Edit profile")}
              type="button"
              className="primary"
              disabled={
                busy || photoBusy || saving || (edit === "editing" && section === "Profile")
              }
              onClick={() => {
                focusEdit.current = true;
                chooseSection("Profile");
                setEdit("editing");
              }}
            >
              <ActionIcon name="rename" />
              <span className="fullAction">{t("Edit profile")}</span>
              <span className="shortAction">{t("Edit")}</span>
            </button>
            {identity.memberships && (
              <a
                href="/teams"
                className="profileTeamLink"
                aria-label={t("My teams")}
                aria-disabled={busy || photoBusy || saving}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                  event.preventDefault();
                  if (!busy && !photoBusy && !saving) onTeams();
                }}
              >
                <ActionIcon name="team" />
                <span className="fullAction">{t("My teams")}</span>
                <span className="shortAction">{t("Teams")}</span>
              </a>
            )}
            {!identity.is_maintainer && onManage && (
              <Button
                variant="secondary"
                type="button"
                disabled={busy || photoBusy || saving || edit === "editing"}
                aria-label={t("Team members")}
                title={t("Team members")}
                onClick={onManage}
              >
                <ActionIcon name="team" />
                <span className="fullAction">{t("Team members")}</span>
                <span className="shortAction">{t("Team")}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="profileLogout"
              aria-label={t("Log out")}
              title={t("Log out")}
              disabled={busy || photoBusy || saving}
              onClick={onSignOut}
            >
              <ActionIcon name="signOut" />
              <span>{t("Log out")}</span>
            </Button>
          </div>
        )}
      </div>
      {error && <Feedback kind="error">{error}</Feedback>}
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
              onClick={() => chooseSection(name)}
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
                chooseSection(sections[next]);
                tabs.current?.querySelectorAll("button")[next].focus();
              }}
            >
              <ActionIcon name={icons[name]} />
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
          {edit === "editing" && (
            <ProfileEditor
              api={api}
              identity={identity}
              saving={saving}
              onSavingChange={onSavingChange}
              onSaved={(updated) => {
                onProfileChange(updated);
                finishEdit("saved");
              }}
              onCancel={() => finishEdit("idle")}
            />
          )}
          {edit !== "editing" && (
            <dl className="profileFacts">
              {facts.map(({ icon, label, value }) => (
                <div key={icon}>
                  <dt>
                    <ActionIcon name={icon} />
                    {label}
                  </dt>
                  <dd>{value || <span>{t("Not set")}</span>}</dd>
                </div>
              ))}
            </dl>
          )}
          {edit === "saved" && <Feedback kind="status">{t("Profile saved.")}</Feedback>}
        </div>
        <div
          role="tabpanel"
          id="account-panel-Preferences"
          aria-labelledby="account-tab-Preferences"
          hidden={section !== "Preferences"}
        >
          {account && (
            <DefaultTeam
              api={api}
              identity={identity}
              disabled={teamActions.disabled}
              onUpdate={teamActions.onUpdate}
              onPendingChange={teamActions.onPendingChange}
            />
          )}
          <div className="profilePreference">
            <label htmlFor="default-session-sort">{t("Default session order")}</label>
            <SessionSort
              preference
              value={sortPreference.defaultSort}
              onChange={sortPreference.saveDefault}
            />
            {sortPreference.saveFailed ? (
              <Feedback kind="error">
                {t("Could not save your default order in this browser.")}
              </Feedback>
            ) : (
              <small>{t("Saved for your profile in this browser.")}</small>
            )}
          </div>
          <IphoneFullscreenPreference />
          <PalettePicker />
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
    </section>
  );
}
