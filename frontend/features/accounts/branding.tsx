"use client";
import { useId, useState, type CSSProperties } from "react";
import ActionIcon from "../../components/action-icon";
import { IconButton } from "../../components/ui";
import { apiJson } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import type { Branding } from "../../lib/types";
import { initials, invalidImage, photoTypes } from "./profile-avatar";
import "./organizations.css";

export function BrandMark({ name, brand, base }: { name: string; brand: Branding; base: string }) {
  const [failed, setFailed] = useState<string>();
  const src = brand.logo_version ? base + "/logo?v=" + encodeURIComponent(brand.logo_version) : "";
  return (
    <span
      aria-hidden="true"
      className="clubMark"
      style={{ "--club-color": brand.color || "var(--theme-accent)" } as CSSProperties}
    >
      {src && failed !== src ? (
        <img alt="" crossOrigin="use-credentials" src={src} onError={() => setFailed(src)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}

export function BrandEditor({
  base,
  settingsUrl = base,
  record,
  team = false,
  onSaved,
  disabled = false,
}: {
  base: string;
  settingsUrl?: string;
  record: Branding & { name: string };
  team?: boolean;
  onSaved: () => Promise<void>;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  const [color, setColor] = useState(record.color || "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const id = useId();
  async function save(kind: "logo" | "remove" | "settings", body?: File | string) {
    if (busy || disabled) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await apiJson(kind === "settings" ? settingsUrl : base + "/logo", {
        method: kind === "settings" ? "PATCH" : kind === "logo" ? "PUT" : "DELETE",
        headers: body
          ? { "Content-Type": typeof body === "string" ? "application/json" : body.type }
          : {},
        body,
      });
      await onSaved();
      setMessage(t("Changes saved."));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not save changes."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="brandForm"
      data-color-dirty={color !== (record.color || "")}
      onSubmit={(event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name") || "").trim();
        if (name) void save("settings", JSON.stringify({ name, color: color || null }));
      }}
    >
      <fieldset disabled={disabled || busy}>
        <label>
          {t(team ? "Team name" : "Organization name")}
          <input name="name" required maxLength={120} pattern=".*\S.*" defaultValue={record.name} />
        </label>
        <div className="clubInline">
          <label>
            {t("Color")}
            <input
              type="color"
              value={color || "#4149a4"}
              onChange={(event) => setColor(event.target.value)}
            />
          </label>
          <IconButton
            label={t("Reset color")}
            className="secondary"
            disabled={!color}
            onClick={() => setColor("")}
          >
            <ActionIcon name="reset" />
          </IconButton>
          <button className="primary" type="submit">
            {t("Save settings")}
          </button>
        </div>
      </fieldset>
      <div className="clubInline">
        <BrandMark name={record.name} brand={record} base={base} />
        <input
          id={id}
          type="file"
          accept={photoTypes.join(",")}
          hidden
          disabled={busy || disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (file.size > 5 * 1024 * 1024 || !photoTypes.includes(file.type)) {
              setMessage("");
              setError(t(invalidImage));
              return;
            }
            void save("logo", file);
          }}
        />
        <button
          className="secondary"
          disabled={busy || disabled}
          type="button"
          onClick={() => document.getElementById(id)?.click()}
        >
          <ActionIcon name="upload" />
          {t("Upload logo")}
        </button>
        {record.logo_version && (
          <IconButton
            label={t("Remove logo")}
            disabled={busy || disabled}
            className="secondary adminDanger"
            onClick={() => void save("remove")}
          >
            <ActionIcon name="trash" />
          </IconButton>
        )}
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
