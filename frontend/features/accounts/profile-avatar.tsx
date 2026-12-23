"use client";

import { useRef, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { Button, IconButton } from "../../components/ui";
import { ApiResponseError, apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity } from "../../lib/types";

type AvatarProps = { identity: Identity; api: string };
export const photoTypes = ["image/jpeg", "image/png", "image/webp"];
export const invalidImage = "Choose a JPEG, PNG or WebP image up to 5 MB.";

// Match the API's roster/author reference. Never use this as a form value.
export function memberLabel(name: string, id?: string | null) {
  return name || (id ? "#" + id.slice(0, 8).toUpperCase() : "");
}

export function initials(username: string) {
  const name = username.trim().split("@")[0];
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return <ActionIcon name="person" />;
  const first = Array.from(parts[0])[0];
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] : "";
  return (first + last).toUpperCase();
}

export function Avatar({ identity, api }: AvatarProps) {
  const [failedVersion, setFailedVersion] = useState<string>();
  const version = identity.avatar_version;
  return (
    <span className="profileAvatar" aria-hidden="true">
      {version && failedVersion !== version ? (
        <img
          key={version}
          alt=""
          crossOrigin="use-credentials"
          src={`${api}/api/me/avatar?v=${encodeURIComponent(version)}`}
          onError={() => setFailedVersion(version)}
        />
      ) : (
        initials(identity.username)
      )}
    </span>
  );
}

export function AvatarEditor({
  identity,
  api,
  busy,
  onChange,
  onBusyChange,
}: AvatarProps & {
  onChange: (version: string | null) => void;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useLocale();
  const picker = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<TranslationKey>();
  const [error, setError] = useState<TranslationKey>();

  async function update(file: File | null) {
    if (busy) return;
    setMessage(undefined);
    if (file && (!photoTypes.includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)) {
      setError(invalidImage);
      return;
    }
    onBusyChange(true);
    setError(undefined);
    try {
      const url = `${api}/api/me/avatar`;
      if (file) {
        const result = await apiJson<{ avatar_version: string }>(url, {
          method: "PUT",
          headers: { "Content-Type": file.type },
          body: file,
        });
        onChange(result.avatar_version);
        setMessage("Photo updated.");
      } else {
        await apiJson(url, { method: "DELETE" });
        onChange(null);
        setMessage("Photo removed.");
      }
    } catch (reason) {
      if (reason instanceof ApiResponseError && reason.status === 422) {
        setError("Choose a valid still image up to 16 megapixels.");
      } else if (reason instanceof ApiResponseError && [413, 415].includes(reason.status)) {
        setError(invalidImage);
      } else {
        setError("Could not update your photo. Please try again.");
      }
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <div className="avatarEditor">
      <div className="avatarActions">
        <Avatar identity={identity} api={api} />
        <input
          ref={picker}
          type="file"
          hidden
          accept={photoTypes.join(",")}
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void update(file);
          }}
        />
        <IconButton
          className="profileCamera"
          label={t(identity.avatar_version ? "Change photo" : "Upload photo")}
          title={
            t(identity.avatar_version ? "Change photo" : "Upload photo") +
            " · " +
            t("JPEG, PNG or WebP · up to 5 MB")
          }
          aria-describedby="profile-photo-help"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <ActionIcon name="camera" />
        </IconButton>
        <span className="srOnly" id="profile-photo-help">
          {t("JPEG, PNG or WebP · up to 5 MB")}
        </span>
      </div>
      <div className="profileIdentity">
        <div className="profileName">
          <strong>{memberLabel(identity.username, identity.user_id)}</strong>
          {identity.is_maintainer && (
            <span className="profileBadge">
              <ActionIcon name="shield" />
              {t("Maintainer")}
            </span>
          )}
        </div>
        {identity.email && identity.email !== identity.username && (
          <span className="profileEmail">{identity.email}</span>
        )}
        {identity.avatar_version && (
          <Button
            type="button"
            className="profileRemove"
            variant="secondary"
            disabled={busy}
            onClick={() => void update(null)}
          >
            <ActionIcon name="trash" />
            {t("Remove photo")}
          </Button>
        )}
        {error ? (
          <small role="alert">{t(error)}</small>
        ) : (
          (busy || message) && <small role="status">{t(busy ? "Updating photo…" : message!)}</small>
        )}
      </div>
    </div>
  );
}
