import { apiJson, ApiResponseError, apiFetch } from "../../lib/api-client";
export type CollectionKind = "playlist" | "collection";
export type Occurrence = { id: string; source: string | null };
export type Board = {
  id: string;
  kind: CollectionKind;
  name: string;
  revision: number;
  items: Occurrence[];
};

// A local HTTP test client may have Web Crypto without randomUUID.
export function teachingId() {
  if (typeof globalThis.crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (x, index) => ([4, 6, 8, 10].includes(index) ? "-" : "") + x.toString(16).padStart(2, "0"),
  ).join("");
}

export function newBoard(kind: CollectionKind, name: string): Board {
  return { kind, id: teachingId(), revision: 0, items: [], name: name.trim() };
}
export const endpoint = (api: string) => api + "/api/teaching";

function validBoard(row: Board) {
  return (
    typeof row?.id === "string" &&
    typeof row.name === "string" &&
    Number.isInteger(row.revision) &&
    (row.kind === "collection" || row.kind === "playlist") &&
    Array.isArray(row.items) &&
    row.items.every(
      (i) => typeof i.id === "string" && (i.source === null || typeof i.source === "string"),
    )
  );
}
export async function readBoards(api: string, signal: AbortSignal) {
  const result = await apiJson<Board[]>(endpoint(api), { signal });
  if (!Array.isArray(result) || !result.every(validBoard)) throw new Error();
  return result;
}
export async function writeBoard(api: string, board: Board, remove: boolean, signal: AbortSignal) {
  const url = endpoint(api) + "/" + encodeURIComponent(board.id);
  if (remove) {
    const result = await apiFetch(url + "?revision=" + board.revision, {
      method: "DELETE",
      signal,
    });
    if (result.status !== 204) throw new ApiResponseError(result.status, "");
    return null;
  }
  // Retry sends the identical occurrence IDs and revision. The API recognizes a lost response.
  const result = await apiJson<Board>(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(board),
    signal,
  });
  if (!validBoard(result) || result.id !== board.id) throw new Error();
  return result;
}
