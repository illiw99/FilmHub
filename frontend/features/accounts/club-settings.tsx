"use client";
import { useId, useState, type CSSProperties } from "react";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { IconButton } from "../../components/ui";
import { apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Organization } from "../../lib/types";
import { BrandMark } from "./branding";
import { invalidImage, photoTypes } from "./profile-avatar";
import "./club-settings.css";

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

export default function ClubSettings({
  club,
  base,
  onSaved,
  teams,
  members,
  disabled,
}: {
  club: Organization;
  base: string;
  onSaved: () => Promise<void>;
  teams: number;
  members: number;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const confirm = useConfirm(club.id);
  const id = useId();
  const [title, setTitle] = useState(club.name);
  const [color, setColor] = useState(club.color || "");
  const [status, setStatus] = useState<TranslationKey>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const dirty = title !== club.name || color !== (club.color || "");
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
    if (kind === "logo" && (!file || !photoTypes.includes(file.type) || file.size > 5242880)) {
      setError(t(invalidImage));
      return;
    }
    if (kind === "remove" && !(await confirm("Remove logo", t("Remove the club logo?")))) return;
    setPending(true);
    try {
      if (kind === "settings") {
        const result = await apiJson<Organization>(base, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: title.trim(), color: color || null }),
        });
        setTitle(result.name);
        setColor(result.color || "");
      } else
        await apiJson(base + "/logo", {
          method: file ? "PUT" : "DELETE",
          headers: file ? { "Content-Type": file.type } : undefined,
          body: file,
        });
      await onSaved();
      setStatus(
        kind === "remove" ? "Logo removed" : kind === "logo" ? "Changed logo" : "Changes saved.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      className="clubSettings"
      aria-labelledby={id + "title"}
      style={{ "--preview-color": color || "var(--theme-accent)" } as CSSProperties}
    >
      <div className="identityPreview">
        <strong className="previewLabel">
          <ActionIcon name="eye" />
          {t("Preview")}
        </strong>
        <BrandMark base={base} name={title.trim() || club.name} brand={{ ...club, color }} />
        <strong className="previewTitle">{title.trim() || club.name}</strong>
        <span>
          {t("Teams")}: {teams} · {t("Members")}: {members}
        </span>
        <p>{t("Your teams inherit this look unless they have their own logo or color.")}</p>
      </div>
      <form
        className="identityFields"
        data-color-dirty={dirty}
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim() && dirty) void save("settings");
        }}
      >
        <h2 id={id + "title"}>{t("Club settings")}</h2>
        <fieldset disabled={locked}>
          <label>
            {t("Club name")}
            <input
              name="name"
              required
              maxLength={120}
              value={title}
              onChange={(event) => update(event.target.value, color)}
            />
          </label>
          <div className="identityLogo">
            <strong>{t("Club logo")}</strong>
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
              {club.logo_version && (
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
              {t("Upload a still PNG, JPEG or WebP up to 5 MB.")}{" "}
              {t("Logo changes are saved immediately.")}
            </small>
          </div>
          <div className="paletteChoices" role="group" aria-label={t("Club color")}>
            <strong>{t("Club color")}</strong>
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
                  value={color || colors[0]}
                  onChange={(event) => update(title, event.target.value)}
                />
                {color ? color.toUpperCase() : t("Custom color")}
              </label>
              <button
                type="button"
                className="secondary"
                disabled={!color}
                onClick={() => update(title, "")}
              >
                <ActionIcon name="reset" />
                {t("Default color")}
              </button>
            </div>
          </div>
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
              onClick={() => update(club.name, club.color || "")}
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
