"use client";
import FrameControls from "./frame-controls";
import type { Film } from "../../lib/types";
import { useLearningPlayer } from "../studio/learning-room";
import ActionIcon from "../../components/action-icon";
import "./player-viewport.css";
import { isIphoneTab, prefersInlineControls } from "./iphone-fullscreen";
import type { DrawingUpdate } from "./use-drawing-autosave";
import VideoDrawings, { type DrawingDrafts, type DrawingDraft } from "./video-drawings";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { useFields } from "../studio/fields";
import { useLocale } from "../../lib/locale";

type WebKitVideo = HTMLVideoElement & {
  webkitDisplayingFullscreen?: boolean;
  webkitEnterFullscreen?: () => void | Promise<void>;
};

type Props = {
  playerHeader?: (toggle: ReactNode) => ReactNode;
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
  film: { id: string; title: string; notes: string } & Partial<
    Pick<Film, "status" | "preview_status">
  >;
  preview?: boolean;
  previewError?: boolean;
  onQuality?: (preview: boolean) => void;
  onPreviewError?: () => void;
  preparePreview?: () => void;
  retryProcessing?: () => void;
  processingCheck?: ReactNode;
  canEdit?: boolean;
  drawingAuthor?: string;
  autoPlay?: boolean;
  playRequest?: number;
  onFinished?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onPlaybackError?: () => void;
};

// A rotated Safari tab can reveal its toolbar after the layout viewport has
// resized. Follow the visible rectangle without interrupting playback or zoom.
function fitVisibleViewport(viewer: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const iphoneTab = isIphoneTab();
  const landscape = window.matchMedia("(orientation: landscape)");
  let frame = 0;
  let settling: number[] = [];
  function fit() {
    frame = 0;
    if (!viewport || viewport.scale !== 1 || !viewport.width || !viewport.height) return;
    if (iphoneTab && landscape.matches !== viewer.hasAttribute("data-iphone-pan")) {
      viewer.toggleAttribute("data-iphone-pan", landscape.matches);
      if (landscape.matches) {
        // Leave the root off its scroll boundaries once per rotation. Safari
        // controls toolbar collapse and may still require an upward swipe.
        const end = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo(0, Math.max(1, Math.min(window.scrollY, end - 96)));
      }
    }
    viewer.style.width = `${viewport.width}px`;
    viewer.style.height = `${viewport.height}px`;
    viewer.style.left = `${viewport.offsetLeft}px`;
    viewer.style.top = `${viewport.offsetTop}px`;
  }
  function scheduleFit() {
    if (!frame) frame = requestAnimationFrame(fit);
  }
  function rotate() {
    scheduleFit();
    // WebKit can finish resizing its toolbars without one last resize event.
    if (!iphoneTab) return;
    settling.forEach(clearTimeout);
    settling = [150, 450, 900].map((delay) => window.setTimeout(scheduleFit, delay));
  }
  fit();
  viewport.addEventListener("resize", scheduleFit);
  viewport.addEventListener("scroll", scheduleFit);
  window.addEventListener("resize", scheduleFit);
  window.addEventListener("orientationchange", rotate);
  window.screen.orientation?.addEventListener("change", rotate);
  landscape.addEventListener("change", rotate);
  return () => {
    cancelAnimationFrame(frame);
    settling.forEach(clearTimeout);
    viewer.removeAttribute("data-iphone-pan");
    viewport.removeEventListener("resize", scheduleFit);
    viewport.removeEventListener("scroll", scheduleFit);
    window.removeEventListener("resize", scheduleFit);
    window.removeEventListener("orientationchange", rotate);
    window.screen.orientation?.removeEventListener("change", rotate);
    landscape.removeEventListener("change", rotate);
    for (const property of ["width", "height", "left", "top"])
      viewer.style.removeProperty(property);
  };
}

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

export function ShortcutHelp({ canEdit = false }: { canEdit?: boolean }) {
  const { t } = useLocale();
  const { terms } = useFields();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const shortcuts = [
    [t("Space"), t("Play / pause")],
    ["↑", terms.previous],
    ["↓", terms.next],
    ["← / →", t("Back / forward 0.25 s")],
    [t("Ctrl") + " + ← / →", t("Back / forward 0.5 s")],
    ["R", t("Replay")],
    ["L", t("Repeat")],
    ["M", t("Mute / unmute")],
  ];
  if (canEdit) shortcuts.push(["D", t("Delete drawing")]);

  return (
    <>
      <button
        type="button"
        className="secondary shortcutHelp"
        ref={trigger}
        popoverTarget={id}
        title={t("Keyboard shortcuts")}
        aria-label={t("Keyboard shortcuts")}
      >
        ?
      </button>
      <section
        id={id}
        popover="auto"
        className="shortcutPanel"
        tabIndex={0}
        onToggle={(event) => {
          if (event.newState === "open") event.currentTarget.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          // Keep the keyboard in the scrollable help, not the player behind it.
          event.stopPropagation();
          if (event.key === "Escape") trigger.current?.focus({ preventScroll: true });
        }}
        aria-label={t("Keyboard shortcuts")}
      >
        <strong>{t("Keyboard shortcuts")}</strong>
        <dl>
          {shortcuts.map(([key, action]) => (
            <div key={key}>
              <dt>{action}</dt>
              <dd>
                <kbd>{key}</kbd>
              </dd>
            </div>
          ))}
        </dl>
        <small>{t("Shortcuts are inactive while typing.")}</small>
      </section>
    </>
  );
}

export default function FilmReview({
  playerHeader,
  preview = false,
  previewError = false,
  onQuality,
  onPreviewError,
  preparePreview,
  retryProcessing,
  processingCheck,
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
  drawingAuthor = "",
  autoPlay = false,
  playRequest = 0,
  onFinished,
  onNext,
  onPrevious,
  onPlaybackError,
}: Props) {
  const { t, locale } = useLocale();
  const { terms } = useFields();
  const player = useRef<HTMLVideoElement>(null);
  useLearningPlayer(player, film.id);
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
  const [elementFullscreen, setElementFullscreen] = useState(false);
  // Preserve the inline layout while the same player fills the viewport on iPhone.
  const [inlineHeight, setInlineHeight] = useState<number | null>(null);
  const viewportFullscreen = inlineHeight !== null;
  const inlineScrollY = useRef<number | null>(null);
  const fullscreen = elementFullscreen || viewportFullscreen;
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const [wideSize, setWideSize] = useState<{ width: number; height: number } | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [localMuted, setLocalMuted] = useState(true);
  const soundOff = onMutedChange ? muted : localMuted;
  const scrubbing = useRef(false);
  const resumeAfterScrub = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const nativeFullscreen = useRef(false);
  const enteringFullscreen = useRef<{ timer?: number } | null>(null);
  function finishEntry() {
    window.clearTimeout(enteringFullscreen.current?.timer);
    enteringFullscreen.current = null;
  }
  useEffect(() => {
    const video = player.current as WebKitVideo | null;
    if (!video) return;
    const entered = () => {
      finishEntry();
      setInlineHeight(null);
      nativeFullscreen.current = true;
      pendingSeek.current = null;
      scrubbing.current = false;
      resumeAfterScrub.current = false;
      drawingStopTime.current = null;
      setDrawingStopped(false);
    };
    const exited = () => {
      finishEntry();
      nativeFullscreen.current = false;
      setPaused(video.paused);
      setCurrentTime(video.currentTime);
    };
    video.addEventListener("webkitbeginfullscreen", entered);
    video.addEventListener("webkitendfullscreen", exited);
    if (video.webkitDisplayingFullscreen) entered();
    return () => {
      finishEntry();
      video.removeEventListener("webkitbeginfullscreen", entered);
      video.removeEventListener("webkitendfullscreen", exited);
    };
  }, [film.id]);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [paused, setPaused] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState("");
  const [frames, inspectFrames] = useState(false);
  const resume = useRef<{ id: string; time: number; rate: number; play: boolean } | null>(null);
  function changingSource() {
    const video = player.current;
    if (!video) return;
    const restore = resume.current;
    if (restore?.id !== film.id)
      resume.current = {
        id: film.id,
        time: video.readyState >= 1 ? video.currentTime : currentTime,
        rate: speed,
        play: !video.paused,
      };
    video.pause();
    pendingSeek.current = null;
    inspectFrames(false);
    setDuration(0);
    setError("");
  }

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
      setElementFullscreen(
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

  useLayoutEffect(() => {
    const viewer = fullscreenPlayer.current;
    if (!viewer) return;
    if (!viewportFullscreen) {
      // WebKit can clamp the page's scroll position when rotating back to portrait.
      if (inlineScrollY.current !== null) window.scrollTo(0, inlineScrollY.current);
      inlineScrollY.current = null;
      return;
    }
    const releaseViewport = fitVisibleViewport(viewer);
    const trigger = fullscreenButton.current;
    // Keep keyboard and screen-reader navigation within the player, just as
    // the browser does during element fullscreen. Preserve pre-existing inert state.
    const background: HTMLElement[] = [];
    let branch: HTMLElement = viewer;
    while (branch.parentElement && branch !== document.body) {
      for (const sibling of branch.parentElement.children) {
        if (sibling instanceof HTMLElement && sibling !== branch && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
      branch = branch.parentElement;
    }
    viewer.focus({ preventScroll: true });
    const close = () => setInlineHeight(null);
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    }
    window.addEventListener("keydown", escape);
    window.addEventListener("popstate", close);
    return () => {
      releaseViewport?.();
      window.removeEventListener("keydown", escape);
      window.removeEventListener("popstate", close);
      for (const element of background) element.inert = false;
      trigger?.focus({ preventScroll: true });
    };
  }, [viewportFullscreen]);

  async function toggleFullscreen() {
    const viewer = fullscreenPlayer.current;
    if (!viewer) return;
    if (viewportFullscreen) {
      setInlineHeight(null);
      return;
    }
    const container = viewer.closest<HTMLElement>(".cinemaPlayer") ?? viewer;
    if (document.fullscreenElement === container) {
      try {
        await document.exitFullscreen();
      } catch {
        setError(t("Could not exit fullscreen. Please try again."));
      }
      return;
    }
    const video = player.current as WebKitVideo | null;
    if (!video || enteringFullscreen.current || nativeFullscreen.current) return;
    const entry: { timer?: number } = {};
    enteringFullscreen.current = entry;
    if (document.fullscreenEnabled && container.requestFullscreen) {
      try {
        await container.requestFullscreen({ navigationUI: "hide" });
        if (enteringFullscreen.current === entry) finishEntry();
        return;
      } catch {
        // Some WebKit hosts expose the API but reject non-video elements.
      }
    }
    const canContinue = () => {
      if (enteringFullscreen.current !== entry) return false;
      // Navigation can keep this player mounted but hidden. A late handoff
      // must not open it or make the newly active screen inert.
      if (
        viewer.closest("[hidden], [inert]") ||
        !viewer.getClientRects().length ||
        document.fullscreenElement ||
        video.webkitDisplayingFullscreen
      ) {
        finishEntry();
        return false;
      }
      return true;
    };
    if (!canContinue()) return;
    const fallback = () => {
      if (!canContinue()) return;
      finishEntry();
      inlineScrollY.current = window.scrollY;
      setInlineHeight(viewer.getBoundingClientRect().height);
    };
    // A fixed overlay cannot remove Safari's address bar. Hand the same video
    // to iOS during the tap, without starting playback, reloading or seeking.
    if (
      video.webkitEnterFullscreen &&
      isIphoneTab() &&
      window.matchMedia("(orientation: portrait)").matches &&
      !prefersInlineControls()
    ) {
      // WebKit's void API can silently ignore requests. The begin/end events
      // cancel this fallback, even if the user dismisses the player right away.
      entry.timer = window.setTimeout(fallback, 1500);
      try {
        await video.webkitEnterFullscreen();
        return;
      } catch {
        // A web view or expired user activation can disallow native playback.
      }
    }
    fallback();
  }

  // Preserve the video element across play changes, including native iOS fullscreen.
  useEffect(() => {
    drawingStopTime.current = null;
    setDrawingStopped(false);
    setDuration(0);
    setCurrentTime(0);
    inspectFrames(false);
    resume.current = null;
    setPaused(true);
    setError("");
    pendingSeek.current = null;
    scrubbing.current = false;
    resumeAfterScrub.current = false;
  }, [film.id]);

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
    const target = Math.max(0, Math.min(duration, seconds));
    setCurrentTime(target);
    // Let each decoded frame finish before requesting the latest drag position.
    // Replacing an in-flight seek continuously can prevent frames being displayed.
    if (video.seeking) pendingSeek.current = target;
    else {
      pendingSeek.current = null;
      video.currentTime = target;
    }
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
      video.play().catch(() => setError(t("Press Play to start playback.")));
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
      if (video.currentTime >= duration) seek(0);
      video.play().catch(() => setError(t("Press Play to start playback.")));
    } else video.pause();
  }

  function replay() {
    if (drawingEditing) exitDrawing();
    seek(0);
    player.current?.play().catch(() => setError(t("Press Play to start playback.")));
  }

  useEffect(() => {
    if (!autoPlay) return;
    const video = player.current;
    if (!video) return;
    let disposed = false;
    video.currentTime = 0;
    video.play().catch(() => {
      if (!disposed) setError(t("Your browser paused automatic playback. Press Play to continue."));
    });
    return () => {
      disposed = true;
    };
  }, [autoPlay, playRequest]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (
        nativeFullscreen.current ||
        typeof event.key !== "string" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        (event.ctrlKey && event.key !== "ArrowLeft" && event.key !== "ArrowRight") ||
        event.metaKey ||
        target?.closest("input,textarea,select,button,summary,dialog,[contenteditable]")
      )
        return;
      const video = player.current;
      if (!video || video.closest("[hidden]")) return;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        if (event.shiftKey) return;
        event.preventDefault();
        if (event.repeat) return;
        if (event.key === "ArrowUp") {
          if (canPrevious) onPrevious?.();
        } else if (event.key === "ArrowDown") {
          if (canNext) onNext?.();
        } else if (duration) {
          const position = pendingSeek.current ?? video.currentTime;
          const step = event.ctrlKey ? 0.5 : 0.25;
          const target = position + (event.key === "ArrowLeft" ? -step : step);
          // Seeking exactly to duration can advance the playlist or stall the
          // next seek in WebKit. Pause just inside the clip's last frame.
          if (target >= duration) {
            video.pause();
            if (position < duration - 0.01) seek(duration - 0.01);
          } else seek(target);
        }
        return;
      }
      if (event.repeat) return;
      if (event.code === "Space" || (event.key === "Enter" && drawingEditing)) {
        event.preventDefault();
        togglePlayback();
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
  }, [canNext, canPrevious, onNext, onPrevious, onMutedChange, soundOff, duration, drawingEditing]);

  const frameToggle = (
    <button
      type="button"
      className="secondary frameToggle"
      disabled={!duration || drawingEditing}
      aria-pressed={frames}
      aria-label={t("Frame stepping")}
      title={t("Frame stepping")}
      onClick={() => {
        if (!frames) player.current?.pause();
        inspectFrames(!frames);
      }}
    >
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="M6 4v16M18 4v16M2 9h4M2 15h4M18 9h4M18 15h4M10 9l4 3-4 3Z" />
      </svg>
    </button>
  );
  return (
    <div
      className={`viewer ${focusMode ? "focusPlayer" : ""}`}
      style={{ minHeight: inlineHeight ?? undefined }}
    >
      <div
        ref={fullscreenPlayer}
        className={`fullscreenPlayer${viewportFullscreen ? " viewportFullscreen" : ""}${fullscreen && !controlsVisible ? " fullscreenControlsHidden" : ""}`}
        role={viewportFullscreen ? "dialog" : undefined}
        aria-modal={viewportFullscreen || undefined}
        aria-label={viewportFullscreen ? t("Play preview") : undefined}
        tabIndex={viewportFullscreen ? -1 : undefined}
      >
        {playerHeader?.(frameToggle) ?? (
          <div className="sectionTitle">
            <h3>{film.title}</h3>
            <div className="playTitleMeta">
              {frameToggle}
              {playNumber !== undefined && totalPlays !== undefined && (
                <small
                  className="playPosition"
                  aria-label={terms.position(playNumber, totalPlays)}
                  title={terms.position(playNumber, totalPlays)}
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
                  aria-label={t(
                    forReview ? "Remove current play from review" : "Mark current play for review",
                  )}
                  title={t("Mark for team review")}
                  onClick={onToggleReview}
                >
                  <ActionIcon name="star" />
                </button>
              ) : (
                forReview && (
                  <span
                    className="reviewFlag"
                    role="img"
                    aria-label={t("Marked for team review")}
                    title={t("Marked for team review")}
                  >
                    <ActionIcon name="star" />
                  </span>
                )
              )}
              <ShortcutHelp canEdit={canEdit} />
            </div>
          </div>
        )}
        {onQuality &&
          film.preview_status !== undefined &&
          (preview || previewError || film.preview_status === "ready" || preparePreview) && (
            <div className="previewChoice">
              {previewError && <span role="alert">{t("Preview unavailable.")}</span>}
              {preview && <strong>{t("Mobile preview")}</strong>}
              {preview && film.status === "failed" ? (
                <>
                  <span role="status">{t("Full-quality processing failed.")}</span>
                  {processingCheck}
                  {retryProcessing && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={reviewDisabled}
                      onClick={retryProcessing}
                    >
                      {t("Retry processing")}
                    </button>
                  )}
                </>
              ) : preview && film.status !== "ready" && film.status !== "original" ? (
                <span role="status">{t("Preparing this play for playback…")}</span>
              ) : film.preview_status === "ready" ? (
                <>
                  <button
                    type="button"
                    className="secondary"
                    disabled={drawingEditing}
                    onClick={() => {
                      changingSource();
                      onQuality(!preview);
                    }}
                  >
                    {t(
                      preview
                        ? "Use full quality"
                        : previewError
                          ? "Retry preview"
                          : "Use mobile preview",
                    )}
                  </button>
                  {previewError && preparePreview && (
                    <button type="button" className="secondary" onClick={preparePreview}>
                      {t("Rebuild missing preview")}
                    </button>
                  )}
                </>
              ) : film.preview_status === "processing" || film.preview_status === "queued" ? (
                <span role="status">{t("Preparing mobile preview…")}</span>
              ) : (
                preparePreview && (
                  <>
                    {film.preview_status === "failed" && <span>{t("Preview unavailable.")}</span>}
                    {film.preview_status === "skipped" && (
                      <span>{t("Preview skipped. Check clip length and free space.")}</span>
                    )}
                    <button type="button" className="secondary" onClick={preparePreview}>
                      {t(film.preview_status ? "Retry preview" : "Prepare mobile preview")}
                    </button>
                  </>
                )
              )}
            </div>
          )}
        {frames && (
          <FrameControls
            key={film.id + ":" + preview}
            api={api}
            film={film.id}
            video={player}
            seek={seek}
            paused={paused}
            duration={duration}
            time={currentTime}
            preview={preview}
          />
        )}
        <video
          data-film-id={film.id}
          aria-label={t("Play preview")}
          className={!wideView && !fullscreen ? "inlineFilm" : undefined}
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
          autoPlay={autoPlay && !resume.current}
          playsInline
          preload="metadata"
          src={`${api}/api/films/${film.id}/${preview ? "preview" : "video"}`}
          onLoadedMetadata={(event) => {
            const restore = resume.current?.id === film.id ? resume.current : null;
            resume.current = null;
            event.currentTarget.playbackRate = restore?.rate ?? speed;
            const seconds = event.currentTarget.duration;
            setDuration(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
            if (Number.isFinite(seconds) && seconds > 0) onDuration?.(seconds);
            if (restore && Number.isFinite(seconds))
              event.currentTarget.currentTime = Math.max(
                0,
                Math.min(seconds - 0.001, restore.time),
              );
            if (restore ? restore.play : autoPlay)
              event.currentTarget
                .play()
                .catch(() =>
                  setError(t("Your browser paused automatic playback. Press Play to continue.")),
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
            if (nativeFullscreen.current) return;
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
          }}
          onEnded={() => {
            if (scrubbing.current || resumeAfterScrub.current) return;
            if (repeat) {
              replay();
              return;
            }
            onFinished?.();
          }}
          onError={() => {
            setDuration(0);
            if (preview && onPreviewError) {
              changingSource();
              onPreviewError();
              return;
            }
            setError(t("Playback failed. Try MP4 with H.264/AAC or browser-compatible WebM."));
            onPlaybackError?.();
          }}
        />
        <section className="replayBar" aria-label={t("Replay controls")}>
          <div className="replayTimeline">
            <output>{timelineTime(currentTime)}</output>
            <div
              className={`replaySeekTrack${drawingStopped ? " drawingPaused" : ""}`}
              ref={drawingTimeline}
            >
              <input
                type="range"
                aria-label={t("Playback position")}
                aria-valuetext={`${timestamp(currentTime)} ${locale === "de" ? "von" : "of"} ${timestamp(duration)}`}
                style={
                  {
                    "--play-progress": `${duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0}%`,
                  } as CSSProperties
                }
                min={0}
                max={duration || 1}
                step="any"
                value={Math.max(0, Math.min(duration, currentTime))}
                disabled={!duration}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  beginScrub();
                }}
                onPointerUp={finishScrub}
                onPointerCancel={finishScrub}
                onLostPointerCapture={finishScrub}
                onKeyDown={(event) => {
                  if (event.code === "Space" && !event.altKey && !event.ctrlKey && !event.metaKey) {
                    event.preventDefault();
                    if (!event.repeat) togglePlayback();
                    return;
                  }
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
            <span>{timelineTime(duration)}</span>
            {onDrawingDraft && (
              <VideoDrawings
                api={api}
                filmId={film.id}
                canEdit={canEdit}
                author={drawingAuthor}
                videoRef={player}
                timelineRef={drawingTimeline}
                rangeStart={0}
                rangeEnd={duration}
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
                aria-label={t(
                  wideView ? "Restore video and play information" : "Expand video to browser width",
                )}
                title={t(
                  wideView ? "Restore video and play information" : "Expand video to browser width",
                )}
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
              ref={fullscreenButton}
              className="secondary fullscreenToggle"
              disabled={!fullscreen && !duration}
              onClick={toggleFullscreen}
              aria-label={t(fullscreen ? "Exit fullscreen" : "Enter fullscreen")}
              title={t(fullscreen ? "Exit fullscreen" : "Enter fullscreen")}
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
                  aria-label={terms.previous}
                  title={terms.previous}
                >
                  <ControlIcon name="previous" />
                </button>
              )}
              <button
                type="button"
                className="secondary"
                disabled={!duration}
                onClick={() => seek((player.current?.currentTime ?? 0) - 5)}
                aria-label={t("Back 5 seconds")}
                title={t("Back 5 seconds")}
              >
                <ControlIcon name="back" />
              </button>
              <button
                type="button"
                className="replayPlay"
                disabled={!duration}
                onClick={togglePlayback}
                aria-label={paused ? (locale === "de" ? "Wiedergabe" : "Play") : t("Pause")}
                title={paused ? (locale === "de" ? "Wiedergabe" : "Play") : t("Pause")}
              >
                <ControlIcon name={paused ? "play" : "pause"} />
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!duration}
                onClick={() => seek((player.current?.currentTime ?? 0) + 5)}
                aria-label={t("Forward 5 seconds")}
                title={t("Forward 5 seconds")}
              >
                <ControlIcon name="forward" />
              </button>
              {onNext && (
                <button
                  type="button"
                  className="secondary"
                  disabled={!canNext}
                  onClick={onNext}
                  aria-label={terms.next}
                  title={terms.next}
                >
                  <ControlIcon name="next" />
                </button>
              )}
              <button
                type="button"
                className="secondary"
                disabled={!duration}
                onClick={replay}
                aria-label={t("Replay")}
                title={t("Replay")}
              >
                <ControlIcon name="replay" />
              </button>
            </div>
            <div className="replayOptions">
              <label>
                <select
                  aria-label={t("Playback speed")}
                  title={t("Playback speed")}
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
                <ActionIcon name="chevron" />
              </label>
              <button
                type="button"
                className="secondary repeatButton"
                disabled={!duration}
                aria-pressed={repeat}
                onClick={() => setRepeat((value) => !value)}
                aria-label={t("Repeat")}
                title={t(repeat ? "Repeat current video on (L)" : "Repeat current video off (L)")}
              >
                <ControlIcon name="repeat" />
              </button>
              <button
                type="button"
                className="secondary"
                aria-label={t(soundOff ? "Turn sound on" : "Turn sound off")}
                title={t(soundOff ? "Turn sound on" : "Turn sound off")}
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
        </section>
      </div>
      {!focusMode && film.notes && <p className="notes">{film.notes}</p>}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
