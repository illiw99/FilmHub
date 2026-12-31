"use client";
import { useEffect, useRef, useState } from "react";
import { apiFetch, apiJson, ApiResponseError, teamHeaders } from "../../lib/api-client";
import { teachingId } from "./teaching-api";
export type Point = { x: number; y: number };
export type Layer = { color: string; points: Point[] };
export type Cue = { owner: string; revision: number; prompt: string; layers: Layer[] };
export type Frame = {
  id: string;
  film_id: string;
  revision: number;
  time: number;
  playing: boolean;
  layers: Layer[];
};
export type RemoteState = {
  id: string;
  revision: number;
  index: number;
  total: number;
  playing: boolean;
  can_reveal: boolean;
};
export type PresenterState = Frame & {
  item_id: string;
  prompt: string;
  remaining: number;
  controller: boolean;
  layer_count: number;
};
export type Command =
  | "play"
  | "pause"
  | "finished"
  | "previous"
  | "next"
  | "reset"
  | "seek"
  | "reveal"
  | "end";
type Input = { action: Command; command_id: string; expected: number; time?: number };
const request = (data: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

// Only the presenting browser sends this best effort close. End and logout
// also retire the meeting on the server when this page cannot reach it.
export function useClosePresentation(path: string) {
  useEffect(() => {
    let leaving = false,
      mounted = false;
    queueMicrotask(() => {
      mounted = true;
    });
    function close() {
      if (leaving) return;
      leaving = true;
      void fetch(path + "/end", {
        method: "POST",
        headers: teamHeaders(),
        credentials: "include",
        keepalive: true,
      }).catch(() => {});
    }
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      if (mounted) close();
    };
  }, [path]);
}

export function usePresentation<T extends Frame | RemoteState>(path: string, initial?: T) {
  const [state, show] = useState(initial);
  const [failed, fail] = useState(false);
  const [ended, end] = useState(false);
  const [busy, mark] = useState(false);
  const [conflict, warn] = useState(false);
  const sending = useRef(false);
  const attempt = useRef<Input | null>(null);
  const ref = useRef<AbortController | null>(null);
  const receive = (next: T) => {
    if (
      !next?.id ||
      !Number.isInteger(next.revision) ||
      ("index" in next
        ? !Number.isInteger(next.index) || next.index < 0 || next.index >= next.total
        : !next.film_id || !Array.isArray(next.layers) || !Number.isFinite(next.time))
    )
      throw new Error();
    show((old) => (!old || next.revision >= old.revision ? next : old));
    fail(false);
  };
  function issue(cause: unknown) {
    // Command revision conflicts are handled separately. A read conflict
    // means the login has changed team and this view must be retired.
    if (cause instanceof ApiResponseError && [401, 403, 404, 409, 410].includes(cause.status)) {
      end(true);
      show(undefined);
    } else fail(true);
  }
  useEffect(() => {
    if (!path || ended) return;
    const controller = new AbortController();
    ref.current = controller;
    const { signal } = controller;
    let timer: number;
    async function read() {
      if (signal.aborted) return;
      try {
        if (!sending.current) {
          const next = await apiJson<T>(path, { signal }, 4000);
          if (!signal.aborted && !sending.current) receive(next);
        }
      } catch (error) {
        if (!signal.aborted) issue(error);
      }
      if (!signal.aborted) timer = window.setTimeout(read, 600);
    }
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [path, ended]);
  async function command(action: Command, time?: number) {
    const signal = ref.current?.signal;
    if (!state || ended || !signal || signal.aborted || sending.current) return;
    const input =
      action === "end"
        ? { command_id: teachingId(), expected: state.revision, action }
        : (attempt.current ?? { command_id: teachingId(), expected: state.revision, action, time });
    sending.current = true;
    mark(true);
    warn(false);
    try {
      const res = await apiFetch(path + "/commands", { ...request(input), signal }, 5000);
      if (signal.aborted) return;
      if (res.status === 409) {
        warn(true);
        attempt.current = null;
        return;
      }
      if (!res.ok) throw new ApiResponseError(res.status, "");
      if (res.status === 204 || input.action === "end") {
        end(true);
        show(undefined);
      } else receive(await res.json());
      attempt.current = null;
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof ApiResponseError && error.status < 500) {
          if (error.status === 422) warn(true);
          else issue(error);
          attempt.current = null;
        } else attempt.current = input;
      }
    } finally {
      sending.current = false;
      mark(false);
    }
  }
  return { state, failed, ended, busy, conflict, command, retry: attempt.current };
}
