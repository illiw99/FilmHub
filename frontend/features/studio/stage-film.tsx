"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useLocale } from "../../lib/locale";
import type { Frame, Layer, Point } from "./presentation";

type Props = {
  api: string;
  film: string;
  layers: Layer[];
  clock?: Frame;
  onEnd?: () => void;
  onMetadata?: (player: HTMLVideoElement) => void;
  draw?: { color: string; append: (layer: Layer) => void };
  player: RefObject<HTMLVideoElement | null>;
};
export default function StageFilm({
  api,
  film,
  layers,
  clock,
  onEnd,
  onMetadata,
  draw,
  player,
}: Props) {
  const { t } = useLocale();
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [draft, setDraft] = useState<Layer>();
  const pointer = useRef<number>(null);
  useEffect(() => {
    if (!clock || !size) return;
    const node = player.current;
    if (!node || failed) return;
    let active = true;
    const time = Math.max(0, Math.min(node.duration, clock.time));
    const ended = Number.isFinite(node.duration) && time >= node.duration;
    if (Math.abs(node.currentTime - time) > (clock.playing && !ended ? 0.35 : 0.035))
      node.currentTime = time;
    if (!clock.playing || ended) {
      node.pause();
      setBlocked(false);
    } else if (node.paused && !blocked) {
      void node.play().catch((error) => {
        if (active && error.name !== "AbortError") setBlocked(true);
      });
    }
    return () => {
      active = false;
    };
  }, [clock, player, size, blocked, failed]);
  function point(event: React.PointerEvent<SVGSVGElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    return {
      x: clamp((event.clientX - rect.x) / rect.width),
      y: clamp((event.clientY - rect.y) / rect.height),
    };
  }
  if (failed)
    return (
      <div role="alert" className="lessonSteps">
        {t("Source unavailable")}
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setSize(undefined);
            setFailed(false);
            setBlocked(false);
            retry((value) => value + 1);
          }}
        >
          {t("Retry")}
        </button>
      </div>
    );
  const ratio = size ? size.width / size.height : 16 / 9;
  return (
    <div className="presentationFrame" style={{ "--ratio": ratio } as React.CSSProperties}>
      <video
        key={attempt}
        ref={player}
        src={api + "/api/films/" + encodeURIComponent(film) + "/video"}
        preload="auto"
        muted
        playsInline
        controls={!clock && !draw}
        crossOrigin="use-credentials"
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          onMetadata?.(el);
          setSize({ width: el.videoWidth, height: el.videoHeight });
        }}
        onError={() => setFailed(true)}
        onEnded={onEnd}
      />
      <svg
        className="lessonOverlay"
        data-drawing={!!draw}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true"
        onPointerDown={(e) => {
          if (!draw || !size || !e.isPrimary || e.button !== 0) return;
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDraft({ color: draw.color, points: [point(e)] });
        }}
        onPointerMove={(e) => {
          if (!draw || !draft || e.pointerId !== pointer.current || draft.points.length >= 249)
            return;
          const p = point(e);
          setDraft((prev) => (prev ? { ...prev, points: [...prev.points, p] } : prev));
        }}
        onPointerCancel={() => {
          pointer.current = null;
          setDraft(undefined);
        }}
        onPointerUp={(e) => {
          if (!draw || !draft || e.pointerId !== pointer.current) return;
          const finish = point(e);
          draw.append({ ...draft, points: [...draft.points, finish] });
          pointer.current = null;
          setDraft(undefined);
        }}
      >
        {[...layers, ...(draw && draft ? [draft] : [])].map((layer, index) => (
          <polyline
            key={index}
            pathLength="1"
            className={index < layers.length && clock ? "revealLayer" : undefined}
            stroke={layer.color}
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            points={layer.points.map((p) => p.x * 1000 + "," + p.y * 1000).join(" ")}
          />
        ))}
      </svg>
      {blocked && (
        <button
          type="button"
          className="unlockFilm"
          onClick={() => {
            void player.current
              ?.play()
              .then(() => setBlocked(false))
              .catch(() => setBlocked(true));
          }}
        >
          {t("Tap to start playback")}
        </button>
      )}
    </div>
  );
}
