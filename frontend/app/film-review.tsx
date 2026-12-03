"use client";
import type { DrawingUpdate } from "./use-drawing-autosave";
import VideoDrawings, { type DrawingDrafts, type DrawingDraft } from "./video-drawings";
import { apiFetch } from "./api-client";

import { useEffect, useRef, useState, type FormEvent, type CSSProperties } from "react";

type Clip = {
  id: string;
  title: string;
  start_seconds: number;
  end_seconds: number;
  tag: string;
  notes: string;
};
type Props = {
  playNumber?: number;
  totalPlays?: number;
  forReview?: boolean;
  onToggleReview?: () => void;
  reviewDisabled?: boolean;
  muted?: boolean;
  onMutedChange?: (muted: boolean) => void;
  focusMode?: boolean;
  drawingDrafts?: DrawingDrafts;
  onDrawingSession?: (id: string, key: string) => void;
  drawingUpdates?: Record<string, DrawingUpdate>;
  drawingErrors?: Record<string, string>;
  onRetryDrawing?: (id: string) => void;
  onDrawingDraft?: (id: string, draft?: DrawingDraft) => void;
  wideView?: boolean;
  onToggleWideView?: () => void;
  canNext?: boolean;
  canPrevious?: boolean;
  onDuration?: (seconds: number) => void;
  api: string;
  film: { id: string; title: string; notes: string };
  canEdit?: boolean;
  autoPlay?: boolean;
  playRequest?: number;
  onFinished?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
};

function timestamp(seconds: number) {
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
}

function timelineTime(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function ControlIcon({
  name,
}: {
  name: "back" | "forward" | "play" | "pause" | "replay" | "repeat" | "previous" | "next";
}) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "previous" ? (
        <>
          <path d="M5 5v14m14-14L8 12l11 7Z" />
        </>
      ) : name === "next" ? (
        <>
          <path d="M19 5v14M5 5l11 7-11 7Z" />
        </>
      ) : name === "play" ? (
        <path d="m9 5 11 7-11 7Z" fill="currentColor" stroke="none" />
      ) : name === "pause" ? (
        <>
          <path d="M8 5v14M16 5v14" strokeWidth="4" />
        </>
      ) : name === "back" ? (
        <>
          <path d="m11 6-8 6 8 6ZM21 6l-8 6 8 6Z" />
        </>
      ) : name === "forward" ? (
        <>
          <path d="m3 6 8 6-8 6ZM13 6l8 6-8 6Z" />
        </>
      ) : name === "replay" ? (
        <>
          <path d="M3 10a9 9 0 1 1 2 8M3 4v6h6" />
        </>
      ) : (
        <>
          <path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3" />
        </>
      )}
    </svg>
  );
}

export default function FilmReview({
  playNumber,
  totalPlays,
  forReview = false,
  onToggleReview,
  reviewDisabled = false,
  muted = true,
  onMutedChange,
  focusMode = false,
  drawingDrafts = {},
  onDrawingSession,
  drawingUpdates = {},
  drawingErrors = {},
  onRetryDrawing,
  onDrawingDraft,
  wideView = false,
  onToggleWideView,
  canNext = true,
  canPrevious = true,
  onDuration,
  api,
  film,
  canEdit = false,
  autoPlay = false,
  playRequest = 0,
  onFinished,
  onNext,
  onPrevious,
}: Props) {
  const player = useRef<HTMLVideoElement>(null);
  const fullscreenPlayer = useRef<HTMLDivElement>(null);
  const drawingTimeline = useRef<HTMLDivElement>(null);
  const drawingStopTime = useRef<number | null>(null);
  const [drawingStopped, setDrawingStopped] = useState(false);
  function drawingPause(time: number | null) {
    if (time !== null || !player.current?.paused) drawingStopTime.current = time;
    setDrawingStopped(time !== null);
    if (time !== null) setCurrentTime(time);
  }
  const [drawingExit, setDrawingExit] = useState(0);
  function exitDrawing() {
    setDrawingEditing(false);
    setDrawingExit((value) => value + 1);
  }
  const [drawingEditing, setDrawingEditing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [wideSize, setWideSize] = useState<{ width: number; height: number } | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [localMuted, setLocalMuted] = useState(true);
  const soundOff = onMutedChange ? muted : localMuted;
  const scrubbing = useRef(false);
  const resumeAfterScrub = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const playbackEnd = useRef<number | null>(null);
  const nativeFullscreen = useRef(false);
  useEffect(() => {
    const video = player.current as
      | (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean })
      | null;
    if (!video) return;
    const entered = () => {
      nativeFullscreen.current = true;
      pendingSeek.current = null;
      scrubbing.current = false;
      resumeAfterScrub.current = false;
      playbackEnd.current = null;
      drawingStopTime.current = null;
      setDrawingStopped(false);
    };
    const exited = () => {
      nativeFullscreen.current = false;
      setCurrentTime(video.currentTime);
    };
    video.addEventListener("webkitbeginfullscreen", entered);
    video.addEventListener("webkitendfullscreen", exited);
    if (video.webkitDisplayingFullscreen) entered();
    return () => {
      video.removeEventListener("webkitbeginfullscreen", entered);
      video.removeEventListener("webkitendfullscreen", exited);
    };
  }, [film.id]);
  const displayedFilm = useRef(film.id);
  const [clips, setClips] = useState<Clip[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [paused, setPaused] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [repeat, setRepeat] = useState(false);
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("");
  const [editing, setEditing] = useState<Clip | null>(null);
  const excerptEditor = useRef<HTMLDetailsElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [activeClip, setActiveClip] = useState<string | null>(null);
  const activeIndex = clips.findIndex((clip) => clip.id === activeClip);

  useEffect(() => {
    const container = fullscreenPlayer.current;
    setControlsVisible(true);
    if (!container || !fullscreen || paused || drawingEditing || error || !duration) return;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    function reveal(event?: Event) {
      if (disposed || !container) return;
      clearTimeout(timer);
      setControlsVisible(true);
      const focused = document.activeElement;
      const usingKeyboard =
        focused instanceof HTMLElement &&
        container.contains(focused) &&
        focused.matches(":focus-visible") &&
        focused.closest(".replayBar, .sectionTitle");
      const overControls =
        event instanceof PointerEvent &&
        event.type !== "pointerleave" &&
        event.pointerType === "mouse" &&
        event.target instanceof Element &&
        event.target.closest(".replayBar, .sectionTitle");
      if (!usingKeyboard && !overControls && !scrubbing.current)
        timer = setTimeout(() => setControlsVisible(false), 3000);
    }
    const afterFocus = () => queueMicrotask(() => reveal());
    container.addEventListener("pointermove", reveal);
    container.addEventListener("pointerdown", reveal);
    container.addEventListener("pointerup", reveal);
    container.addEventListener("pointerleave", reveal);
    container.addEventListener("focusin", reveal);
    container.addEventListener("focusout", afterFocus);
    window.addEventListener("keydown", reveal);
    reveal();
    return () => {
      disposed = true;
      clearTimeout(timer);
      container.removeEventListener("pointermove", reveal);
      container.removeEventListener("pointerdown", reveal);
      container.removeEventListener("pointerup", reveal);
      container.removeEventListener("pointerleave", reveal);
      container.removeEventListener("focusin", reveal);
      container.removeEventListener("focusout", afterFocus);
      window.removeEventListener("keydown", reveal);
    };
  }, [fullscreen, paused, drawingEditing, error, duration, film.id]);

  useEffect(() => {
    const update = () =>
      setFullscreen(
        document.fullscreenElement ===
          (fullscreenPlayer.current?.closest(".cinemaPlayer") ?? fullscreenPlayer.current),
      );
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  useEffect(() => {
    const video = player.current;
    const container = fullscreenPlayer.current?.closest<HTMLElement>(".cinemaPlayer");
    if (!wideView || fullscreen || !video || !container) {
      setWideSize(null);
      return;
    }
    function fit() {
      if (!video || !container) return;
      const ratio =
        video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      const chrome =
        container.getBoundingClientRect().height - video.getBoundingClientRect().height;
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const height = Math.min(Math.max(60, viewport - chrome - 16), container.clientWidth / ratio);
      const width = Math.min(container.clientWidth, height * ratio);
      const next = { width: Math.floor(width), height: Math.floor(width / ratio) };
      setWideSize((current) =>
        current?.width === next.width && current?.height === next.height ? current : next,
      );
    }
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    fit();
    video.addEventListener("loadedmetadata", fit);
    video.addEventListener("resize", fit);
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      video.removeEventListener("loadedmetadata", fit);
      video.removeEventListener("resize", fit);
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, [wideView, fullscreen, film.id]);

  useEffect(() => {
    if (wideView)
      fullscreenPlayer.current
        ?.closest(".cinemaPlayer")
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [wideView]);

  async function toggleFullscreen() {
    const container =
      fullscreenPlayer.current?.closest<HTMLElement>(".cinemaPlayer") ?? fullscreenPlayer.current;
    const video = player.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!container || !video) return;
    try {
      if (document.fullscreenElement === container) await document.exitFullscreen();
      else if (container.requestFullscreen && document.fullscreenEnabled)
        await container.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else setError("Fullscreen is not available in this browser.");
    } catch {
      setError("Could not open fullscreen. Please try again.");
    }
  }

  useEffect(() => {
    displayedFilm.current = film.id;
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    apiFetch(`${api}/api/films/${film.id}/clips`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load this film’s clips.");
        return response.json() as Promise<Clip[]>;
      })
      .then((items) => {
        if (!controller.signal.aborted) setClips(items);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e.message);
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, film.id, reload]);

  // Preserve the video element across play changes, including native iOS fullscreen.
  useEffect(() => {
    drawingStopTime.current = null;
    setDrawingStopped(false);
    setDuration(0);
    setCurrentTime(0);
    setPaused(true);
    setClips([]);
    setEditing(null);
    setActiveClip(null);
    setStart("0");
    setEnd("");
    setError("");
    setMessage("");
    playbackEnd.current = null;
    pendingSeek.current = null;
    scrubbing.current = false;
    resumeAfterScrub.current = false;
  }, [film.id]);

  function mark(which: "start" | "end") {
    const time = player.current?.currentTime;
    if (time === undefined) return;
    (which === "start" ? setStart : setEnd)((Math.floor(time * 100) / 100).toFixed(2));
  }

  async function playClip(clip: Clip) {
    const video = player.current;
    if (!video || !duration) return;
    if (clip.end_seconds > duration) {
      setError("This clip extends beyond the playable video. Check the source footage.");
      return;
    }
    setError("");
    setActiveClip(clip.id);
    playbackEnd.current = clip.end_seconds;
    video.currentTime = clip.start_seconds;
    try {
      await video.play();
    } catch {
      setError("Playback could not start. Use the video’s play button to retry.");
    }
  }

  const selectedClip = clips.find((clip) => clip.id === activeClip);
  const rangeStart = selectedClip?.start_seconds ?? 0;
  const rangeEnd = selectedClip?.end_seconds ?? duration;

  useEffect(() => {
    if (paused) return;
    let frame: number;
    function updateProgress() {
      const video = player.current;
      if (
        video &&
        !video.paused &&
        !scrubbing.current &&
        !video.seeking &&
        pendingSeek.current === null
      )
        setCurrentTime(video.currentTime);
      frame = requestAnimationFrame(updateProgress);
    }
    frame = requestAnimationFrame(updateProgress);
    return () => cancelAnimationFrame(frame);
  }, [paused, film.id]);

  function seek(seconds: number) {
    drawingStopTime.current = null;
    setDrawingStopped(false);
    if (drawingEditing) exitDrawing();
    const video = player.current;
    if (!video || !duration) return;
    const target = Math.max(rangeStart, Math.min(rangeEnd, seconds));
    setCurrentTime(target);
    // Let each decoded frame finish before requesting the latest drag position.
    // Replacing an in-flight seek continuously can prevent frames being displayed.
    if (video.seeking) pendingSeek.current = target;
    else {
      pendingSeek.current = null;
      video.currentTime = target;
    }
    playbackEnd.current = selectedClip?.end_seconds ?? null;
  }

  function beginScrub() {
    if (scrubbing.current || !player.current || !duration) return;
    scrubbing.current = true;
    resumeAfterScrub.current = drawingEditing || !player.current.paused;
    if (drawingEditing) exitDrawing();
    player.current.pause();
  }

  function resumeScrubPlayback() {
    const video = player.current;
    if (!video || scrubbing.current || video.seeking || pendingSeek.current !== null) return;
    if (resumeAfterScrub.current) {
      resumeAfterScrub.current = false;
      video.play().catch(() => setError("Press Play to start playback."));
    }
  }

  function finishScrub() {
    scrubbing.current = false;
    resumeScrubPlayback();
  }

  function togglePlayback() {
    if (drawingEditing) exitDrawing();
    const video = player.current;
    if (!video || !duration) return;
    if (video.paused) {
      if (video.currentTime >= rangeEnd) seek(rangeStart);
      video.play().catch(() => setError("Press Play to start playback."));
    } else video.pause();
  }

  function replay() {
    if (drawingEditing) exitDrawing();
    seek(rangeStart);
    player.current?.play().catch(() => setError("Press Play to start playback."));
  }

  function fullPlay() {
    drawingStopTime.current = null;
    setDrawingStopped(false);
    if (drawingEditing) exitDrawing();
    const video = player.current;
    if (!video) return;
    playbackEnd.current = null;
    setActiveClip(null);
    video.currentTime = 0;
    video.play().catch(() => setError("Press Play to start playback."));
  }

  useEffect(() => {
    if (!autoPlay) return;
    const video = player.current;
    if (!video) return;
    let disposed = false;
    playbackEnd.current = null;
    setActiveClip(null);
    video.currentTime = 0;
    video.play().catch(() => {
      if (!disposed) setError("Your browser paused automatic playback. Press Play to continue.");
    });
    return () => {
      disposed = true;
    };
  }, [autoPlay, playRequest]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        target?.closest("input,textarea,select,button,[contenteditable=true]")
      )
        return;
      const video = player.current;
      if (!video || event.repeat) return;
      if (event.code === "Space" || (event.key === "Enter" && drawingEditing)) {
        event.preventDefault();
        togglePlayback();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onNext?.();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        onPrevious?.();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        replay();
      } else if (event.key.toLowerCase() === "l" && duration) {
        event.preventDefault();
        setRepeat((value) => !value);
      } else if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        if (onMutedChange) onMutedChange(!soundOff);
        else setLocalMuted((value) => !value);
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [onNext, onPrevious, onMutedChange, soundOff, duration, activeClip, clips, drawingEditing]);

  async function saveClip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canEdit) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const from = Number(start),
      to = Number(end);
    setError("");
    setMessage("");
    if (
      !start.trim() ||
      !end.trim() ||
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      from < 0 ||
      to <= from ||
      to > duration
    ) {
      setError("Choose a start and end within the video, with end after start.");
      return;
    }
    const title = String(data.get("title") || "").trim();
    if (!title) {
      setError("Enter a clip title.");
      return;
    }
    setSaving(true);
    try {
      const response = await apiFetch(
        `${api}/api/films/${film.id}/clips${editing ? "/" + editing.id : ""}`,
        {
          method: editing ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            start_seconds: from,
            end_seconds: to,
            tag: data.get("tag"),
            notes: data.get("notes"),
          }),
        },
      );
      if (!response.ok) throw new Error("Could not save the clip. Check the range and try again.");
      const clip: Clip = await response.json();
      if (displayedFilm.current !== film.id) return;
      setClips((current) =>
        [...current.filter((item) => item.id !== clip.id), clip].sort(
          (a, b) => a.start_seconds - b.start_seconds,
        ),
      );
      if (editing?.id === activeClip) {
        playbackEnd.current = null;
        setActiveClip(null);
        player.current?.pause();
      }
      setEditing(null);
      form.reset();
      setStart("0");
      setEnd("");
      setMessage("Clip saved. Select it below to replay the play.");
    } catch (e) {
      if (displayedFilm.current === film.id)
        setError(e instanceof Error ? e.message : "Could not save the clip.");
    } finally {
      setSaving(false);
    }
  }

  async function removeExcerpt(clip: Clip) {
    if (saving || !canEdit || !window.confirm(`Delete excerpt “${clip.title}”?`)) return;
    setSaving(true);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${film.id}/clips/${clip.id}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Could not delete the excerpt.");
      if (displayedFilm.current !== film.id) return;
      setClips((items) => items.filter((item) => item.id !== clip.id));
      if (editing?.id === clip.id) {
        setEditing(null);
        setStart("0");
        setEnd("");
      }
      if (activeClip === clip.id) {
        playbackEnd.current = null;
        setActiveClip(null);
        player.current?.pause();
      }
      setMessage("Excerpt deleted.");
    } catch (e) {
      if (displayedFilm.current === film.id)
        setError(e instanceof Error ? e.message : "Could not delete the excerpt.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`viewer ${focusMode ? "focusPlayer" : ""}`}>
      <div
        ref={fullscreenPlayer}
        className={`fullscreenPlayer${fullscreen && !controlsVisible ? " fullscreenControlsHidden" : ""}`}
      >
        <div className="sectionTitle">
          <h3>{film.title}</h3>
          <div className="playTitleMeta">
            {playNumber !== undefined && totalPlays !== undefined && (
              <small
                className="playPosition"
                aria-label={`Play ${playNumber} of ${totalPlays}`}
                title={`Play ${playNumber} of ${totalPlays}`}
              >
                {playNumber} / {totalPlays}
              </small>
            )}
            {onToggleReview ? (
              <button
                type="button"
                className="secondary reviewStar"
                disabled={reviewDisabled}
                aria-pressed={forReview}
                aria-label={
                  forReview ? "Remove current play from review" : "Mark current play for review"
                }
                title="Mark for team review"
                onClick={onToggleReview}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill={forReview ? "currentColor" : "none"}
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z" />
                </svg>
              </button>
            ) : (
              forReview && (
                <small className="reviewFlag" title="Marked for team review">
                  ★
                </small>
              )
            )}
          </div>
        </div>
        <video
          style={
            wideView && !fullscreen && wideSize
              ? { width: wideSize.width, height: wideSize.height }
              : undefined
          }
          crossOrigin="use-credentials"
          ref={player}
          muted={soundOff}
          onVolumeChange={(event) => {
            const value = event.currentTarget.muted;
            if (onMutedChange) onMutedChange(value);
            else setLocalMuted(value);
          }}
          autoPlay={autoPlay}
          playsInline
          preload="metadata"
          src={`${api}/api/films/${film.id}/video`}
          onLoadedMetadata={(event) => {
            event.currentTarget.playbackRate = speed;
            const seconds = event.currentTarget.duration;
            setDuration(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
            if (Number.isFinite(seconds) && seconds > 0) onDuration?.(seconds);
            if (autoPlay)
              event.currentTarget
                .play()
                .catch(() =>
                  setError("Your browser paused automatic playback. Press Play to continue."),
                );
          }}
          onPlay={() => {
            drawingPause(null);
            if (drawingEditing) exitDrawing();
            setPaused(false);
          }}
          onPlaying={() => {
            setPaused(false);
            setError("");
          }}
          onPause={() => setPaused(true)}
          onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)}
          onSeeked={(event) => {
            const video = event.currentTarget;
            const target = pendingSeek.current;
            pendingSeek.current = null;
            if (target !== null && Math.abs(video.currentTime - target) > 0.001) {
              video.currentTime = target;
              return;
            }
            resumeScrubPlayback();
          }}
          onTimeUpdate={(event) => {
            const video = event.currentTarget;
            if (scrubbing.current || video.seeking || pendingSeek.current !== null) return;
            setCurrentTime(
              video.paused && drawingStopTime.current !== null
                ? drawingStopTime.current
                : video.currentTime,
            );
            if (
              !nativeFullscreen.current &&
              playbackEnd.current !== null &&
              video.currentTime >= playbackEnd.current
            ) {
              if (repeat) {
                video.currentTime = rangeStart;
                setCurrentTime(rangeStart);
              } else {
                video.pause();
                video.currentTime = playbackEnd.current;
                setCurrentTime(playbackEnd.current);
                playbackEnd.current = null;
              }
            }
          }}
          onEnded={() => {
            if (scrubbing.current || resumeAfterScrub.current) return;
            if (repeat) {
              replay();
              return;
            }
            playbackEnd.current = null;
            if (!activeClip) onFinished?.();
          }}
          onError={() => {
            setDuration(0);
            setError("Playback failed. Try MP4 with H.264/AAC or browser-compatible WebM.");
          }}
        />
        <section className="replayBar" aria-label="Replay controls">
          <div className="replayTimeline">
            <output>{timelineTime(Math.max(0, currentTime - rangeStart))}</output>
            <div
              className={`replaySeekTrack${drawingStopped ? " drawingPaused" : ""}`}
              ref={drawingTimeline}
            >
              <input
                type="range"
                aria-label="Playback position"
                aria-valuetext={`${timestamp(currentTime)} of ${timestamp(rangeEnd)}`}
                style={
                  {
                    "--play-progress": `${rangeEnd > rangeStart ? Math.max(0, Math.min(100, ((currentTime - rangeStart) / (rangeEnd - rangeStart)) * 100)) : 0}%`,
                  } as CSSProperties
                }
                min={rangeStart}
                max={rangeEnd || 1}
                step="any"
                value={Math.max(rangeStart, Math.min(rangeEnd, currentTime))}
                disabled={!duration}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  beginScrub();
                }}
                onPointerUp={finishScrub}
                onPointerCancel={finishScrub}
                onLostPointerCapture={finishScrub}
                onKeyDown={(event) => {
                  if (
                    [
                      "ArrowLeft",
                      "ArrowRight",
                      "ArrowUp",
                      "ArrowDown",
                      "Home",
                      "End",
                      "PageUp",
                      "PageDown",
                    ].includes(event.key)
                  )
                    beginScrub();
                  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
                    event.preventDefault();
                    seek(
                      Number(event.currentTarget.value) +
                        (["ArrowLeft", "ArrowDown"].includes(event.key) ? -0.01 : 0.01),
                    );
                  }
                }}
                onKeyUp={finishScrub}
                onBlur={finishScrub}
                onChange={(event) => seek(Number(event.target.value))}
              />
            </div>
            <span>{timelineTime(Math.max(0, rangeEnd - rangeStart))}</span>
            {onDrawingDraft && (
              <VideoDrawings
                api={api}
                filmId={film.id}
                canEdit={canEdit}
                videoRef={player}
                timelineRef={drawingTimeline}
                rangeStart={rangeStart}
                rangeEnd={rangeEnd}
                drafts={drawingDrafts}
                onPausedScene={drawingPause}
                onSession={(id, key) => onDrawingSession?.(id, key)}
                exitRequest={drawingExit}
                update={drawingUpdates[film.id]}
                saveError={drawingErrors[film.id]}
                onRetry={() => onRetryDrawing?.(film.id)}
                onDraft={onDrawingDraft}
                onEditing={setDrawingEditing}
              />
            )}
            {onToggleWideView && !fullscreen && (
              <button
                type="button"
                className="secondary fullscreenToggle wideViewToggle"
                onClick={onToggleWideView}
                aria-pressed={wideView}
                aria-label={
                  wideView ? "Restore video and play information" : "Expand video to browser width"
                }
                title={
                  wideView ? "Restore video and play information" : "Expand video to browser width"
                }
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <rect x={wideView ? 5 : 2} y="5" width={wideView ? 14 : 20} height="14" rx="1" />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="secondary fullscreenToggle"
              disabled={!duration}
              onClick={toggleFullscreen}
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path
                  d={
                    fullscreen
                      ? "M3 9h6V3m12 6h-6V3M3 15h6v6m12-6h-6v6"
                      : "M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"
                  }
                />
              </svg>
            </button>
          </div>
          <div className="replayActions">
            <div className="replayButtons">
              {onPrevious && (
                <button
                  type="button"
                  className="secondary"
                  disabled={!canPrevious}
                  onClick={onPrevious}
                  aria-label="Previous play"
                  title="Previous play"
                >
                  <ControlIcon name="previous" />
                </button>
              )}
              <button
                type="button"
                className="secondary"
                disabled={!duration}
                onClick={() => seek((player.current?.currentTime ?? 0) - 5)}
                aria-label="Back 5 seconds"
                title="Back 5 seconds"
              >
                <ControlIcon name="back" />
              </button>
              <button
                type="button"
                className="replayPlay"
                disabled={!duration}
                onClick={togglePlayback}
                aria-label={paused ? "Play" : "Pause"}
                title={paused ? "Play" : "Pause"}
              >
                <ControlIcon name={paused ? "play" : "pause"} />
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!duration}
                onClick={() => seek((player.current?.currentTime ?? 0) + 5)}
                aria-label="Forward 5 seconds"
                title="Forward 5 seconds"
              >
                <ControlIcon name="forward" />
              </button>
              {onNext && (
                <button
                  type="button"
                  className="secondary"
                  disabled={!canNext}
                  onClick={onNext}
                  aria-label="Next play"
                  title="Next play"
                >
                  <ControlIcon name="next" />
                </button>
              )}
              <button
                type="button"
                className="secondary"
                disabled={!duration}
                onClick={replay}
                aria-label="Replay"
                title="Replay"
              >
                <ControlIcon name="replay" />
              </button>
            </div>
            <div className="replayOptions">
              <label>
                <select
                  aria-label="Playback speed"
                  title="Playback speed"
                  value={speed}
                  disabled={!duration}
                  onChange={(event) => {
                    if (player.current) player.current.playbackRate = Number(event.target.value);
                  }}
                >
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}×
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="secondary repeatButton"
                disabled={!duration}
                aria-pressed={repeat}
                onClick={() => setRepeat((value) => !value)}
                aria-label="Repeat"
                title={repeat ? "Repeat current play on (L)" : "Repeat current play off (L)"}
              >
                <ControlIcon name="repeat" />
              </button>
              <button
                type="button"
                className="secondary"
                aria-label={soundOff ? "Turn sound on" : "Turn sound off"}
                title={soundOff ? "Turn sound on" : "Turn sound off"}
                aria-pressed={soundOff}
                onClick={() => {
                  if (onMutedChange) onMutedChange(!soundOff);
                  else setLocalMuted(!soundOff);
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M11 5 6 9H3v6h3l5 4Z" />
                  {soundOff ? (
                    <path d="m16 9 6 6m0-6-6 6" />
                  ) : (
                    <path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
                  )}
                </svg>
              </button>
            </div>
          </div>
          <small
            className="shortcutHint"
            aria-label="Keyboard shortcuts"
            title="Use when the player or page is focused; typing in fields keeps its normal behavior."
          >
            <kbd>Space</kbd> play/pause · <kbd>←</kbd>/<kbd>→</kbd> previous/next · <kbd>R</kbd>{" "}
            replay · <kbd>L</kbd> repeat · <kbd>M</kbd> mute
            {canEdit && (
              <>
                {" "}
                · <kbd>D</kbd> delete drawing
              </>
            )}
          </small>
        </section>
      </div>
      {selectedClip && (
        <div className="playerToolbar">
          <button className="secondary" type="button" onClick={fullPlay} disabled={!duration}>
            Full video
          </button>
        </div>
      )}
      {!focusMode && film.notes && <p className="notes">{film.notes}</p>}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {canEdit && (
        <details className="clipEditor libraryDetails" ref={excerptEditor}>
          <summary>{editing ? "Edit teaching excerpt" : "Save teaching excerpt"}</summary>
          <section aria-labelledby="clip-heading">
            <h3 id="clip-heading">Break down a play</h3>
            <p className="muted">
              Pause at the start and end of a play to mark a clip. Your original video stays intact.
            </p>
            <form key={film.id + (editing?.id ?? "")} onSubmit={saveClip}>
              <fieldset disabled={saving || loading || loadFailed || !duration}>
                <div className="clipRange">
                  <div>
                    <label htmlFor="clip-start">Start (seconds)</label>
                    <input
                      id="clip-start"
                      type="number"
                      min="0"
                      max={duration || undefined}
                      step="any"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                      required
                    />
                    <button type="button" className="secondary" onClick={() => mark("start")}>
                      Mark current time
                    </button>
                  </div>
                  <div>
                    <label htmlFor="clip-end">End (seconds)</label>
                    <input
                      id="clip-end"
                      type="number"
                      min="0"
                      max={duration || undefined}
                      step="any"
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                      required
                    />
                    <button type="button" className="secondary" onClick={() => mark("end")}>
                      Mark current time
                    </button>
                  </div>
                </div>
                <label htmlFor="clip-title">Play title</label>
                <input
                  id="clip-title"
                  name="title"
                  defaultValue={editing?.title ?? ""}
                  maxLength={120}
                  placeholder="Third down · crossing route"
                  required
                />
                <label htmlFor="clip-tag">Tag (optional)</label>
                <input
                  id="clip-tag"
                  name="tag"
                  defaultValue={editing?.tag ?? ""}
                  maxLength={40}
                  placeholder="Offense, defense, touchdown…"
                  list="clip-tags"
                />
                <datalist id="clip-tags">
                  <option value="Offense" />
                  <option value="Defense" />
                  <option value="Touchdown" />
                  <option value="Practice" />
                </datalist>
                <label htmlFor="clip-notes">Coaching notes (optional)</label>
                <textarea
                  id="clip-notes"
                  name="notes"
                  defaultValue={editing?.notes ?? ""}
                  maxLength={4000}
                  rows={2}
                  placeholder="What worked? What should we improve?"
                />
                <button type="submit" className="primary">
                  {saving ? "Saving…" : editing ? "Save changes" : "Save clip"}
                </button>
                {editing && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setEditing(null);
                      setStart("0");
                      setEnd("");
                    }}
                  >
                    Cancel edit
                  </button>
                )}
              </fieldset>
            </form>
            {!duration && (
              <p className="muted">Clip controls unlock when the video metadata loads.</p>
            )}
          </section>
        </details>
      )}
      {(clips.length > 0 || loadFailed || !focusMode) && (
        <details className="clipLibrary libraryDetails">
          <summary>Saved excerpts ({clips.length})</summary>
          <section aria-labelledby="saved-clips-heading">
            <div className="sectionTitle">
              <h3 id="saved-clips-heading">Saved plays</h3>
              <span>{clips.length} clips</span>
            </div>
            {clips.length > 0 && !loading && !loadFailed && (
              <div className="playNavigation" aria-label="Step through saved clips">
                <button
                  type="button"
                  className="secondary"
                  disabled={!duration || activeIndex <= 0}
                  onClick={() => playClip(clips[activeIndex - 1])}
                >
                  ← Previous clip
                </button>
                <span role="status">
                  {activeIndex < 0 ? "Choose a clip" : `Clip ${activeIndex + 1} of ${clips.length}`}
                </span>
                <button
                  type="button"
                  className="secondary"
                  disabled={!duration || activeIndex >= clips.length - 1}
                  onClick={() => playClip(clips[activeIndex + 1])}
                >
                  Next clip →
                </button>
              </div>
            )}
            {loading ? (
              <p role="status">Loading clips…</p>
            ) : loadFailed ? (
              <button
                className="secondary"
                onClick={() => {
                  setError("");
                  setReload((value) => value + 1);
                }}
              >
                Retry loading clips
              </button>
            ) : clips.length === 0 ? (
              <p className="muted">
                No timestamped clips yet. Open “Mark a new clip” to break this footage into plays.
              </p>
            ) : (
              <div className="filmList">
                {clips.map((clip) => (
                  <div className="clipCard" key={clip.id}>
                    <button
                      type="button"
                      className={`film ${activeClip === clip.id ? "active" : ""}`}
                      disabled={!duration}
                      aria-pressed={activeClip === clip.id}
                      aria-label={`Play ${clip.title}, ${timestamp(clip.start_seconds)} to ${timestamp(clip.end_seconds)}`}
                      onClick={() => playClip(clip)}
                    >
                      <span className="play" aria-hidden="true">
                        ▶
                      </span>
                      <span>
                        <strong>{clip.title}</strong>
                        <small>
                          {timestamp(clip.start_seconds)} – {timestamp(clip.end_seconds)}
                          {clip.tag ? ` · ${clip.tag}` : ""}
                        </small>
                      </span>
                    </button>
                    {canEdit && (
                      <details className="excerptActions">
                        <summary aria-label={`Manage excerpt ${clip.title}`}>⋯</summary>
                        <button
                          type="button"
                          className="secondary"
                          disabled={saving || !duration}
                          onClick={() => {
                            setEditing(clip);
                            setStart(String(clip.start_seconds));
                            setEnd(String(clip.end_seconds));
                            if (excerptEditor.current) excerptEditor.current.open = true;
                            document.getElementById("clip-start")?.focus();
                          }}
                        >
                          Edit excerpt
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={saving}
                          onClick={() => void removeExcerpt(clip)}
                        >
                          Delete excerpt
                        </button>
                      </details>
                    )}
                    {clip.notes && <p className="notes clipNotes">{clip.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </details>
      )}
    </div>
  );
}
