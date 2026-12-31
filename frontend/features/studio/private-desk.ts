"use client";
import { createContext, useEffect, useRef, useState } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import type { Identity } from "../../lib/types";
import type { LibraryPlayFilters } from "../library/library-filters";
import { validPreset } from "../library/saved-views";

export type Layout = { id: string; name: string; columns: string[]; wide: boolean };
export type Shortcut = { key: string; field: string; value: string };
type Desk = {
  shortcuts?: Shortcut[];
  owner: string;
  team_id: string;
  revision: number;
  layouts: Layout[];
  active: string | null;
  filters: LibraryPlayFilters | null;
  last: string | null;
};
type Patch = Partial<Pick<Desk, "layouts" | "active" | "filters" | "last" | "shortcuts">>;
type Problem = "stale" | "offline" | "read" | "invalid";
type Status = { row?: Desk; busy: boolean; problem?: Problem; dirty?: boolean; saved?: boolean };
function valid(row: Desk, owner: string, team: string) {
  return (
    row &&
    row.owner === owner &&
    row.team_id === team &&
    Number.isInteger(row.revision) &&
    (row.shortcuts === undefined ||
      (Array.isArray(row.shortcuts) &&
        row.shortcuts.length <= 9 &&
        row.shortcuts.every(
          (a) =>
            typeof a?.field === "string" &&
            typeof a.value === "string" &&
            typeof a.key === "string" &&
            /^[1-9]$/.test(a.key),
        ) &&
        new Set(row.shortcuts.map((a) => a.key)).size === row.shortcuts.length)) &&
    Array.isArray(row.layouts) &&
    row.layouts.every(
      (item) =>
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.wide === "boolean" &&
        Array.isArray(item.columns) &&
        item.columns.every((key) => typeof key === "string"),
    ) &&
    (row.active === null || row.layouts.some((item) => item.id === row.active)) &&
    (row.last === null || typeof row.last === "string") &&
    (row.filters === null || validPreset({ id: "current", name: "current", filters: row.filters }))
  );
}
export function usePrivateDesk(api: string, identity: Identity | null) {
  const owner =
    identity?.mode === "accounts" && identity.staff_access?.mode !== "upload"
      ? identity.user_id
      : null;
  const team = identity?.team_id;
  const endpoint = api + "/api/me/desk";
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState<Status>({ busy: false });
  const send = useRef<(patch: Patch) => void>(() => {});
  useEffect(() => {
    if (!owner || !team || !api) {
      setState({ busy: false });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let current: Desk | undefined;
    let queued: Patch = {};
    let sending = false;
    let stopped = false;
    function receive(row: Desk, saved = false) {
      if (!valid(row, owner!, team!)) throw new Error();
      current = row;
      setState({ row, busy: false, saved });
    }
    // Only write changed values. Queue the latest playback event behind manual saves.
    async function drain(retry = false) {
      if (signal.aborted || stopped || sending || !current || !Object.keys(queued).length) return;
      const patch = queued;
      queued = {};
      const manual = Object.keys(patch).some((key) => key !== "last");
      // An interrupted PUT may have committed. Retry must check the revision,
      // even when the viewer has returned to the previously saved play.
      if (!retry && !manual && patch.last === current.last) return;
      sending = true;
      setState({ row: current, busy: true, dirty: manual });
      try {
        const row = await apiJson<Desk>(endpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({ owner, team_id: team, revision: current.revision, ...patch }),
        });
        if (!signal.aborted) receive(row, manual);
      } catch (error) {
        if (!signal.aborted) {
          const problem =
            error instanceof ApiResponseError && error.status === 409
              ? "stale"
              : error instanceof ApiResponseError && error.status < 500
                ? "invalid"
                : "offline";
          queued = { ...patch, ...queued };
          stopped = true;
          setState({ row: current, busy: false, problem, dirty: manual });
        }
      } finally {
        sending = false;
        if (!signal.aborted && !stopped) void drain();
      }
    }
    setState({ busy: true });
    send.current = (patch) => {
      const retry = stopped && !Object.keys(patch).length;
      if (retry) stopped = false;
      queued = { ...queued, ...patch };
      void drain(retry);
    };
    apiJson<Desk>(endpoint, { signal })
      .then((row) => {
        if (signal.aborted) return;
        receive(row);
        void drain();
      })
      .catch(() => {
        if (!signal.aborted) setState({ busy: false, problem: "read" });
      });
    return () => {
      controller.abort();
      send.current = () => {};
    };
  }, [api, owner, team, endpoint, generation, identity?.staff_access?.revision]);
  const row = state.row?.owner === owner && state.row?.team_id === team ? state.row : undefined;
  return {
    row,
    busy: state.busy,
    dirty: !!row && !!state.dirty,
    saved: !!row && !!state.saved,
    problem: state.problem,
    save: (change: Patch) => send.current(change),
    refresh: () => setGeneration((key) => key + 1),
    active: row?.layouts.find((layout) => layout.id === row.active),
  };
}
export type PersonalDesk = ReturnType<typeof usePrivateDesk>;
export const DeskContext = createContext<PersonalDesk | undefined>(undefined);
