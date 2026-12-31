"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../lib/locale";
import PhonePairing from "./phone-pairing";
import StageFilm from "./stage-film";
import {
  useClosePresentation,
  usePresentation,
  type PresenterState,
  type Command,
} from "./presentation";
import type { Board } from "./teaching-api";
type Props = {
  api: string;
  board: Board;
  initial: PresenterState;
  name: (id: string | null) => string;
  leave: (id: string) => void;
};
function duration(seconds: number) {
  const whole = Math.ceil(Math.max(0, seconds));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}
function Timeline({
  time,
  limit,
  seek,
}: {
  time: number;
  limit: number;
  seek: (time: number) => void;
}) {
  const { t } = useLocale();
  const [drag, preview] = useState<number>();
  const dragging = useRef(false);
  return (
    <input
      type="range"
      min={0}
      step={0.05}
      max={limit}
      value={drag ?? time}
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        dragging.current = false;
        preview(undefined);
      }}
      onChange={(event) => {
        const target = event.currentTarget.valueAsNumber;
        if (dragging.current) preview(target);
        else seek(target);
      }}
      onPointerUp={(event) => {
        if (dragging.current) seek(event.currentTarget.valueAsNumber);
        dragging.current = false;
        preview(undefined);
      }}
      aria-label={t("Seek")}
    />
  );
}
export default function Presenter({ api, board, initial, name, leave }: Props) {
  const { t, locale } = useLocale();
  const player = useRef<HTMLVideoElement>(null);
  const path = api + "/api/presentations/" + initial.id;
  useClosePresentation(path);
  const { state, failed, ended, busy, conflict, command, retry } = usePresentation<PresenterState>(
    path,
    initial,
  );
  const [replayItem, playLayers] = useState<string>();
  const replay = !!state && state.item_id === replayItem;
  // A clock refresh may clamp the video to its last frame before the
  // browser dispatches ended. Report that boundary on the next poll too.
  useEffect(() => {
    const node = player.current;
    if (!node || !state?.playing || busy || retry || failed) return;
    if (Number.isFinite(node.duration) && state.time >= node.duration)
      void command("finished", node.duration);
  }, [state, busy, retry, failed]);
  useEffect(() => {
    if (!replay) playLayers(undefined);
  }, [replay, state?.item_id]);

  const last = useRef(initial.item_id);
  const at = board.items.findIndex((i) => i.id === state?.item_id);
  const next = board.items[at + 1];
  useEffect(() => {
    if (state) last.current = state.item_id;
  }, [state?.item_id]);
  useEffect(() => {
    if (!replay || busy || !state || retry || conflict || failed) return;
    if (state.layers.length >= state.layer_count) {
      playLayers(undefined);
      return;
    }
    const timer = setTimeout(() => void command("reveal"), 650);
    return () => clearTimeout(timer);
  }, [replay, busy, retry, conflict, failed, state?.revision]);
  const send = (action: Command, time?: number) => {
    if (busy) return;
    playLayers(undefined);
    void command(action, time);
  };
  if (ended || !state || at < 0)
    return (
      <div className="presenter">
        <p role="status">{t("Presentation ended.")}</p>
        <button className="secondary" type="button" onClick={() => leave(last.current)}>
          {t("Back to playlist")}
        </button>
      </div>
    );
  if (failed)
    return (
      <div className="presenter">
        <p role="alert">{t("Reconnecting…")}</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => send("end")}>
          {t("End presentation")}
        </button>
      </div>
    );
  const nextLayer = state.layers.length < state.layer_count;
  return (
    <section className="presenter">
      <div className="lessonSteps">
        <h3>
          {at + 1} / {board.items.length} · {name(state.film_id)}
        </h3>
        <a href={"/projection#" + state.id} target="_blank" rel="noopener noreferrer">
          {t("Open projection")}
        </a>
        <button type="button" className="secondary" disabled={busy} onClick={() => send("end")}>
          {t("End presentation")}
        </button>
      </div>
      {conflict && (
        <p role="alert">{t("Control changed. Check the current item before trying again.")}</p>
      )}
      {retry && (
        <p role="alert">
          {t("Could not confirm the command.")}
          <button className="secondary" type="button" onClick={() => void command(retry.action)}>
            {t("Retry")}
          </button>
        </p>
      )}
      <div className="cueBody">
        <div>
          <StageFilm
            key={state.item_id}
            api={api}
            film={state.film_id}
            layers={state.layers}
            clock={state}
            player={player}
            onEnd={() => {
              if (state.playing && !busy && !retry) send("finished", player.current?.duration);
            }}
          />
          <fieldset disabled={!!retry} aria-busy={busy}>
            <Timeline
              key={state.item_id}
              time={state.time}
              limit={player.current?.duration || Math.max(state.time, 1)}
              seek={(target) => {
                const limit = player.current?.duration;
                if (limit && Number.isFinite(limit) && target >= limit) send("finished", limit);
                else send("seek", target);
              }}
            />
            <div className="lessonSteps">
              <button
                className="secondary"
                type="button"
                disabled={at === 0}
                onClick={() => send("previous")}
              >
                {t("Previous item")}
              </button>
              <button
                className="primary"
                type="button"
                onClick={() =>
                  state.playing
                    ? send("pause", player.current?.currentTime)
                    : send("play", player.current?.ended ? 0 : player.current?.currentTime)
                }
              >
                {state.playing ? t("Pause") : locale === "de" ? "Wiedergabe" : "Play"}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={!next}
                onClick={() => send("next")}
              >
                {t("Next item")}
              </button>
            </div>
            <div className="lessonSteps">
              <button
                className="primary"
                type="button"
                disabled={!nextLayer || replay}
                onClick={() => send("reveal")}
              >
                {t("Reveal next layer")}
              </button>
              <span>
                {state.layers.length} / {state.layer_count}
              </span>
              <button
                className="secondary"
                type="button"
                disabled={!state.layer_count || busy}
                onClick={() => {
                  void command("reset");
                  playLayers(state.item_id);
                }}
              >
                {t("Replay layers")}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={!state.layers.length && !replay}
                onClick={() => send("reset")}
              >
                {t("Reset layers")}
              </button>
            </div>
          </fieldset>
        </div>
        <aside>
          <h3>{t("Private prompt")}</h3>
          <p>{state.prompt || "—"}</p>
          <h3>{t("Up next")}</h3>
          <p>{next ? name(next.source) : "—"}</p>
          <h3>{t("Time remaining")}</h3>
          <strong>{duration(state.remaining)}</strong>
          <PhonePairing path={path} id={state.id} controller={state.controller} />
        </aside>
      </div>
    </section>
  );
}
