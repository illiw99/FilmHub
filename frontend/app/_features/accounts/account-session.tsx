"use client";

import { useEffect } from "react";
import { apiFetch } from "../../_shared/api-client";
import { normalizeApiUrl } from "../../_shared/api-url";

const CHANNEL = "filmhub-account-session";

export default function AccountSession() {
  useEffect(() => {
    let active = true;
    let api = "";
    let authenticated = false;
    let lastRenewal = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let channel: BroadcastChannel | undefined;

    function expire() {
      if (!active || !authenticated) return;
      authenticated = false;
      window.dispatchEvent(new Event("filmhub-session-expired"));
      try {
        channel?.postMessage("expired");
        localStorage.setItem(CHANNEL, String(Date.now()));
      } catch {
        // Storage may be unavailable; this tab still receives the event.
      }
    }

    try {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (event) => {
        if (event.data === "expired") expire();
      };
    } catch {
      // The localStorage event below covers browsers without BroadcastChannel.
    }

    function onStorage(event: StorageEvent) {
      if (event.key === CHANNEL && authenticated) expire();
    }

    async function checkSession() {
      if (!active || !api) return;
      try {
        const response = await apiFetch(`${api}/auth/session`);
        if (!response.ok) return;
        const session = await response.json();
        if (session.mode !== "accounts") return;
        if (session.authenticated) authenticated = true;
        else expire();
      } catch {
        // A temporary network error does not end a server-side session.
      }
    }

    async function renewFromActivity() {
      if (!active || !authenticated || !api || document.visibilityState !== "visible") return;
      const current = Date.now();
      if (current - lastRenewal < 60_000) return;
      lastRenewal = current;
      try {
        const response = await apiFetch(`${api}/auth/activity`, { method: "POST" });
        if (response.status === 401) expire();
      } catch {
        // Retry on a later interaction; only the backend decides expiry.
      }
    }

    const userActivity = () => void renewFromActivity();
    const videoActivity = (event: Event) => {
      if (event.target instanceof HTMLVideoElement && !event.target.paused) userActivity();
    };

    window.addEventListener("storage", onStorage);
    for (const event of ["pointerdown", "keydown", "touchstart", "wheel"])
      window.addEventListener(event, userActivity, { passive: true });
    document.addEventListener("timeupdate", videoActivity, true);

    function retryBootstrap() {
      if (active && retryTimer === undefined)
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          void bootstrap();
        }, 5_000);
    }

    async function bootstrap() {
      if (!active) return;
      try {
        const configResponse = await fetch("/config", { cache: "no-store" });
        if (!configResponse.ok) throw new Error("Could not load API configuration.");
        const configuration = await configResponse.json();
        if (!active) return;
        api = normalizeApiUrl(configuration.apiUrl, location.hostname, location.origin);
        const status = await apiFetch(`${api}/auth/session`);
        if (!status.ok) throw new Error("Could not check account session mode.");
        const session = await status.json();
        if (session.mode !== "accounts") return;
        if (!active) return;
        authenticated = Boolean(session.authenticated);
        if (active) timer = setInterval(() => void checkSession(), 30_000);
      } catch {
        // Retry transient config/API failures; the app bootstrap reports its own errors.
        api = "";
        retryBootstrap();
      }
    }

    void bootstrap();

    return () => {
      active = false;
      if (timer) clearInterval(timer);
      if (retryTimer) clearTimeout(retryTimer);
      channel?.close();
      window.removeEventListener("storage", onStorage);
      for (const event of ["pointerdown", "keydown", "touchstart", "wheel"])
        window.removeEventListener(event, userActivity);
      document.removeEventListener("timeupdate", videoActivity, true);
    };
  }, []);

  return null;
}
