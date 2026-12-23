"use client";
import ActionIcon from "../../components/action-icon";
import { Button } from "../../components/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { Film } from "../../lib/types";
import { apiJson, checkTeamConflict, teamHeaders } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";

type Item = {
  id: string;
  file: File;
  status: "pending" | "uploading" | "uploaded" | "failed";
  progress: number;
  error: string;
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
  const pcloudInputId = useId();
  const [items, setItems] = useState<Item[]>([]);
  const pendingCount = items.filter((item) => item.status !== "uploaded").length;
  useEffect(() => {
    onPendingChange(pendingCount);
    return () => onPendingChange(0);
  }, [pendingCount, onPendingChange]);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  const [message, setMessage] = useState("");
  const [source, setSource] = useState<"local" | "pcloud">("local");
  const [pcloudLink, setPcloudLink] = useState("");
  const [pcloudDownload, setPcloudDownload] = useState<{ url: string; filename: string } | null>(
    null,
  );
  const [pcloudBusy, setPcloudBusy] = useState(false);
  const [pcloudError, setPcloudError] = useState("");
  async function resolvePcloud() {
    setPcloudBusy(true);
    setPcloudError("");
    setPcloudDownload(null);
    try {
      setPcloudDownload(
        await apiJson(`${api}/api/pcloud/resolve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ link: pcloudLink }),
        }),
      );
    } catch (error) {
      setPcloudError(
        error instanceof Error ? error.message : t("Could not open this pCloud link."),
      );
    } finally {
      setPcloudBusy(false);
    }
  }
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
  function addFiles(files: File[]) {
    if (!files.length || busy || disabled) return;
    setItems((current) => [
      ...current,
      ...files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        status: "pending" as const,
        progress: 0,
        error: "",
      })),
    ]);
    setMessage("");
    onFilesSelected?.();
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
        change(item.id, { status: "uploading", progress: 0, error: "" });
        const data = new FormData();
        data.set("game_id", gameId);
        data.set(
          "title",
          (item.file.name.replace(/\.[^.]+$/, "").trim() || "Untitled play").slice(0, 120),
        );
        data.set("video", item.file);
        try {
          const film = await new Promise<Film>((resolve, reject) => {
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
                    ? new Error(
                        t("Upload rejected by the server or proxy. Check its upload limit."),
                      )
                    : error,
                );
              }
            };
            request.send(data);
          });
          change(item.id, { status: "uploaded", progress: 100 });
          onUploaded(film);
          uploaded += 1;
        } catch (error) {
          change(item.id, {
            status: "failed",
            error: error instanceof Error ? error.message : t("Upload failed."),
          });
          failed += 1;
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
            <small>{t("Use a public video link")}</small>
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
        <div className="uploadSourcePanel pcloudImport">
          <label htmlFor={pcloudInputId}>{t("Public pCloud video link")}</label>
          <div className="pcloudLinkRow">
            <input
              id={pcloudInputId}
              type="url"
              value={pcloudLink}
              onChange={(event) => setPcloudLink(event.target.value)}
              placeholder="https://u.pcloud.link/publink/show?code=…"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={disabled || pcloudBusy || !pcloudLink.trim()}
              onClick={resolvePcloud}
            >
              {t(pcloudBusy ? "Checking link…" : "Get video download")}
            </Button>
          </div>
          {pcloudError && <p role="alert">{pcloudError}</p>}
          {pcloudDownload && (
            <p>
              {t("Download the video, then choose Local files to add it to this game.")}{" "}
              <a href={pcloudDownload.url} download={pcloudDownload.filename}>
                {t("Download")} {pcloudDownload.filename}
              </a>
            </p>
          )}
        </div>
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
        <ol className="uploadItems">
          {items.map((item, index) => (
            <li key={item.id}>
              <div className="queueFile">
                <strong>{item.file.name}</strong>
                <small>
                  {(item.file.size / 1048576).toFixed(1)} MB · {t(item.status)}
                </small>
                {item.status === "uploading" && (
                  <progress
                    aria-label={
                      locale === "de"
                        ? `${item.file.name} wird hochgeladen`
                        : `Uploading ${item.file.name}`
                    }
                    max="100"
                    value={item.progress}
                  />
                )}
                {item.status === "failed" && (
                  <Button
                    variant="secondary"
                    disabled={busy || disabled}
                    onClick={() => upload(item.id)}
                  >
                    {t("Retry")} {item.file.name}
                  </Button>
                )}
                {item.error && (
                  <span role="alert" className="inlineError">
                    {item.error}
                  </span>
                )}
              </div>
              {!items.some((entry) => entry.status === "uploaded") && (
                <div className="orderButtons">
                  <Button
                    variant="secondary"
                    aria-label={
                      locale === "de"
                        ? `${item.file.name} nach vorne`
                        : `Move ${item.file.name} earlier`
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
                      locale === "de"
                        ? `${item.file.name} nach hinten`
                        : `Move ${item.file.name} later`
                    }
                    title={t("Later")}
                    disabled={busy || index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ActionIcon name="down" />
                  </Button>
                </div>
              )}
              {item.status !== "uploaded" && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  aria-label={`${t("Remove from queue")}: ${item.file.name}`}
                  title={t("Remove from queue")}
                  onClick={() =>
                    setItems((current) => current.filter((entry) => entry.id !== item.id))
                  }
                >
                  <ActionIcon name="close" />
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {message && (
        <p role="status" className="muted">
          {message}
        </p>
      )}
      <div className="queueActions">
        <Button
          variant="secondary"
          disabled={busy || disabled || !pendingCount}
          onClick={() => upload()}
        >
          {busy
            ? t("Uploading…")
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
    </section>
  );
}
