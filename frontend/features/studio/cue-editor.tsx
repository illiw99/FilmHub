"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../lib/locale";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import StageFilm from "./stage-film";
import type { Cue, Layer } from "./presentation";

type Props = {
  api: string;
  board: string;
  item: string;
  film: string;
  name: string;
  leave: () => void;
};
function denied(error: unknown) {
  return (
    error instanceof ApiResponseError &&
    ([401, 403, 404, 410].includes(error.status) ||
      (error.status === 409 &&
        ["Coach account changed.", "Active team changed. Reload Film Hub."].includes(
          error.message,
        )))
  );
}
async function loadCue(url: string, signal: AbortSignal) {
  const value = await apiJson<Cue>(url, { signal }, 4000);
  if (
    !value?.owner ||
    !Number.isInteger(value.revision) ||
    !Array.isArray(value.layers) ||
    typeof value.prompt !== "string"
  )
    throw new Error();
  return value;
}
export default function CueEditor({ api, board, item, film, name, leave }: Props) {
  const { t } = useLocale();
  const url = api + "/api/teaching/" + board + "/items/" + item + "/cue";
  const [saved, store] = useState<Cue>();
  const [draft, setDraft] = useState<Cue>();
  const [generation, refresh] = useState(0);
  const [drawing, toggle] = useState(false);
  const [color, setColor] = useState("#ffdf38");
  const [status, notify] = useState<"loading" | "failed" | "ready" | "saving" | "stale" | "saved">(
    "loading",
  );
  const [confirm, ask] = useState(false);
  const [access, verify] = useState<"ready" | "checking" | "retry" | "denied">("ready");
  const video = useRef<HTMLVideoElement>(null);
  // Keep the frame under the coach's drawing in this editor only. A retry
  // may start while the player is already hidden, so retain the last position.
  const frame = useRef<{ owner: string; url: string; film: string; time: number } | null>(null);
  const dirty = draft !== saved;
  function revoke() {
    frame.current = null;
    store(undefined);
    setDraft(undefined);
    ask(false);
    toggle(false);
    notify("ready");
    verify("denied");
  }
  useEffect(() => {
    const controller = new AbortController();
    notify("loading");
    loadCue(url, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        store(value);
        setDraft(value);
        notify("ready");
        toggle(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (denied(error)) revoke();
        else notify("failed");
      });
    return () => controller.abort();
  }, [url, generation]);
  // The cue has its own authorization and revision. A catalog outage cannot
  // discard a draft. A failed cue check conceals it until access is confirmed.
  useEffect(() => {
    if (!saved || status === "loading" || status === "saving") return;
    const request = () => {
      if (document.hidden) return;
      const player = video.current;
      if (player && player.readyState >= 1 && Number.isFinite(player.currentTime)) {
        player.pause();
        frame.current = { owner: saved.owner, url, film, time: player.currentTime };
      }
      verify("checking");
    };
    window.addEventListener("focus", request);
    document.addEventListener("visibilitychange", request);
    const controller = new AbortController();
    const { signal } = controller;
    if (access === "checking") {
      loadCue(url, signal)
        .then((value) => {
          if (signal.aborted) return;
          if (value.owner !== saved.owner) return revoke();
          if (value.revision !== saved.revision) {
            if (dirty) notify("stale");
            else {
              store(value);
              setDraft(value);
              notify("ready");
            }
          }
          verify("ready");
        })
        .catch((error) => {
          if (signal.aborted) return;
          if (denied(error)) revoke();
          else verify("retry");
        });
    }
    return () => {
      controller.abort();
      window.removeEventListener("focus", request);
      document.removeEventListener("visibilitychange", request);
    };
  }, [url, film, access, saved, dirty, status]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const back = () => ask(true);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("popstate", back);
    };
  }, [dirty]);
  async function save() {
    if (!draft || !dirty) return;
    ask(false);
    notify("saving");
    try {
      const result = await apiJson<Cue>(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      setDraft(result);
      store(result);
      notify("saved");
    } catch (error) {
      if (denied(error)) revoke();
      else notify(error instanceof ApiResponseError && error.status === 409 ? "stale" : "failed");
    }
  }
  function edit(value: Partial<Cue>) {
    if (!draft || status === "stale" || status === "saving" || status === "loading") return;
    notify("ready");
    setDraft({ ...draft, ...value });
  }
  const layers = draft?.layers ?? [];
  function append(layer: Layer) {
    if (layers.length >= 20) return;
    edit({ layers: [...layers, layer] });
    if (layers.length >= 19) toggle(false);
  }
  return (
    <div className="cueEditor" data-dirty={dirty}>
      {access === "ready" && <h3>{name}</h3>}
      {access === "denied" && <p role="alert">{t("Source unavailable")}</p>}
      {access === "checking" && <p role="status">{t("Loading…")}</p>}
      {access === "retry" && (
        <div className="notice error" role="alert">
          {t("Could not access teaching notes.")}
          <button type="button" className="secondary" onClick={() => verify("checking")}>
            {t("Retry")}
          </button>
        </div>
      )}
      {access === "ready" &&
        (status === "loading" ? (
          <p role="status">{t("Loading…")}</p>
        ) : status === "saved" ? (
          <p role="status">{t("Changes saved.")}</p>
        ) : null)}
      {access === "ready" && (status === "stale" || status === "failed") && (
        <div className="notice error" role="alert">
          {t(
            status === "stale"
              ? "A newer version is available. Refresh to discard this draft."
              : "Could not access teaching notes.",
          )}
          {(!draft || status === "stale") && (
            <button type="button" className="secondary" onClick={() => refresh((g) => g + 1)}>
              {t("Refresh")}
            </button>
          )}
        </div>
      )}
      {draft && access === "ready" && (
        <div className="cueBody">
          <StageFilm
            api={api}
            film={film}
            layers={layers}
            player={video}
            onMetadata={(player) => {
              const prior = frame.current;
              if (
                prior &&
                prior.owner === draft.owner &&
                prior.url === url &&
                prior.film === film
              ) {
                player.currentTime = Math.min(prior.time, player.duration);
              }
            }}
            draw={drawing ? { color, append } : undefined}
          />
          <fieldset disabled={status === "loading" || status === "saving" || status === "stale"}>
            <label>
              {t("Private prompt")}
              <textarea
                value={draft.prompt}
                maxLength={2000}
                rows={4}
                onChange={(event) => edit({ prompt: event.target.value })}
              />
            </label>
            <div className="lessonSteps">
              <button
                type="button"
                className="secondary"
                aria-pressed={drawing}
                disabled={layers.length >= 20}
                onClick={() => {
                  video.current?.pause();
                  toggle(!drawing);
                }}
              >
                {t(drawing ? "Finish drawing" : "Draw a layer")}
              </button>
              <input
                type="color"
                aria-label={t("Drawing color")}
                value={color}
                onChange={(event) => setColor(event.target.value)}
              />
              <button
                type="button"
                className="secondary"
                disabled={!layers.length}
                onClick={() => edit({ layers: layers.slice(0, -1) })}
              >
                {t("Undo layer")}
              </button>
            </div>
            <p>
              {t("Layers")} · {layers.length} / 20
            </p>
            <small>
              {t("Each stroke is a separate step for this item. Your prompt stays private.")}
            </small>
            <button type="button" className="primary" disabled={!dirty} onClick={() => void save()}>
              {t("Save teaching notes")}
            </button>
          </fieldset>
        </div>
      )}
      <div className="lessonSteps">
        {confirm ? (
          <>
            <span>{t("Discard unsaved notes?")}</span>
            <button
              type="button"
              className="secondary"
              data-close-editor
              onClick={() => ask(false)}
            >
              {t("Cancel")}
            </button>
            <button type="button" className="primary" onClick={leave}>
              {t("Discard")}
            </button>
          </>
        ) : (
          <button
            data-close-editor
            type="button"
            className="secondary"
            disabled={status === "saving"}
            onClick={() => (dirty ? ask(true) : leave())}
          >
            {t("Back to playlist")}
          </button>
        )}
      </div>
    </div>
  );
}
