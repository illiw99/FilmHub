"use client";
import { Fragment, useMemo, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { Button } from "../../components/ui";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Film } from "../../lib/types";
import "./shared-file-picker.css";

export type SharedVideo = { fileid: string; name: string; folders: string[]; size: number | null };
export type SharedFiles = {
  name: string;
  files: SharedVideo[];
  skipped: number;
  url?: string;
  filename?: string;
};
// Keep provider errors translatable if the locale changes while a file is queued.
export class RemoteTransferError extends Error {
  constructor(
    readonly key: TranslationKey,
    readonly canResume = false,
  ) {
    super(key);
  }
}

export type RemoteVideo = {
  name: string;
  size: number | null;
  transfer: (gameId: string) => Promise<Film>;
};

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return Math.round(bytes / 1024) + " KB";
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + " MB";
  return (bytes / 1024 ** 3).toFixed(1) + " GB";
}

// Keep the clip number and extension visible when camera filenames share a long prefix.
export function UploadFileName({ name }: { name: string }) {
  const suffix = name.length > 14 ? Array.from(name).slice(-9).join("") : "";
  return (
    <strong className="uploadName" title={name}>
      <span>{name.slice(0, name.length - suffix.length)}</span>
      {suffix && <span>{suffix}</span>}
    </strong>
  );
}

export function WrapFileNames({ wrap, toggle }: { wrap: boolean; toggle: () => void }) {
  const { t } = useLocale();
  return (
    <button
      type="button"
      className="wrapFileNames"
      title={t("Wrap file names")}
      aria-label={t("Wrap file names")}
      aria-pressed={wrap}
      onClick={toggle}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 5h18M3 11h14a4 4 0 0 1 0 8h-4m3-3-3 3 3 3M3 18h5" />
      </svg>
    </button>
  );
}

export default function SharedFilePicker({
  share,
  disabled,
  queue,
}: {
  share: SharedFiles;
  disabled: boolean;
  queue: (files: SharedVideo[]) => void;
}) {
  const { t, locale } = useLocale();
  const [wrap, setWrap] = useState(false);
  const [folder, setFolder] = useState("");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const files = useMemo(() => {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    return [...share.files].sort((a, b) =>
      collator.compare([...a.folders, a.name].join("/"), [...b.folders, b.name].join("/")),
    );
  }, [share.files, locale]);
  const folders = useMemo(() => {
    const paths = new Set<string>();
    for (const file of files) {
      if (!file.folders.length) paths.add("/");
      for (let i = 1; i <= file.folders.length; i++) paths.add(file.folders.slice(0, i).join("/"));
    }
    return [...paths];
  }, [files]);
  const visible =
    folder === ""
      ? files
      : files.filter((file) => {
          const parent = file.folders.join("/");
          return folder === "/" ? !parent : parent === folder || parent.startsWith(folder + "/");
        });
  const selected = visible.filter((file) => !excluded.has(file.fileid));

  if (!files.length) return <p role="status">{t("No MP4 or WebM videos found.")}</p>;
  return (
    <div className="sharedResults">
      <strong>{share.name}</strong>
      {folders.some((path) => path !== "/") && (
        <label>
          {t("Folder (includes subfolders)")}
          <select
            disabled={disabled}
            value={folder}
            onChange={(event) => {
              setFolder(event.target.value);
              setExcluded(new Set());
            }}
          >
            <option value="">{t("All folders")}</option>
            {folders.map((path) => (
              <option key={path} value={path}>
                {path === "/" ? t("Top-level files only") : path}
              </option>
            ))}
          </select>
        </label>
      )}
      {(files.length > 1 || files[0].name !== share.name) && (
        <>
          <div className="sharedSelection">
            <span role="status">
              {selected.length}/{visible.length} {t("selected")}
            </span>
            <WrapFileNames wrap={wrap} toggle={() => setWrap(!wrap)} />
            <button
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() => {
                setExcluded(
                  new Set(
                    selected.length === visible.length ? visible.map((file) => file.fileid) : [],
                  ),
                );
              }}
            >
              <span aria-hidden={selected.length !== visible.length}>{t("Clear selection")}</span>
              <span aria-hidden={selected.length === visible.length}>{t("Select all")}</span>
            </button>
          </div>
          <div
            className="sharedVideos"
            data-wrap={wrap}
            role="group"
            aria-label={t("Shared videos")}
          >
            {visible.map((file, index) => {
              const path = file.folders.join(" / ");
              const previous = visible[index - 1]?.folders.join(" / ");
              return (
                <Fragment key={file.fileid}>
                  {(path || previous) && path !== previous && (
                    <small className="sharedFolder" title={path || share.name}>
                      {path || share.name}
                    </small>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      aria-label={path ? path + " / " + file.name : file.name}
                      checked={!excluded.has(file.fileid)}
                      disabled={disabled}
                      onChange={(event) => {
                        const next = new Set(excluded);
                        if (event.target.checked) next.delete(file.fileid);
                        else next.add(file.fileid);
                        setExcluded(next);
                      }}
                    />
                    <UploadFileName name={file.name} />
                    {file.size !== null && <small>{fileSize(file.size)}</small>}
                  </label>
                </Fragment>
              );
            })}
          </div>
        </>
      )}
      {share.skipped > 0 && (
        <small>
          {t("Skipped unsupported or empty files")}: {share.skipped}
        </small>
      )}
      <div className="sharedPickerActions">
        <Button
          type="button"
          variant="primary"
          disabled={disabled || !selected.length}
          onClick={() => queue(selected)}
        >
          <ActionIcon name="add" /> {t("Add to queue")} ({selected.length})
        </Button>
        {share.url && share.filename && (
          <a href={share.url} download={share.filename} rel="noreferrer">
            {t("Download")} {share.filename}
          </a>
        )}
      </div>
    </div>
  );
}
