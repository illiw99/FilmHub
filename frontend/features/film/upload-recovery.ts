import type { RemoteVideo } from "./shared-file-picker";

export type Source = File | RemoteVideo;
export type PendingFile = {
  name: string;
  size: number | null;
  modified?: number;
  remote?: { share: string; fileid: string };
};

export function uploadStorageKey(owner: string, gameId: string) {
  return "filmhub:uploads:v1:" + JSON.stringify([owner, gameId]);
}

export function describeFile(file: Source): PendingFile {
  const { name, size } = file;
  return file instanceof File
    ? { name, size, modified: file.lastModified }
    : { name, size, remote: { share: file.share, fileid: file.fileid } };
}

// Neither filenames nor provider IDs alone identify a file. Some pCloud
// single-file links even use the literal "single" instead of a numeric ID.
export async function shareFingerprint(link: string) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(link));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  } catch {
    // No Web Crypto: allow the import, but do not save an ambiguous remote entry.
    return "";
  }
}

export function readPending(key: string): PendingFile[] {
  try {
    const files = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(files)) return [];
    return files
      .filter(
        (file) =>
          typeof file?.name === "string" &&
          file.name.length > 0 &&
          file.name.length <= 1024 &&
          (file.size === null || (Number.isSafeInteger(file.size) && file.size >= 0)) &&
          (file.remote
            ? typeof file.remote.share === "string" &&
              /^[a-f0-9]{64}$/.test(file.remote.share) &&
              typeof file.remote.fileid === "string" &&
              /^(single|[0-9]{1,20})$/.test(file.remote.fileid)
            : file.size !== null && Number.isSafeInteger(file.modified)),
      )
      .map(({ name, size, remote, modified }: PendingFile) =>
        remote
          ? { name, size, remote: { share: remote.share, fileid: remote.fileid } }
          : { name, size, modified },
      );
  } catch {
    return [];
  }
}

export function savePending(key: string, files: PendingFile[]) {
  try {
    if (files.some((file) => file.remote && !file.remote.share)) {
      sessionStorage.removeItem(key);
      return false;
    }
    if (!files.length) sessionStorage.removeItem(key);
    else {
      // Explicit allowlist: never serialize the queue, File, error or access closure.
      const pending = files.map(({ name, size, modified, remote }) => ({
        name,
        size,
        modified,
        remote: remote && { share: remote.share, fileid: remote.fileid },
      }));
      sessionStorage.setItem(key, JSON.stringify(pending));
    }
    return true;
  } catch {
    // Don't restore stale entries if the new list exceeds the tab's quota.
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage may be completely disabled. Uploads still work in memory.
    }
    return false;
  }
}

// Only reattach missing entries, in their saved order. An entire original
// folder may be reselected, including files already finished or never queued.
export function matchSources(files: Source[]) {
  const key = ({ name, size, modified, remote }: PendingFile) =>
    JSON.stringify([name, size, modified, remote?.share, remote?.fileid]);
  const candidates = new Map<string, Source[]>();
  for (const file of files) {
    const id = key(describeFile(file));
    const bucket = candidates.get(id) ?? [];
    bucket.push(file);
    candidates.set(id, bucket);
  }
  return (pending: PendingFile) => candidates.get(key(pending))?.shift();
}
