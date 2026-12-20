"use client";

import { useRef, useState } from "react";
import { Button } from "../../components/ui";
import { ApiResponseError, apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Identity } from "../../lib/types";

type AvatarProps = { identity: Identity; api: string };
export const photoTypes = ["image/jpeg", "image/png", "image/webp"];
export const invalidImage = "Choose a JPEG, PNG or WebP image up to 5 MB.";

export function initials(username: string) {
  const name = username.trim().split("@")[0];
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return "?";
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
      <Avatar identity={identity} api={api} />
      <div className="avatarControls">
        <div className="avatarActions">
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
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            {t(identity.avatar_version ? "Change photo" : "Upload photo")}
          </Button>
          {identity.avatar_version && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void update(null)}
            >
              {t("Remove photo")}
            </Button>
          )}
        </div>
        {error ? (
          <small role="alert">{t(error)}</small>
        ) : (
          <small role="status">
            {t(busy ? "Updating photo…" : (message ?? "JPEG, PNG or WebP · up to 5 MB"))}
          </small>
        )}
      </div>
    </div>
  );
}
