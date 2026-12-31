"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import "./frame-controls.css";

type Table = { times: number[]; duration: number };
type Props = {
  api: string;
  film: string;
  preview: boolean;
  video: RefObject<HTMLVideoElement | null>;
  seek: (seconds: number) => void;
  paused: boolean;
  duration: number;
  time: number;
};

// Times come from the selected file's display timestamps. A quarter-second
// shortcut is a time seek and deliberately does not use this index.
function locate(times: number[], seconds: number) {
  let left = 0,
    right = times.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (times[mid] <= seconds + 0.000001) left = mid + 1;
    else right = mid;
  }
  return Math.max(0, left - 1);
}
function validated(table: Table, duration: number) {
  if (
    !Array.isArray(table?.times) ||
    !table.times.length ||
    !Number.isFinite(table.duration) ||
    Math.abs(table.duration - duration) > 0.05
  )
    return false;
  return table.times.every(
    (time, k, all) =>
      Number.isFinite(time) && time >= 0 && time < duration && (!k || time > all[k - 1]),
  );
}
const unavailable = "Exact frame timing is unavailable for this video.";
export default function FrameControls({
  api,
  film,
  preview,
  video,
  seek,
  paused,
  duration,
  time,
}: Props) {
  const { t } = useLocale();
  const [table, assign] = useState<Table>();
  const [problem, warn] = useState<TranslationKey>();
  const [version, refresh] = useState(0);
  const [pending, wait] = useState<number>();
  const destination = useRef<number | undefined>(undefined);
  const path =
    api +
    "/api/films/" +
    encodeURIComponent(film) +
    "/frames?source=" +
    (preview ? "preview" : "playback");
  useEffect(() => {
    const player = video.current;
    if (!duration || !player) return;
    if (typeof player.requestVideoFrameCallback !== "function") {
      warn(unavailable);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    warn(undefined);
    destination.current = undefined;
    wait(undefined);
    assign(undefined);
    apiJson<Table>(path, { signal })
      .then((value) => {
        if (signal.aborted) return;
        if (!validated(value, duration)) {
          warn(unavailable);
          return;
        }
        assign(value);
      })
      .catch(() => {
        if (!signal.aborted) warn(unavailable);
      });
    return () => controller.abort();
  }, [duration, path, version, video]);
  useEffect(() => {
    const player = video.current;
    if (!table || !player) return;
    let frame = 0;
    const decoded: VideoFrameRequestCallback = (_now, meta) => {
      const target = destination.current;
      if (target !== undefined && Math.abs(meta.mediaTime - table.times[target]) <= 0.00001) {
        destination.current = undefined;
        wait(undefined);
      }
      frame = player.requestVideoFrameCallback(decoded);
    };
    frame = player.requestVideoFrameCallback(decoded);
    function reset() {
      destination.current = undefined;
      wait(undefined);
    }
    player.addEventListener("play", reset);
    return () => {
      player.cancelVideoFrameCallback(frame);
      player.removeEventListener("play", reset);
    };
  }, [video, table]);
  useEffect(() => {
    if (pending === undefined) return;
    const timer = setTimeout(() => {
      if (destination.current === pending) {
        destination.current = undefined;
        wait(undefined);
        warn("Could not verify the decoded frame.");
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [pending]);
  const index = table ? locate(table.times, time) : 0;
  function step(offset: number) {
    const player = video.current;
    if (!player || !table || !player.paused || player.seeking || destination.current !== undefined)
      return;
    const position = locate(table.times, player.currentTime);
    const target = position + offset;
    if (target < 0 || target >= table.times.length) return;
    const start = table.times[target];
    const end = table.times[target + 1] ?? duration;
    // Seek inside the frame to avoid rounding to its predecessor. The browser
    // must confirm the requested timestamp before we report a successful step.
    destination.current = target;
    wait(target);
    seek(start + Math.min(0.0001, (end - start) / 4));
  }
  return (
    <div className="frameSteps" role="group" aria-label={t("Frame stepping")}>
      {problem ? (
        <p role="alert">
          {t(problem)}{" "}
          <button type="button" className="secondary" onClick={() => refresh((old) => old + 1)}>
            {t("Retry")}
          </button>
        </p>
      ) : !table ? (
        <span role="status">{t("Loading…")}</span>
      ) : !paused ? (
        <button type="button" className="secondary" onClick={() => video.current?.pause()}>
          {t("Pause to step through frames")}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="secondary"
            disabled={pending !== undefined || index <= 0}
            onClick={() => step(-1)}
            aria-label={t("Previous frame")}
            title={t("Previous frame")}
          >
            ◀
          </button>
          <output aria-live="polite">
            {pending !== undefined
              ? t("Loading…")
              : t("Frame") +
                " " +
                (index + 1) +
                " / " +
                table.times.length +
                " · " +
                table.times[index].toFixed(3) +
                " s"}
          </output>
          <button
            type="button"
            className="secondary"
            disabled={pending !== undefined || index >= table.times.length - 1}
            onClick={() => step(1)}
            aria-label={t("Next frame")}
            title={t("Next frame")}
          >
            ▶
          </button>
        </>
      )}
    </div>
  );
}
