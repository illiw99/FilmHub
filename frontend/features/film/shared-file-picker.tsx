"use client";
import { useMemo, useState } from "react";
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
              {t(selected.length === visible.length ? "Clear selection" : "Select all")}
            </button>
          </div>
          <div className="sharedVideos" role="group" aria-label={t("Shared videos")}>
            {visible.map((file) => (
              <label key={file.fileid}>
                <input
                  type="checkbox"
                  checked={!excluded.has(file.fileid)}
                  disabled={disabled}
                  onChange={(event) => {
                    const next = new Set(excluded);
                    if (event.target.checked) next.delete(file.fileid);
                    else next.add(file.fileid);
                    setExcluded(next);
                  }}
                />
                <span>
                  {file.folders.length > 0 && <small>{file.folders.join(" / ")}</small>}
                  {file.name}
                </span>
                {file.size !== null && <small>{(file.size / 1048576).toFixed(1)} MB</small>}
              </label>
            ))}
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
