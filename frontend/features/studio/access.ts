"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { apiFetch, apiJson, ApiResponseError } from "../../lib/api-client";
import { validIdentity } from "../../lib/library-response";
import type { Film, Identity } from "../../lib/types";
import { useLocale } from "../../lib/locale";

export function accessKey(user: Identity) {
  return JSON.stringify([
    user.user_id,
    user.team_id,
    user.role,
    user.is_maintainer,
    user.can_edit_stats,
    user.staff_access,
  ]);
}
// The existing room teardown clears players, unsaved editors, filters and account state together.
export function useAccessChanges(
  api: string,
  identity: Identity | null,
  leave: () => void,
  onWorkspace: (workspace: Identity["workspace"]) => void,
) {
  const current = useEffectEvent((next?: Identity) => {
    if (identity && (!next || accessKey(identity) !== accessKey(next))) leave();
    else if (
      identity &&
      next &&
      (next.workspace?.revision ?? 0) > (identity.workspace?.revision ?? 0)
    )
      onWorkspace(next.workspace);
  });
  useEffect(() => {
    if (!api || identity?.mode !== "accounts" || !identity.user_id) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || controller.signal.aborted || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const next = await apiJson<Identity>(api + "/api/me", { signal: controller.signal });
        if (!controller.signal.aborted && validIdentity(next)) current(next);
      } catch (error) {
        // A missing active team cannot be resolved by another fetch with the old
        // tab header. A network fault, in contrast, must preserve unsaved drafts.
        if (!controller.signal.aborted && error instanceof ApiResponseError && error.status === 409)
          current();
      } finally {
        pending = false;
      }
    }
    const timer = setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("filmhub-access-changed", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("filmhub-access-changed", refresh);
    };
  }, [api, identity?.user_id, identity?.mode, identity?.team_id]);
}

export function useExportCheck(api: string) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [api],
  );
  async function run(films: Film[], download: () => void, gameIds: string[] = []) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const response = await apiFetch(api + "/api/exports/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          film_ids: [...new Set(films.map((film) => film.id))],
          game_ids: gameIds,
        }),
        signal: controller.signal,
      });
      if (response.status !== 204) throw new Error();
      if (!controller.signal.aborted) download();
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        window.dispatchEvent(new Event("filmhub-access-changed"));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return {
    run,
    busy,
    error: failed ? t("Could not verify film access. Refresh before exporting.") : "",
  };
}
