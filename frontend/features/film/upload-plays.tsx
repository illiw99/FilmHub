"use client";
import ActionIcon from "../../components/action-icon";
import { Button } from "../../components/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { Film } from "../../lib/types";
import { checkTeamConflict, teamHeaders } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";

import PCloudPicker from "./pcloud-picker";
import {
  fileSize,
  RemoteTransferError,
  UploadFileName,
  WrapFileNames,
  type UploadResult,
} from "./shared-file-picker";
import {
  describeFile,
  matchSources,
  readPending,
  savePending,
  type PendingFile,
  type Source,
} from "./upload-recovery";
import "./upload-recovery.css";

type Item = PendingFile & {
  id: string;
  source?: Source;
  duplicate?: boolean;
  status: "pending" | "uploading" | "uploaded" | "failed";
  progress: number;
  error: string | RemoteTransferError;
};
function itemStatus(item: Item) {
  if (item.duplicate) return "Already saved";
  if (item.status === "pending" && !item.source) return item.remote ? "Reopen link" : "Reselect";
  return item.status;
}

function queueItem(file: PendingFile, source?: Source): Item {
  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  return { ...file, source, id, status: "pending", progress: 0, error: "" };
}

type Props = {
  storageKey: string;
  api: string;
  gameId: string;

  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
  onFilesSelected?: () => void;
  onPendingChange: (count: number) => void;
  onClose?: () => void;
} & (
  | { uploadOnly: true; onUploaded?: never }
  | { uploadOnly?: false; onUploaded: (film: Film) => void }
);
type Receipt = { game_id: string; duplicate: boolean };

export default function UploadPlays({
  storageKey,
  api,
  gameId,
  onUploaded,
  uploadOnly,
  onBusyChange,
  disabled,
  onFilesSelected,
  onPendingChange,
  onClose,
}: Props) {
  const { t, locale } = useLocale();
  const fileInputId = useId();
  const [wrap, setWrap] = useState(false);
  // This component remounts on every account, team or session change.
  const [items, setItems] = useState<Item[]>(() =>
    readPending(storageKey)
      .filter((file) => !uploadOnly || !file.remote)
      .map((file) => queueItem(file)),
  );
  const [storageFailed, setStorageFailed] = useState(false);
  const showRecovery = useRef(items.length > 0);
  const previousOrder = useRef<string[]>([]);
  useEffect(() => {
    if (showRecovery.current) {
      showRecovery.current = false;
      onFilesSelected?.();
    }
  }, [onFilesSelected]);
  useEffect(() => {
    const pending = items.filter((item) => item.status !== "uploaded");
    // Upload progress and errors change often; only persist queue membership and order.
    if (
      pending.length === previousOrder.current.length &&
      pending.every((item, index) => item.id === previousOrder.current[index])
    )
      return;
    previousOrder.current = pending.map((item) => item.id);
    setStorageFailed(!savePending(storageKey, pending));
  }, [items, storageKey]);
  const missing = items.filter((item) => item.status !== "uploaded" && !item.source);
  const needLocal = missing.some((item) => !item.remote);
  const needCloud = missing.some((item) => item.remote);
  const pendingCount = items.filter((item) => item.status !== "uploaded").length;
  const resumeQueue =
    pendingCount > 1 &&
    items.some(
      (item) =>
        item.status === "failed" &&
        item.error instanceof RemoteTransferError &&
        item.error.canResume,
    );
  const canReorder = items.every((item) => item.status !== "uploaded");
  const hasRemote = items.some((item) => item.status !== "uploaded" && item.remote);
  useEffect(() => {
    onPendingChange(pendingCount);
    return () => onPendingChange(0);
  }, [pendingCount, onPendingChange]);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  const [message, setMessage] = useState("");
  const [source, setSource] = useState<"local" | "pcloud">(items[0]?.remote ? "pcloud" : "local");
  function change(id: string, patch: Partial<Item>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }
  function move(index: number, offset: number) {
    setItems((current) => {
      const next = [...current];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }
  function addFiles(files: Source[]) {
    if (!files.length || busy || disabled) return;
    if (missing.length) {
      const match = matchSources(files);
      let matched = 0;
      const next = items.map((item) => {
        if (item.source || item.status === "uploaded") return item;
        const file = match(item);
        if (!file) return item;
        matched++;
        return { ...item, source: file };
      });
      setItems(next);
      setMessage(
        !matched
          ? t("No matching files. Check the original files or link.")
          : matched < files.length
            ? t("Only files from the pending queue were selected.")
            : "",
      );
    } else {
      setItems([...items, ...files.map((file) => queueItem(describeFile(file), file))]);
      setMessage("");
    }
    onFilesSelected?.();
  }
  function uploadLocal(item: Item, file: File) {
    const lostReceipt = t(
      uploadOnly
        ? "Connection lost. Retry the same file. Already saved files will be skipped."
        : "Connection lost. Check the library before retrying this file.",
    );
    const data = new FormData();
    data.set("game_id", gameId);
    data.set("skip_duplicates", "true");
    data.set("title", (item.name.replace(/\.[^.]+$/, "").trim() || "Untitled play").slice(0, 120));
    data.set("video", file);
    return new Promise<UploadResult | Receipt>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", `${api}/api/films`);
      for (const [name, value] of Object.entries(teamHeaders()))
        request.setRequestHeader(name, value);
      request.withCredentials = true;
      request.upload.onprogress = (event) => {
        if (event.lengthComputable)
          change(item.id, { progress: Math.round((event.loaded / event.total) * 100) });
      };
      request.onerror = () => reject(new Error(lostReceipt));
      request.onload = () => {
        try {
          const payload = JSON.parse(request.responseText);
          checkTeamConflict(request.status, payload?.detail);
          if (request.status !== 201 && !(request.status === 200 && payload?.duplicate === true))
            throw new Error(
              typeof payload?.detail === "string"
                ? payload.detail
                : t("Upload rejected. Check file type and size."),
            );
          if (
            uploadOnly &&
            payload?.game_id === gameId &&
            payload.duplicate === (request.status === 200)
          ) {
            resolve({ game_id: gameId, duplicate: payload.duplicate });
            return;
          }
          if (uploadOnly || !payload?.id || payload.game_id !== (gameId || null))
            throw new Error(lostReceipt);
          resolve(payload as UploadResult);
        } catch (error) {
          reject(
            error instanceof SyntaxError
              ? new Error(t("Upload rejected by the server or proxy. Check its upload limit."))
              : error,
          );
        }
      };
      request.send(data);
    });
  }
  async function upload(onlyId?: string) {
    if (busy || disabled || missing.length) return;
    stop.current = false;
    setBusy(true);
    onBusyChange(true);
    setMessage("");
    let uploaded = 0;
    let duplicates = 0;
    let failed = 0;
    try {
      for (const item of items.filter(
        (entry) => entry.status !== "uploaded" && (!onlyId || entry.id === onlyId),
      )) {
        if (stop.current) break;
        const file = item.source;
        if (!file) continue;
        change(item.id, { status: "uploading", progress: 0, error: "" });
        try {
          const { duplicate, ...film } =
            file instanceof File ? await uploadLocal(item, file) : await file.transfer(gameId);
          change(item.id, {
            status: "uploaded",
            progress: 100,
            source: undefined,
            duplicate,
          });
          if ("id" in film) onUploaded?.(film);
          if (duplicate) duplicates++;
          else uploaded++;
        } catch (error) {
          change(item.id, {
            status: "failed",
            error:
              error instanceof RemoteTransferError
                ? error
                : error instanceof Error
                  ? error.message
                  : t("Upload failed."),
          });
          failed += 1;
          // Don't retry a protected link dozens of times or submit another
          // file after a lost connection. Keep the remaining queue intact.
          break;
        }
      }
      setMessage(
        stop.current
          ? t("Stopped after the current file. Completed uploads are saved.")
          : locale === "de"
            ? `${uploaded} hochgeladen${duplicates ? `, ${duplicates} bereits vorhanden` : ""}${failed ? `, ${failed} fehlgeschlagen` : ""}.`
            : `${uploaded} uploaded${duplicates ? `, ${duplicates} already saved` : ""}${failed ? `, ${failed} failed` : ""}.`,
      );
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <section aria-label={t("Upload plays")} className="uploadQueue">
      {!uploadOnly && (
        <div className="uploadSources" role="group" aria-label={t("Video source")}>
          <button
            type="button"
            className="uploadSource"
            title={t("Choose videos from this device")}
            aria-pressed={source === "local"}
            onClick={() => setSource("local")}
          >
            <ActionIcon name="upload" />
            {t("Local files")}
          </button>
          <button
            type="button"
            className="uploadSource"
            title={t("Choose a shared file or folder")}
            aria-pressed={source === "pcloud"}
            onClick={() => setSource("pcloud")}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M7 18h10.5a3.5 3.5 0 0 0 .4-7A6.2 6.2 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z" />
              <path d="M12 17v-6m-2.5 2.5L12 11l2.5 2.5" />
            </svg>
            pCloud
          </button>
          {onClose && (
            <button
              type="button"
              className="secondary uploadClose"
              aria-label={t("Close upload panel")}
              title={t("Close upload panel")}
              onClick={onClose}
            >
              <ActionIcon name="close" />
            </button>
          )}
        </div>
      )}
      {missing.length > 0 && (
        <div className="uploadRecovery">
          <span role="status" aria-describedby={fileInputId + "-reconnect"}>
            <strong>
              {t("To reconnect")}: {missing.length}
            </strong>
          </span>
          <Button
            variant="secondary"
            aria-label={t("Clear queue")}
            title={t("Clear queue")}
            disabled={busy}
            onClick={() => {
              setItems([]);
              setMessage("");
            }}
          >
            {t(locale === "de" ? "Clear" : "Clear queue")}
          </Button>
          <p id={fileInputId + "-reconnect"}>
            {needLocal && t("Reselect the original files.")}{" "}
            {needCloud && t("Reopen the pCloud link and re-add the files.")}{" "}
            {t("Interrupted files restart at 0%.")}
          </p>
        </div>
      )}
      {storageFailed && pendingCount > 0 && (
        <p role="alert" className="inlineError">
          {t("This browser cannot save the queue. Keep this tab open.")}
        </p>
      )}
      {source === "pcloud" && (
        <PCloudPicker api={api} disabled={!!disabled || busy} onQueue={addFiles} />
      )}
      <div
        className="uploadSourcePanel dropClips"
        hidden={source !== "local"}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <span>{t("Drop videos here")}</span>
        <label
          className={`chooseFiles${busy || disabled ? " isDisabled" : ""}`}
          htmlFor={fileInputId}
        >
          <ActionIcon name="add" />
          {t("Choose files")}
        </label>
        <input
          id={fileInputId}
          type="file"
          className="uploadFileInput"
          multiple
          accept="video/mp4,video/webm,.mp4,.webm"
          disabled={busy || disabled}
          onChange={(event) => {
            const files = Array.from(event.target.files || []);
            if (!files.length) return;
            addFiles(files);
            event.target.value = "";
          }}
        />
      </div>
      {items.length > 0 && (
        <>
          <div className="queueHeading" data-busy={busy} data-resume={resumeQueue}>
            <span>
              <span className="queueTitle">{t("Upload queue")}</span>
              <span className="queueShortTitle">{t("Clips")}</span>
            </span>
            <WrapFileNames wrap={wrap} toggle={() => setWrap(!wrap)} />
            {(busy || pendingCount > 0) && (
              <>
                <Button
                  variant="primary"
                  disabled={busy || disabled || !pendingCount || missing.length > 0}
                  onClick={() => upload()}
                >
                  {busy
                    ? hasRemote
                      ? t("Importing…") + " " + (items.length - pendingCount) + "/" + items.length
                      : t("Uploading…")
                    : resumeQueue
                      ? t("Retry and continue") + " (" + pendingCount + ")"
                      : hasRemote
                        ? locale === "de"
                          ? `${pendingCount} ${pendingCount === 1 ? "Clip" : "Clips"} importieren`
                          : `Import ${pendingCount} ${pendingCount === 1 ? "clip" : "clips"}`
                        : locale === "de"
                          ? `${pendingCount} ${pendingCount === 1 ? "Clip" : "Clips"} hochladen`
                          : `Upload ${pendingCount} ${pendingCount === 1 ? "clip" : "clips"}`}
                </Button>
                {busy && (
                  <Button
                    variant="secondary"
                    aria-label={t("Stop after current file")}
                    title={t("Stop after current file")}
                    onClick={() => {
                      stop.current = true;
                      setMessage(t("Will stop after the current file finishes."));
                    }}
                  >
                    {t("Stop")}
                  </Button>
                )}
              </>
            )}
          </div>
          <ol className="uploadItems" role="list" aria-label={t("Upload queue")} data-wrap={wrap}>
            {items.map((item, index) => (
              <li key={item.id} data-status={item.status}>
                <span className="queueIndex" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="queueFile">
                  <UploadFileName name={item.name} />
                  <small>
                    {item.size !== null && <span>{fileSize(item.size)}</span>}
                    <span>{t(itemStatus(item))}</span>
                  </small>
                </div>
                <div className="queueTools">
                  {canReorder && items.length > 1 && (
                    <>
                      <Button
                        variant="secondary"
                        aria-label={
                          locale === "de" ? `${item.name} nach vorne` : `Move ${item.name} earlier`
                        }
                        title={t("Earlier")}
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ActionIcon name="up" />
                      </Button>
                      <Button
                        variant="secondary"
                        aria-label={
                          locale === "de" ? `${item.name} nach hinten` : `Move ${item.name} later`
                        }
                        title={t("Later")}
                        disabled={busy || index === items.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ActionIcon name="down" />
                      </Button>
                    </>
                  )}
                  {item.status !== "uploaded" && (
                    <Button
                      type="button"
                      variant="secondary"
                      className="queueRemove"
                      disabled={busy}
                      aria-label={`${t("Remove from queue")}: ${item.name}`}
                      title={t("Remove from queue")}
                      onClick={() =>
                        setItems((current) => current.filter((entry) => entry.id !== item.id))
                      }
                    >
                      <ActionIcon name="close" />
                    </Button>
                  )}
                </div>
                {item.status === "uploading" && (
                  <progress
                    aria-label={
                      locale === "de" ? `${item.name} wird hochgeladen` : `Uploading ${item.name}`
                    }
                    max="100"
                    value={item.source instanceof File ? item.progress : undefined}
                  />
                )}
                {item.status === "failed" && (
                  <div className="queueError">
                    <span role="alert" className="inlineError">
                      {item.error instanceof RemoteTransferError ? t(item.error.key) : item.error}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      aria-label={`${t("Retry")} ${item.name}`}
                      disabled={busy || disabled}
                      onClick={() => upload(item.id)}
                    >
                      <ActionIcon name="refresh" /> {t("Retry")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {message && (
        <p role="status" className="muted">
          {resumeQueue && !busy
            ? `${t("Import paused.")} ${items.length - pendingCount}/${items.length} ${t("uploaded").toLocaleLowerCase(locale)}`
            : message}
        </p>
      )}
    </section>
  );
}
