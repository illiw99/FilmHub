"use client";
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useState,
  type CSSProperties,
} from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { IconButton } from "../../components/ui";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { ClubTeam, Organization } from "../../lib/types";
import { BrandMark } from "./branding";
import { invalidImage, photoTypes } from "./profile-avatar";
import "./club-settings.css";

// Scoped to a single signed-in account and active team by FilmRoom. Never put
// unsaved names, colors or file data in session storage or browser history.
export type SettingsDraft = { id: string; title: string; color: string; memberEdits?: boolean };
export type SettingsStore = {
  saved: Map<string, SettingsDraft>;
  current?: { scope: string; workspace: "/clubs" | "/profile/team"; value: SettingsDraft };
};
export const SettingsDrafts = createContext<SettingsStore | null>(null);

const colors = [
  "#4149a4",
  "#2075ce",
  "#087b80",
  "#24804b",
  "#c36b12",
  "#c23843",
  "#9343a5",
  "#445060",
];

type SettingsProps = {
  club: Organization;
  /** Club URL. Team logo endpoints are nested here including for club managers. */
  base: string;
  roster?: boolean;
  onSaved: () => Promise<void>;
  disabled: boolean;
  onPendingChange?: (pending: boolean) => void;
} & (
  | { team?: never; teams: number; members: number; settingsUrl?: never }
  | {
      team: Omit<ClubTeam, "organization_id">;
      teams?: never;
      members?: number;
      settingsUrl?: string;
    }
);

export default function IdentitySettings({
  club,
  team,
  base,
  settingsUrl,
  roster,
  onSaved,
  teams,
  members,
  disabled,
  onPendingChange,
}: SettingsProps) {
  const { t } = useLocale();
  const record = team ?? club;
  const endpoint = team ? base + "/teams/" + team.id : base;
  const confirm = useConfirm(record.id);
  const id = useId();
  const drafts = useContext(SettingsDrafts);
  const scope = (roster ? "roster:" : team ? "team:" : "club:") + club.id;
  const previous = drafts?.saved.get(scope);
  const restored = previous?.id === record.id ? previous : undefined;
  const [title, setTitle] = useState(restored?.title ?? record.name);
  const [color, setColor] = useState(restored?.color ?? record.color ?? "");
  const [memberEdits, setMemberEdits] = useState(
    restored?.memberEdits ?? team?.members_can_edit_stats ?? false,
  );
  const permissionsChanged = !!team && memberEdits !== !!team.members_can_edit_stats;
  const previewColor = color || (team && club.color);
  const inheritLogo = !!team && !team.logo_version;
  const previewName = title.trim() || record.name;
  const [status, setStatus] = useState<TranslationKey>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const dirty = permissionsChanged || title !== record.name || color !== (record.color || "");
  // Keep the latest editable fields available to the history handler without
  // re-rendering the entire film room on each keystroke.
  useLayoutEffect(() => {
    if (!drafts) return;
    drafts.saved.delete(scope);
    if (!dirty) return;
    drafts.current = {
      scope,
      workspace: roster ? "/profile/team" : "/clubs",
      value: { id: record.id, title, color, memberEdits },
    };
    return () => {
      drafts.current = undefined;
    };
  }, [drafts, scope, dirty, roster, record.id, title, color, memberEdits]);
  const locked = disabled || pending;
  function update(name: string, accent: string) {
    setTitle(name);
    setColor(accent);
    setStatus(undefined);
    setError("");
  }
  async function save(kind: "logo" | "remove" | "settings", file?: File) {
    if (locked) return;
    setError("");
    setStatus(undefined);
    if (
      kind === "logo" &&
      (!file || !photoTypes.includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)
    ) {
      setError(t(invalidImage));
      return;
    }
    if (
      kind === "remove" &&
      !(await confirm("Remove logo", t(team ? "Remove the team logo?" : "Remove the club logo?")))
    )
      return;
    setPending(true);
    onPendingChange?.(true);
    try {
      if (kind === "settings") {
        const result = await apiJson<Organization>(settingsUrl ?? endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(!permissionsChanged || title.trim() !== record.name ? { name: title.trim() } : {}),
            ...(!permissionsChanged || color !== (record.color || "")
              ? { color: color || null }
              : {}),
            ...(permissionsChanged ? { members_can_edit_stats: memberEdits } : {}),
          }),
        });
        setTitle(result.name);
        setColor(result.color || "");
      } else
        await apiJson(endpoint + "/logo", {
          method: file ? "PUT" : "DELETE",
          headers: file ? { "Content-Type": file.type } : undefined,
          body: file,
        });
      await onSaved();
      setStatus(
        kind === "remove" ? "Logo removed" : kind === "logo" ? "Changed logo" : "Changes saved.",
      );
    } catch (e) {
      if (kind === "logo" && e instanceof ApiResponseError && e.status === 422)
        setError(t("Choose a valid still image up to 16 megapixels."));
      else setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setPending(false);
      onPendingChange?.(false);
    }
  }
  return (
    <section
      className={team ? "clubSettings teamIdentity" : "clubSettings"}
      aria-labelledby={id + "title"}
      style={{ "--preview-color": previewColor || "var(--theme-accent)" } as CSSProperties}
    >
      <div className="identityPreview">
        <strong className="previewLabel">
          <ActionIcon name="eye" />
          {t("Preview")}
        </strong>
        <BrandMark
          base={inheritLogo ? base : endpoint}
          name={previewName}
          brand={{
            logo_version: inheritLogo ? club.logo_version : record.logo_version,
            color: previewColor,
          }}
        />
        <strong className="previewTitle">{previewName}</strong>
        <span>
          {team ? club.name : t("Teams") + ": " + teams}
          {members !== undefined && (
            <>
              {" "}
              · {t("Members")}: {members}
            </>
          )}
        </span>
        <p>
          {t(
            team
              ? "Unless you choose your own, the team uses the club’s logo and color."
              : "Your teams inherit this look unless they have their own logo or color.",
          )}
        </p>
      </div>
      <form
        className="identityFields"
        data-color-dirty={dirty}
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim() && dirty) void save("settings");
        }}
      >
        <h2 id={id + "title"}>{t(team ? "Team settings" : "Club settings")}</h2>
        <fieldset disabled={locked}>
          <label>
            {t(team ? "Team name" : "Club name")}
            <input
              name="name"
              required
              maxLength={120}
              value={title}
              onChange={(event) => update(event.target.value, color)}
            />
          </label>
          <div className="identityLogo">
            <strong>
              {t(team ? "Team logo" : "Club logo")}
              {inheritLogo && club.logo_version && (
                <span className="inheritLabel">{t("Using club logo")}</span>
              )}
            </strong>
            <div className="clubInline">
              <input
                hidden
                type="file"
                id={id + "file"}
                accept={photoTypes.join(",")}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void save("logo", file);
                }}
              />
              <button
                type="button"
                className="secondary"
                onClick={() => document.getElementById(id + "file")?.click()}
              >
                <ActionIcon name="upload" />
                {t("Upload logo")}
              </button>
              {record.logo_version && (
                <IconButton
                  label={t("Remove logo")}
                  className="secondary adminDanger"
                  onClick={() => void save("remove")}
                >
                  <ActionIcon name="trash" />
                </IconButton>
              )}
            </div>
            <small>
              {t("Still PNG, JPEG or WebP up to 5 MB. Use PNG or WebP for transparency.")}{" "}
              {t("Logo changes are saved immediately.")}
            </small>
          </div>
          <div
            className="paletteChoices"
            role="group"
            aria-label={t(team ? "Team color" : "Club color")}
          >
            <strong>
              {t(team ? "Team color" : "Club color")}
              {team && !color && (
                <span className="inheritLabel">
                  {t(club.color ? "Club color" : "Default color")}
                </span>
              )}
            </strong>
            <div className="clubSwatches">
              {colors.map((hex) => (
                <button
                  type="button"
                  key={hex}
                  style={{ "--swatch": hex } as CSSProperties}
                  aria-label={hex}
                  title={hex}
                  aria-pressed={color.toLowerCase() === hex}
                  onClick={() => update(title, hex)}
                >
                  {color.toLowerCase() === hex && <ActionIcon name="check" />}
                </button>
              ))}
            </div>
            <div className="customAccent">
              <label>
                <input
                  aria-label={t("Custom color")}
                  type="color"
                  value={previewColor || colors[0]}
                  onChange={(event) => update(title, event.target.value)}
                />
                {previewColor ? previewColor.toUpperCase() : t("Custom color")}
              </label>
              <button
                type="button"
                className="secondary"
                disabled={!color}
                onClick={() => update(title, "")}
              >
                <ActionIcon name="reset" />
                {t(team ? "Use club color" : "Default color")}
              </button>
            </div>
          </div>
          {team && (
            <div className="memberPermissions">
              <strong>{t("Member permissions")}</strong>
              <label>
                {t("Allow members to edit statistics")}
                <input
                  type="checkbox"
                  checked={memberEdits}
                  onChange={(event) => {
                    setMemberEdits(event.target.checked);
                    setStatus(undefined);
                    setError("");
                  }}
                />
              </label>
              <small>
                {t("Everyone can view the breakdown. Coaches and club managers can always edit.")}
              </small>
            </div>
          )}
        </fieldset>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="clubSaveRow">
          <small role="status">{status ? t(status) : ""}</small>
          {dirty && (
            <button
              type="button"
              className="secondary"
              disabled={locked}
              onClick={() => {
                setMemberEdits(!!team?.members_can_edit_stats);
                update(record.name, record.color || "");
              }}
            >
              {t("Cancel")}
            </button>
          )}
          <button type="submit" className="primary" disabled={!dirty || locked || !title.trim()}>
            {t(pending ? "Please wait…" : "Save settings")}
          </button>
        </div>
      </form>
    </section>
  );
}
