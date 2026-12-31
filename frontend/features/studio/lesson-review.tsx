"use client";
import LessonQuiz from "./lesson-quiz";
import { useEffect, useRef, useState } from "react";
import type { Film } from "../../lib/types";
import { useLocale } from "../../lib/locale";
import { gameOrder } from "../library/session-labels";
import type { Board } from "./teaching-api";

type ReviewProps = {
  api: string;
  films: Film[];
  current: Board;
  at: number;
  select: (id: string) => void;
  name: (id: string | null) => string;
  teacher: boolean;
  checking: boolean;
  onMediaError: () => void;
};
type Playback = { occurrence: string; context?: string; failed?: string; time?: number };
export default function LessonReview({
  api,
  films,
  current,
  at,
  select,
  name,
  teacher,
  checking,
  onMediaError,
}: ReviewProps) {
  const { t } = useLocale();
  const video = useRef<HTMLVideoElement>(null);
  // Keep the keyboard controls mounted. Only the player and its playback
  // state start anew for each occurrence, including consecutive repeats.
  const { id: occurrence, source: filmId } = current.items[at];
  const [playback, setPlayback] = useState<Playback>({ occurrence });
  const state = playback.occurrence === occurrence ? playback : { occurrence };
  const { context, failed, time = 0 } = state;
  const original = films.find((f) => f.id === filmId);
  const sequence = original?.game_id
    ? films.filter((f) => f.game_id === original.game_id).sort(gameOrder)
    : [];
  const source = context ? sequence.find((f) => f.id === context) : original;
  const resume = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    // Hide and pause the cached player until both the reference and the
    // current library are confirmed. Resume only the same authorized stream.
    const player = video.current;
    if (checking) {
      if (player && !player.paused) {
        resume.current = player;
        player.pause();
      }
    } else {
      if (player && player === resume.current) void player.play().catch(() => {});
      resume.current = null;
    }
  }, [checking]);
  // A subsequently restored item can play again. A permanently broken stream
  // that still appears in the library should not trigger a retry loop.
  useEffect(() => {
    if (playback.occurrence !== occurrence) setPlayback({ occurrence });
    else if (!source && playback.failed) setPlayback({ ...playback, failed: undefined });
  }, [occurrence, playback, source]);
  const sources = context ? sequence : current.items;
  const index = context ? sequence.findIndex((f) => f.id === context) : at;
  function step(offset: number) {
    const item = sources[index + offset];
    if (!item) return;
    if (context) setPlayback({ ...state, context: item.id });
    else select(item.id);
  }
  function toggleContext() {
    if (context) setPlayback({ ...state, context: undefined });
    else if (original) {
      setPlayback({ ...state, context: original.id, time: video.current?.currentTime ?? 0 });
    }
  }
  return (
    <div className="lessonReview">
      <h3>{name(source?.id ?? null)}</h3>
      {source && ["ready", "original"].includes(source.status) && failed !== source.id ? (
        <video
          ref={video}
          key={occurrence + (context ? "sequence" : "lesson") + source.id}
          aria-label={t("Lesson clip")}
          controls
          playsInline
          preload="metadata"
          crossOrigin="use-credentials"
          src={api + "/api/films/" + encodeURIComponent(source.id) + "/video"}
          onLoadedMetadata={(event) => {
            if (!context && time > 0)
              event.currentTarget.currentTime = Math.min(event.currentTarget.duration, time);
          }}
          onError={(event) => {
            if (event.currentTarget !== video.current) return;
            setPlayback({ ...state, failed: source.id });
            onMediaError();
          }}
        />
      ) : (
        <p role="status">
          {t(!source || failed === source.id ? "Source unavailable" : "This clip is not ready.")}
        </p>
      )}
      {!context &&
        source &&
        ["ready", "original"].includes(source.status) &&
        failed !== source.id && (
          <LessonQuiz
            key={JSON.stringify([current.id, occurrence, source.id, teacher])}
            source={source.id}
            url={
              api +
              "/api/teaching/" +
              encodeURIComponent(current.id) +
              "/items/" +
              encodeURIComponent(occurrence) +
              "/quiz"
            }
            teacher={teacher}
            checking={checking}
            video={video}
          />
        )}
      <div className="lessonSteps">
        <button
          type="button"
          className="secondary"
          aria-label={t(context ? "Previous source clip" : "Previous item")}
          onClick={() => step(-1)}
          disabled={index <= 0}
        >
          ←
        </button>
        <output>
          {index + 1} / {sources.length}
        </output>
        <button
          type="button"
          className="secondary"
          aria-label={t(context ? "Next source clip" : "Next item")}
          onClick={() => step(1)}
          disabled={index < 0 || index >= sources.length - 1}
        >
          →
        </button>
        {(context || sequence.length > 0) && (
          <button type="button" className="secondary" onClick={toggleContext}>
            {t(context ? "Return to playlist" : "Original sequence")}
          </button>
        )}
      </div>
    </div>
  );
}
