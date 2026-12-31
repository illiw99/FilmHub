"use client";

import { useEffect, useRef, useState } from "react";
import { normalizeApiUrl } from "../../lib/api-url";
import { apiJson, bindTeam } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import { usePresentation, type RemoteState } from "../../features/studio/presentation";
import "./remote.css";

type Session = { path: string; initial: RemoteState };
export default function Remote() {
  const { t, locale } = useLocale();
  const [session, start] = useState<Session>();
  const [failed, fail] = useState(false);
  const fragment = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function connect() {
      const params = fragment.current ?? new URLSearchParams(location.hash.slice(1));
      fragment.current = params;
      const id = params.get("id"),
        team = params.get("team"),
        challenge = params.get("challenge");
      const clean = new URLSearchParams();
      if (id && team) {
        clean.set("id", id);
        clean.set("team", team);
      }
      history.replaceState(history.state, "", "/remote#" + clean.toString());
      if (
        !id ||
        !team ||
        !/^[a-zA-Z0-9_-]{20,128}$/.test(id) ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(team)
      )
        throw new Error();
      const config = await fetch("/config", { cache: "no-store", signal });
      if (!config.ok) throw new Error();
      const { apiUrl } = await config.json();
      if (signal.aborted) return;
      const api = normalizeApiUrl(apiUrl, location.hostname, location.origin);
      const path = api + "/api/remote/" + id;
      bindTeam(team);
      let initial: RemoteState;
      if (challenge) {
        if (!/^[a-zA-Z0-9_-]{32,128}$/.test(challenge)) throw new Error();
        params.delete("challenge");
        try {
          initial = await apiJson<RemoteState>(
            path + "/pair",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ challenge }),
              signal,
            },
            5000,
          );
        } catch (error) {
          if (signal.aborted) throw error;
          // An interrupted response may have paired this exact login.
          initial = await apiJson<RemoteState>(path, { signal }, 5000);
        }
      } else initial = await apiJson<RemoteState>(path, { signal }, 5000);
      if (!signal.aborted) start({ path, initial });
    }
    // Opening a second scan in this tab is a hash-only navigation.
    // Reset the old login-bound controller before claiming the new code.
    const rescan = () => location.reload();
    const disconnect = () => {
      controller.abort();
      start(undefined);
      fail(true);
    };
    window.addEventListener("hashchange", rescan);
    window.addEventListener("filmhub-team-changed", disconnect);
    window.addEventListener("filmhub-session-expired", disconnect);
    void connect().catch(() => {
      if (!signal.aborted) fail(true);
    });
    return () => {
      controller.abort();
      bindTeam();
      window.removeEventListener("hashchange", rescan);
      window.removeEventListener("filmhub-team-changed", disconnect);
      window.removeEventListener("filmhub-session-expired", disconnect);
    };
  }, []);
  return (
    <main className="phoneRemote">
      <article lang={locale}>
        <h1>Film Hub · {t("Phone remote")}</h1>
        {session ? (
          <Controls {...session} />
        ) : failed ? (
          <Unavailable />
        ) : (
          <p role="status">{t("Connecting…")}</p>
        )}
      </article>
    </main>
  );
}
function Unavailable() {
  const { t } = useLocale();
  return (
    <>
      <p role="status">
        {t(
          "No active connection. Sign in with the presenter account, select the same team and scan a new code.",
        )}
      </p>
      <a href="/">{t("Open Film Hub")}</a>
    </>
  );
}
function Controls({ path, initial }: Session) {
  const { t, locale } = useLocale();
  const { state, failed, ended, busy, conflict, command, retry } = usePresentation(path, initial);
  if (ended || !state) return <Unavailable />;
  return (
    <>
      <p role="status">
        {failed ? t("Reconnecting…") : t("This phone controls the presentation.")}
      </p>
      <h2>
        {state.index + 1} / {state.total}
      </h2>
      {conflict && (
        <p role="alert">{t("Control changed. Check the current item before trying again.")}</p>
      )}
      {retry && (
        <p role="alert">
          {t("Could not confirm the command.")}
          <button
            type="button"
            disabled={busy || failed}
            onClick={() => void command(retry.action)}
          >
            {t("Retry")}
          </button>
        </p>
      )}
      <fieldset aria-busy={busy} disabled={failed || !!retry}>
        <button type="button" disabled={!state.index} onClick={() => void command("previous")}>
          {t("Previous item")}
        </button>
        <button
          type="button"
          disabled={state.index >= state.total - 1}
          onClick={() => void command("next")}
        >
          {t("Next item")}
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => void command(state.playing ? "pause" : "play")}
        >
          {state.playing ? t("Pause") : locale === "de" ? "Wiedergabe" : "Play"}
        </button>
        <button type="button" disabled={!state.can_reveal} onClick={() => void command("reveal")}>
          {t("Reveal next layer")}
        </button>
      </fieldset>
    </>
  );
}
