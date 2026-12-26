"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import SharedFilePicker, {
  RemoteTransferError,
  type SharedFiles,
  type UploadResult,
  type RemoteVideo,
} from "./shared-file-picker";
import { shareFingerprint } from "./upload-recovery";
import { Button } from "../../components/ui";

// Let the server finish its bounded retries before timing out the link check.
const linkCheckTimeoutMs = 55_000;
const transientErrors: TranslationKey[] = [
  "Could not reach pCloud. Try again.",
  "The pCloud video download timed out.",
  "Incomplete pCloud download. Try again.",
];
const shareErrors: TranslationKey[] = [
  ...transientErrors,
  "Enter a public pCloud link.",
  "The pCloud link does not contain a valid share code.",
  "Incorrect pCloud password.",
  "This pCloud share is too large. Share a smaller folder.",
  "Video no longer available. Open the link again.",
  "Video exceeds the configured upload limit.",
];

function cloudError(message: string): TranslationKey {
  return shareErrors.find((error) => error === message) ?? "Could not open this pCloud link.";
}

type Access = { link: string; password?: string };

// Resolve only provider metadata when browsing. The queue invokes this once
// per selected file on explicit import, requesting a fresh URL on each retry.
async function importVideo(api: string, access: Access, fileid: string, gameId: string) {
  try {
    const film = await apiJson<UploadResult>(
      api + "/api/pcloud/import",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...access, game_id: gameId || null, fileid, skip_duplicates: true }),
      },
      600_000,
    );
    if (!film?.id || film.game_id !== (gameId || null)) throw new Error();
    return film;
  } catch (reason) {
    if (reason instanceof ApiResponseError && reason.status < 500) {
      if (
        reason.message === "pCloud password required." ||
        reason.message === "Incorrect pCloud password."
      )
        throw new RemoteTransferError(
          "Password changed. Remove this video and open the link again.",
        );
      if (reason.status === 403 || reason.status === 409 || reason.message === "Game not found.")
        throw new RemoteTransferError("Session unavailable. Refresh before importing.");
      throw new RemoteTransferError(cloudError(reason.message));
    }
    if (reason instanceof ApiResponseError) {
      // Only a known provider failure confirms the server did not save the file.
      const key = transientErrors.find((detail) => reason.message === detail);
      if (key) throw new RemoteTransferError(key, true);
    }
    throw new RemoteTransferError("Connection lost. Check the library before retrying this file.");
  }
}

export default function PCloudPicker({
  api,
  disabled,
  onQueue,
}: {
  api: string;
  disabled: boolean;
  onQueue: (files: RemoteVideo[]) => void;
}) {
  const { t } = useLocale();
  const id = useId();
  const [link, setLink] = useState("");
  const [protectedLink, setProtectedLink] = useState(false);
  const [password, setPassword] = useState("");
  const [share, setShare] = useState<SharedFiles & { fingerprint: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const passwordInput = useRef<HTMLInputElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);

  function reset(next: string) {
    setLink(next);
    setProtectedLink(false);
    setPassword("");
    setShare(undefined);
    setError(undefined);
  }
  async function resolve(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled || !link.trim() || (protectedLink && !password)) return;
    setBusy(true);
    setError(undefined);
    setShare(undefined);
    try {
      const result = await apiJson<SharedFiles>(
        api + "/api/pcloud/resolve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ link: link.trim(), password: password || undefined }),
        },
        linkCheckTimeoutMs,
      );
      if (
        !Array.isArray(result?.files) ||
        typeof result.name !== "string" ||
        typeof result.skipped !== "number" ||
        (result.url !== undefined &&
          (typeof result.url !== "string" ||
            !/^https:\/\/[a-z0-9-]+\.pcloud\.com\//.test(result.url) ||
            typeof result.filename !== "string")) ||
        !result.files.every(
          (file) =>
            typeof file?.fileid === "string" &&
            typeof file.name === "string" &&
            Array.isArray(file.folders) &&
            file.folders.every((folder) => typeof folder === "string") &&
            (file.size === null || typeof file.size === "number"),
        )
      )
        throw new Error();
      setShare({ ...result, fingerprint: await shareFingerprint(link.trim()) });
    } catch (reason) {
      if (
        reason instanceof ApiResponseError &&
        ["pCloud password required.", "Incorrect pCloud password."].includes(reason.message)
      ) {
        setProtectedLink(true);
        setPassword("");
        if (protectedLink) setError("Incorrect pCloud password.");
        requestAnimationFrame(() => passwordInput.current?.focus());
      } else setError(cloudError(reason instanceof Error ? reason.message : ""));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="uploadSourcePanel pcloudImport" onSubmit={resolve} autoComplete="off">
      {!share?.files.length && (
        <>
          <label className="srOnly" htmlFor={id}>
            {t("pCloud file or folder link")}
          </label>
          <div className="pcloudLinkRow">
            <input
              id={id}
              ref={linkInput}
              type="url"
              maxLength={2048}
              disabled={disabled || busy}
              value={link}
              onChange={(event) => reset(event.target.value)}
              placeholder={t("pCloud link")}
            />
            {!protectedLink && (
              <Button type="submit" variant="secondary" disabled={disabled || busy || !link.trim()}>
                {t(busy ? "Checking link…" : "Open link")}
              </Button>
            )}
          </div>
        </>
      )}
      {protectedLink && !share && (
        <>
          <label htmlFor={id + "-password"}>{t("pCloud link password")}</label>
          <div className="pcloudLinkRow">
            <input
              ref={passwordInput}
              id={id + "-password"}
              type="password"
              autoComplete="off"
              maxLength={1024}
              disabled={disabled || busy}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={disabled || busy || !password}>
              {t(busy ? "Checking link…" : "Unlock")}
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="inlineError">
          {t(error)}
        </p>
      )}
      {share && (
        <SharedFilePicker
          share={share}
          changeLink={() => {
            reset("");
            requestAnimationFrame(() => linkInput.current?.focus());
          }}
          disabled={disabled || busy}
          queue={(files) => {
            const access = { link: link.trim(), password: password || undefined };
            onQueue(
              files.map(({ name, size, fileid }) => ({
                name,
                size,
                share: share.fingerprint,
                fileid,
                transfer: (gameId) => importVideo(api, access, fileid, gameId),
              })),
            );
            reset("");
          }}
        />
      )}
    </form>
  );
}
