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
  type RemoteVideo,
} from "./shared-file-picker";

type Item = {
  id: string;
  name: string;
  size: number | null;
  source?: File | RemoteVideo;
  status: "pending" | "uploading" | "uploaded" | "failed";
  progress: number;
  error: string | RemoteTransferError;
};
type Props = {
  api: string;
  gameId: string;
  onUploaded: (film: Film) => void;
  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
  onFilesSelected?: () => void;
  onPendingChange: (count: number) => void;
  onClose?: () => void;
};

export default function UploadPlays({
  api,
  gameId,
  onUploaded,
  onBusyChange,
  disabled,
  onFilesSelected,
  onPendingChange,
  onClose,
}: Props) {
  const { t, locale } = useLocale();
  const fileInputId = useId();
  const [wrap, setWrap] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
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
  const hasRemote = items.some((item) => item.source && !(item.source instanceof File));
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
  const [source, setSource] = useState<"local" | "pcloud">("local");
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
  function addFiles(files: (File | RemoteVideo)[]) {
    if (!files.length || busy || disabled) return;
    setItems((current) => [
      ...current,
      ...files.map((file) => ({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        source: file,
        status: "pending" as const,
        progress: 0,
        error: "",
      })),
    ]);
    setMessage("");
    onFilesSelected?.();
  }
  function uploadLocal(item: Item, file: File) {
    const data = new FormData();
    data.set("game_id", gameId);
    data.set("title", (item.name.replace(/\.[^.]+$/, "").trim() || "Untitled play").slice(0, 120));
    data.set("video", file);
    return new Promise<Film>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", `${api}/api/films`);
      for (const [name, value] of Object.entries(teamHeaders()))
        request.setRequestHeader(name, value);
      request.withCredentials = true;
      request.upload.onprogress = (event) => {
        if (event.lengthComputable)
          change(item.id, { progress: Math.round((event.loaded / event.total) * 100) });
      };
      request.onerror = () =>
        reject(new Error(t("Connection lost. Check the library before retrying this file.")));
      request.onload = () => {
        try {
          const payload = JSON.parse(request.responseText);
          checkTeamConflict(request.status, payload?.detail);
          if (request.status !== 201)
            throw new Error(
              typeof payload.detail === "string"
                ? payload.detail
                : t("Upload rejected. Check file type and size."),
            );
          resolve(payload as Film);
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
    if (busy) return;
    stop.current = false;
    setBusy(true);
    onBusyChange(true);
    setMessage("");
    let uploaded = 0;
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
          const film =
            file instanceof File ? await uploadLocal(item, file) : await file.transfer(gameId);
          change(item.id, { status: "uploaded", progress: 100, source: undefined });
          onUploaded(film);
          uploaded += 1;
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
          if (!(item.source instanceof File)) break;
        }
      }
      setMessage(
        stop.current
          ? t("Stopped after the current file. Completed uploads are saved.")
          : locale === "de"
            ? `${uploaded} hochgeladen${failed ? `, ${failed} fehlgeschlagen` : ""}.`
            : `${uploaded} uploaded${failed ? `, ${failed} failed` : ""}.`,
      );
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <section aria-label={t("Upload plays")} className="uploadQueue">
      <div className="uploadSources" role="group" aria-label={t("Video source")}>
        <button
          type="button"
          className="uploadSource"
          aria-pressed={source === "local"}
          onClick={() => setSource("local")}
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
            <path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4" />
          </svg>
          <span>
            <strong>{t("Local files")}</strong>
            <small>{t("Choose videos from this device")}</small>
          </span>
        </button>
        <button
          type="button"
          className="uploadSource"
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
          <span>
            <strong>pCloud</strong>
            <small>{t("Choose a shared file or folder")}</small>
          </span>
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
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 16V4m-5 5 5-5 5 5M4 17v3h16v-3" />
          </svg>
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
          <div className="queueHeading">
            <span>
              {t("Upload queue")} · {items.length}
            </span>
            <WrapFileNames wrap={wrap} toggle={() => setWrap(!wrap)} />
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
                    <span>{t(item.status)}</span>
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
      {(busy || pendingCount > 0) && (
        <div className="queueActions">
          <Button
            variant="secondary"
            disabled={busy || disabled || !pendingCount}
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
              onClick={() => {
                stop.current = true;
                setMessage(t("Will stop after the current file finishes."));
              }}
            >
              {t("Stop after current file")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
