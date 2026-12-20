"use client";
import { useConfirm } from "../../components/confirmation";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { DrawingUpdate } from "./use-drawing-autosave";
import { apiJson } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";

type Point = { x: number; y: number };
type Tool = "freehand" | "line" | "arrow" | "rectangle" | "ellipse" | "text";
export type Shape = {
  id: string;
  type: Tool;
  color: string;
  width: number;
  style?: "solid" | "dashed" | "dash-dotted";
  points: Point[];
  text?: string | null;
  author?: string | null;
};
export type DrawingScene = {
  id: string;
  film_id: string;
  time_us: number;
  schema_version: 1;
  shapes: Shape[];
  revision: number;
  author: string;
  created_at: string;
  updated_at: string;
};
export type DrawingDraft = {
  key: string;
  pending?: boolean;
  scene?: DrawingScene;
  time_us: number;
  shapes: Shape[];
};
export type DrawingDrafts = Record<string, DrawingDraft>;

const timestamp = (us: number) => (us / 1000000).toFixed(3) + "s";
const same = (a: Shape[], b: Shape[]) => JSON.stringify(a) === JSON.stringify(b);

// Choose a contrasting surface for the selected RGB text color.
function lightTextSurface(color: string) {
  const channels = [1, 3, 5].map((offset) => {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722 < 0.18;
}

export default function VideoDrawings({
  api,
  filmId,
  canEdit,
  author,
  onPausedScene,
  onSession,
  exitRequest,
  update,
  saveError,
  onRetry,
  videoRef,
  timelineRef,
  rangeStart,
  rangeEnd,
  drafts,
  onDraft,
  onEditing,
}: {
  api: string;
  filmId: string;
  canEdit: boolean;
  author: string;
  onPausedScene: (time: number | null) => void;
  onSession: (id: string, key: string) => void;
  exitRequest: number;
  update?: DrawingUpdate;
  saveError?: string;
  onRetry: () => void;
  videoRef: RefObject<HTMLVideoElement | null>;
  timelineRef: RefObject<HTMLDivElement | null>;
  rangeStart: number;
  rangeEnd: number;
  drafts: DrawingDrafts;
  onDraft: (id: string, value?: DrawingDraft) => void;
  onEditing: (value: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const [scenes, setScenes] = useState<DrawingScene[]>([]);
  const [loadedFilm, setLoadedFilm] = useState("");
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState<DrawingScene | null>(null);
  const [anchor, setAnchor] = useState(0);
  const [tool, setTool] = useState<Tool>("freehand");
  const [textValue, setTextValue] = useState("");
  const [textBox, setTextBox] = useState<{ start: Point; end: Point; ready: boolean } | null>(null);
  const [color, setColor] = useState("#ffffff");
  const [width, setWidth] = useState(0.004);
  const [style, setStyle] = useState<"solid" | "dashed" | "dash-dotted">("solid");
  const [settings, setSettings] = useState(false);

  const shown = true;
  const busy = false;
  const [error, setError] = useState("");
  const [box, setBox] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [markerHost, setMarkerHost] = useState<HTMLDivElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [undo, setUndo] = useState<Shape[][]>([]);
  const [redo, setRedo] = useState<Shape[][]>([]);
  const pauseCallback = useRef(onPausedScene);
  pauseCallback.current = onPausedScene;
  const editorKey = useRef("");
  const sessionScene = useRef<DrawingScene | undefined>(undefined);
  const gesture = useRef<{
    start: Point;
    original: Shape[];
    shapeId: string;
    moving: boolean;
  } | null>(null);
  const working = useRef<Shape[]>([]);
  const presentedTime = useRef<number | null>(null);
  const consumed = useRef(new Set<string>());
  const requestedScene = useRef<DrawingScene | null>(null);
  useEffect(() => {
    setTextBox(null);
    setTextValue("");
  }, [editing, filmId, tool]);
  const candidateDraft = drafts[filmId];
  const draft =
    candidateDraft && (!editing || candidateDraft.key === editorKey.current)
      ? candidateDraft
      : undefined;
  // Autosave clears a completed draft alongside its update. Render that update
  // immediately, before the effect promotes it to the active scene, so shapes
  // keep their DOM identity and position through the handoff.
  const shapes =
    draft?.shapes ??
    (editing && update?.key === editorKey.current && update.scene
      ? update.scene.shapes
      : (active?.shapes ?? []));
  working.current = shapes;
  const latestUpdate = useRef(update);
  latestUpdate.current = update;
  const currentFilm = useRef(filmId);
  currentFilm.current = filmId;
  const editingRef = useRef(false);
  editingRef.current = editing;
  const sceneRef = useRef(scenes);
  sceneRef.current = loadedFilm === filmId ? scenes : [];
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    setScenes([]);
    setLoadedFilm("");
    setActive(null);
    setEditing(false);
    onEditing(false);
    setError("");

    setUndo([]);
    setRedo([]);
    consumed.current.clear();
    requestedScene.current = null;
    presentedTime.current = null;
    const controller = new AbortController();
    apiJson<DrawingScene[]>(api + "/api/films/" + filmId + "/drawings", {
      signal: controller.signal,
    })
      .then((items) => {
        if (!controller.signal.aborted) {
          const change = latestUpdate.current;
          const filtered = items.filter(
            (scene) => scene.id !== (change?.deletedId ?? change?.scene?.id),
          );
          setScenes(
            change?.scene
              ? [...filtered, change.scene].sort((a, b) => a.time_us - b.time_us)
              : filtered,
          );
          setLoadedFilm(filmId);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
    // Parent callback identities do not change the active film.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, filmId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setHost(video.parentElement);
    setMarkerHost(timelineRef.current);
    function resize() {
      if (!video) return;
      const parent = video.parentElement!.getBoundingClientRect(),
        rect = video.getBoundingClientRect();
      const ratio =
        video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      const w = Math.min(rect.width, rect.height * ratio),
        h = w / ratio;
      setBox({
        left: rect.left - parent.left + (rect.width - w) / 2,
        top: rect.top - parent.top + (rect.height - h) / 2,
        width: w,
        height: h,
      });
    }
    const observer = new ResizeObserver(resize);
    observer.observe(video);
    video.addEventListener("loadedmetadata", resize);
    // A decoded frame callback can arrive before the queued seeking event.
    // Keep that newly displayed frame if it already belongs to this seek.
    let presentedAtTime: number | null = null;
    const invalidateFrame = () => {
      if (presentedAtTime !== video.currentTime) presentedTime.current = null;
    };
    const clearFrame = () => {
      presentedAtTime = null;
      presentedTime.current = null;
    };
    video.addEventListener("seeking", invalidateFrame);
    video.addEventListener("emptied", clearFrame);
    let nativeFullscreen = Boolean(
      (video as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean })
        .webkitDisplayingFullscreen,
    );
    const nativeFullscreenStart = () => {
      nativeFullscreen = true;
      requestedScene.current = null;
    };
    const nativeFullscreenEnd = () => {
      nativeFullscreen = false;
      previous = video.currentTime - 0.00001;
      consumed.current.clear();
    };
    video.addEventListener("webkitbeginfullscreen", nativeFullscreenStart);
    video.addEventListener("webkitendfullscreen", nativeFullscreenEnd);
    window.addEventListener("resize", resize);
    document.addEventListener("fullscreenchange", resize);
    resize();
    let frame = 0;
    function observeFrame(_now: number, metadata: VideoFrameCallbackMetadata) {
      presentedTime.current = Math.round(metadata.mediaTime * 1000000);
      presentedAtTime = video!.currentTime;
      tick(metadata.mediaTime, true);
      frame = video!.requestVideoFrameCallback(observeFrame);
    }
    if (video.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(observeFrame);
    let previous = video.currentTime - 0.00001;
    function tick(now = video!.currentTime, exactFrame = false) {
      // iOS native fullscreen controls move the same video element outside the page.
      // Drawing markers must not pause or seek it while the user is seeking there.
      if (nativeFullscreen) {
        previous = now;
        return;
      }
      const items = sceneRef.current;
      if (now < previous - 0.05 && !requestedScene.current) consumed.current.clear();
      if (!video!.paused && !video!.seeking && !editingRef.current && shownRef.current) {
        const scene = items.find(
          (item) =>
            !consumed.current.has(item.id) &&
            item.time_us / 1000000 >= previous - 0.000001 &&
            item.time_us / 1000000 <= now + 0.000001,
        );
        if (scene) {
          consumed.current.add(scene.id);
          const target = scene.time_us / 1000000;
          const seekBack = !exactFrame || Math.abs(now - target) > 0.000002;
          requestedScene.current = seekBack ? scene : null;
          pauseCallback.current(target);
          video!.pause();
          if (seekBack) video!.currentTime = target;
          setActive(scene);
          previous = scene.time_us / 1000000;
          return;
        }
        pauseCallback.current(null);
        setActive(null);
      }
      previous = now;
    }
    function sought() {
      const now = video!.currentTime;
      if (nativeFullscreen) {
        previous = now - 0.00001;
        return;
      }
      const requested = requestedScene.current;
      requestedScene.current = null;
      if (requested && Math.abs(requested.time_us / 1000000 - now) < 0.0005) {
        consumed.current.add(requested.id);
        if (!editingRef.current) setActive(requested);
      } else {
        for (const item of sceneRef.current)
          if (item.time_us / 1000000 >= now - 0.001) consumed.current.delete(item.id);
        if (!editingRef.current)
          setActive(
            sceneRef.current.find((item) => Math.abs(item.time_us / 1000000 - now) < 0.0005) ??
              null,
          );
      }
      previous = now - 0.00001;
    }
    const timer = setInterval(() => {
      if (!video!.requestVideoFrameCallback || !video!.videoWidth) tick();
    }, 30);
    video.addEventListener("seeked", sought);

    return () => {
      clearInterval(timer);
      observer.disconnect();
      video.removeEventListener("loadedmetadata", resize);
      video.removeEventListener("seeking", invalidateFrame);
      video.removeEventListener("emptied", clearFrame);
      video.removeEventListener("webkitbeginfullscreen", nativeFullscreenStart);
      video.removeEventListener("webkitendfullscreen", nativeFullscreenEnd);
      window.removeEventListener("resize", resize);
      document.removeEventListener("fullscreenchange", resize);
      video.removeEventListener("seeked", sought);

      if (frame) video.cancelVideoFrameCallback(frame);
    };
  }, [videoRef, filmId]);

  useEffect(() => {
    pauseCallback.current(active && videoRef.current?.paused ? active.time_us / 1000000 : null);
  }, [active, editing, filmId, videoRef]);

  useEffect(() => {
    if (!update) return;
    if (update.scene) consumed.current.add(update.scene.id);
    const sameSession = editingRef.current && update.key === editorKey.current;
    if (sameSession) sessionScene.current = update.scene;
    setScenes((items) => {
      const next = items.filter((scene) => scene.id !== (update.deletedId ?? update.scene?.id));
      return update.scene ? [...next, update.scene].sort((a, b) => a.time_us - b.time_us) : next;
    });
    if (
      update.scene &&
      (sameSession ||
        Math.abs((videoRef.current?.currentTime ?? -1) - update.scene.time_us / 1000000) < 0.001)
    )
      setActive(update.scene);
    else if (update.deletedId)
      setActive((current) => (current?.id === update.deletedId ? null : current));
    if (update.resume && update.key === editorKey.current && active?.id === update.deletedId) {
      setEditing(false);
      onEditing(false);
      setSettings(false);
      const frame = requestAnimationFrame(() => {
        if (currentFilm.current === filmId && editorKey.current === update.key)
          videoRef.current?.play().catch(() => setError(t("Press Play to continue.")));
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [update, filmId]);

  useEffect(() => {
    if (gesture.current) {
      gesture.current = null;
      replace(working.current, false);
    }
    setEditing(false);
    onEditing(false);
    setSettings(false);
    if (active) consumed.current.add(active.id);
    // Exit is a playback command, not a dependency on scene/editor state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exitRequest]);

  useEffect(() => {
    function deletePoint(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        typeof event.key !== "string" ||
        event.key.toLowerCase() !== "d" ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        target?.closest("input,textarea,select,[contenteditable=true]") ||
        !canEdit ||
        editing ||
        !active ||
        videoRef.current?.closest("[hidden]") ||
        !videoRef.current?.paused ||
        (presentedTime.current !== active.time_us &&
          Math.abs(videoRef.current.currentTime - active.time_us / 1000000) > 0.001)
      )
        return;
      event.preventDefault();
      const key = crypto.randomUUID();
      editorKey.current = key;
      onSession(filmId, key);
      onDraft(filmId, { key, time_us: active.time_us, scene: active, shapes: [] });
    }
    window.addEventListener("keydown", deletePoint);
    return () => window.removeEventListener("keydown", deletePoint);
  }, [active, canEdit, editing, filmId, onDraft, onSession, videoRef]);

  function replace(next: Shape[], history = true) {
    if (history) {
      const previous = working.current;
      setUndo((items) => [...items.slice(-29), previous]);
      setRedo([]);
    }
    working.current = next;
    if (same(next, draft?.scene?.shapes ?? sessionScene.current?.shapes ?? [])) {
      onDraft(filmId);
      return;
    }
    onDraft(filmId, {
      key: draft?.key ?? editorKey.current,
      pending: gesture.current !== null,
      time_us: draft?.time_us ?? anchor,
      scene: draft?.scene ?? sessionScene.current,
      shapes: next,
    });
  }
  function acceptText() {
    if (!textBox?.ready) return;
    if (textValue.trim()) {
      const x = Math.min(textBox.start.x, textBox.end.x);
      const y = Math.min(textBox.start.y, textBox.end.y);
      replace([
        ...working.current,
        {
          id: crypto.randomUUID(),
          type: "text",
          color,
          width,
          style,
          points: [{ x, y }],
          text: textValue.trim(),
          author,
        },
      ]);
    }
    setTextBox(null);
    setTextValue("");
  }
  const confirm = useConfirm(JSON.stringify([filmId, draft?.key, canEdit]));
  async function open(scene?: DrawingScene) {
    const video = videoRef.current;
    if (!video || loadedFilm !== filmId) return;
    video.pause();
    editorKey.current = draft?.key ?? crypto.randomUUID();
    if (scene && draft?.scene?.id === scene.id) scene = undefined;
    if (!scene && draft) video.currentTime = draft.time_us / 1000000;
    if (scene) {
      if (
        draft &&
        !(await confirm(
          "Discard drawing",
          locale === "de"
            ? "Ungespeicherte Zeichnung verwerfen und andere Szene öffnen?"
            : "Discard this clip's unsaved drawing and open another scene?",
        ))
      )
        return;
      onDraft(filmId);
      editorKey.current = crypto.randomUUID();
      requestedScene.current = scene;
      consumed.current.add(scene.id);
      video.currentTime = scene.time_us / 1000000;
    }
    onSession(filmId, editorKey.current);
    const saved = scene ?? draft?.scene ?? null;
    sessionScene.current = saved ?? undefined;
    setActive(saved);
    setAnchor(
      scene?.time_us ??
        draft?.time_us ??
        presentedTime.current ??
        Math.round(video.currentTime * 1000000),
    );
    setEditing(true);
    onEditing(true);

    setUndo([]);
    setRedo([]);
    setError("");
  }
  function jump(scene: DrawingScene) {
    if (editing) {
      setEditing(false);
      onEditing(false);
    }
    const video = videoRef.current;
    if (video) {
      pauseCallback.current(scene.time_us / 1000000);
      video.pause();
      requestedScene.current = scene;
      consumed.current.add(scene.id);
      video.currentTime = scene.time_us / 1000000;
    }
    setActive(scene);
  }
  function point(event: React.PointerEvent<SVGSVGElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }
  const display = editing ? shapes : (active?.shapes ?? []);
  const visible = shown && (editing || active !== null);
  const deletingVisual = !saveError && !!draft?.scene && !draft.shapes.length;
  return (
    <>
      {canEdit && (
        <button
          type="button"
          className="secondary fullscreenToggle drawingPen"
          aria-label={t("Draw")}
          title={t(
            editing
              ? "Close drawing tools"
              : draft
                ? "Continue unsaved drawing"
                : "Draw on this frame",
          )}
          disabled={busy || loadedFilm !== filmId}
          aria-pressed={editing}
          onClick={() => {
            if (editing) {
              setEditing(false);
              onEditing(false);
              return;
            }
            onRetry();
            const time = videoRef.current?.currentTime ?? 0;
            const atFrame =
              active && Math.abs(active.time_us / 1000000 - time) < 0.001
                ? active
                : scenes.find(
                    (scene) =>
                      scene.time_us === presentedTime.current ||
                      Math.abs(scene.time_us / 1000000 - time) < 0.001,
                  );
            open(atFrame);
          }}
        >
          <DrawingIcon name="pen" />
          {draft && <span className="drawingDirty" aria-hidden="true" />}
        </button>
      )}
      {(saveError || error) && (
        <span className="drawingError" role="alert">
          {saveError || error}
        </span>
      )}
      {markerHost &&
        rangeEnd > rangeStart &&
        createPortal(
          <div className="drawingMarkers">
            {[...new Set(scenes.map((scene) => scene.time_us))]
              .filter((time) => time / 1000000 >= rangeStart && time / 1000000 <= rangeEnd)
              .map((time) => {
                const group = scenes.filter((scene) => scene.time_us === time);
                return (
                  <button
                    type="button"
                    key={time}
                    className={`drawingDot${deletingVisual && group.some((scene) => scene.id === draft?.scene?.id) ? " drawingDeleting" : ""}`}
                    aria-label={
                      (locale === "de" ? "Zeichnung bei " : "Drawing at ") +
                      timestamp(time) +
                      (group.length > 1
                        ? " (" + group.length + (locale === "de" ? " Szenen)" : " scenes)")
                        : "")
                    }
                    title={
                      (locale === "de" ? "Zeichnung bei " : "Drawing at ") +
                      timestamp(time) +
                      (group.length > 1
                        ? locale === "de"
                          ? " · Erneut klicken für nächste Szene"
                          : " · Click again for next scene"
                        : "")
                    }
                    aria-pressed={active?.time_us === time}
                    style={{
                      left:
                        "calc(" +
                        ((time / 1000000 - rangeStart) / (rangeEnd - rangeStart)) * 100 +
                        "% + " +
                        (5 - 10 * ((time / 1000000 - rangeStart) / (rangeEnd - rangeStart))) +
                        "px)",
                    }}
                    onClick={() => {
                      const index = group.findIndex((scene) => scene.id === active?.id);
                      jump(group[(index + 1) % group.length]);
                    }}
                  />
                );
              })}
          </div>,
          markerHost,
        )}
      {host &&
        createPortal(
          <>
            {visible && (
              <svg
                className={
                  "drawingSurface" +
                  (editing ? " drawingEditable" : "") +
                  (deletingVisual ? " drawingDeleting" : "")
                }
                style={box}
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-label={t("Video drawing surface")}
                onPointerDown={(event) => {
                  if (!editing || busy || !canEdit) return;
                  if (textBox?.ready) {
                    event.preventDefault();
                    acceptText();
                    return;
                  }
                  event.preventDefault();
                  videoRef.current?.pause();
                  setSettings(false);
                  const start = point(event);
                  if (
                    working.current.length >= 100 ||
                    working.current.reduce((n, s) => n + s.points.length, 0) >= 4998
                  ) {
                    setError(t("Drawing limit reached."));
                    return;
                  }
                  if (tool === "text") {
                    setError("");
                    setTextValue("");
                    setTextBox({ start, end: start, ready: false });
                    event.currentTarget.setPointerCapture(event.pointerId);
                    return;
                  }
                  const shape: Shape = {
                    id: crypto.randomUUID(),
                    type: tool,
                    color,
                    width,
                    style,
                    points: [start, start],
                  };
                  gesture.current = {
                    start,
                    shapeId: shape.id,
                    original: working.current,
                    moving: false,
                  };
                  replace([...working.current, shape]);
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (textBox && !textBox.ready) {
                    setTextBox({ ...textBox, end: point(event) });
                    return;
                  }
                  const drag = gesture.current;
                  if (!drag || busy) return;
                  const end = point(event);
                  let next = working.current;
                  if (drag.moving) {
                    const original = drag.original.find((s) => s.id === drag.shapeId)!;
                    const dx = Math.max(
                      -Math.min(...original.points.map((p) => p.x)),
                      Math.min(
                        1 - Math.max(...original.points.map((p) => p.x)),
                        end.x - drag.start.x,
                      ),
                    );
                    const dy = Math.max(
                      -Math.min(...original.points.map((p) => p.y)),
                      Math.min(
                        1 - Math.max(...original.points.map((p) => p.y)),
                        end.y - drag.start.y,
                      ),
                    );
                    next = drag.original.map((s) =>
                      s.id === drag.shapeId
                        ? { ...s, points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
                        : s,
                    );
                  } else
                    next = next.map((s) =>
                      s.id !== drag.shapeId || s.type === "text"
                        ? s
                        : {
                            ...s,
                            points:
                              s.type === "freehand"
                                ? s.points.length < 1000 &&
                                  next.reduce((n, s) => n + s.points.length, 0) < 5000
                                  ? [...s.points, end]
                                  : s.points
                                : [drag.start, end],
                          },
                    );
                  replace(next, false);
                }}
                onPointerUp={() => {
                  if (textBox && !textBox.ready) {
                    setTextBox({ ...textBox, ready: true });
                    return;
                  }
                  const drag = gesture.current;
                  if (drag?.moving) {
                    setUndo((items) => [...items.slice(-29), drag.original]);
                    setRedo([]);
                  }
                  gesture.current = null;
                  replace(working.current, false);
                }}
                onPointerCancel={() => {
                  setTextBox(null);
                  const original = gesture.current?.original;
                  gesture.current = null;
                  if (original) replace(original, false);
                }}
              >
                {display.map((shape) => {
                  const a = shape.points[0],
                    b = shape.points[shape.points.length - 1];
                  const common = {
                    stroke: shape.color,
                    strokeWidth: shape.width * 1000,
                    strokeDasharray:
                      shape.style === "dashed"
                        ? `18 ${Math.max(12, shape.width * 1500)}`
                        : shape.style === "dash-dotted"
                          ? `18 ${Math.max(10, shape.width * 1250)} 2 ${Math.max(10, shape.width * 1250)}`
                          : undefined,
                    fill: "none",
                    strokeLinecap: "round" as const,
                    strokeLinejoin: "round" as const,
                  };
                  return (
                    <g key={shape.id} data-shape={shape.id}>
                      {shape.type === "freehand" ? (
                        <polyline
                          {...common}
                          points={shape.points.map((p) => p.x * 1000 + "," + p.y * 1000).join(" ")}
                        />
                      ) : shape.type === "rectangle" ? (
                        <rect
                          {...common}
                          x={Math.min(a.x, b.x) * 1000}
                          y={Math.min(a.y, b.y) * 1000}
                          width={Math.abs(b.x - a.x) * 1000}
                          height={Math.abs(b.y - a.y) * 1000}
                        />
                      ) : shape.type === "ellipse" ? (
                        <ellipse
                          {...common}
                          cx={(a.x + b.x) * 500}
                          cy={(a.y + b.y) * 500}
                          rx={Math.abs(b.x - a.x) * 500}
                          ry={Math.abs(b.y - a.y) * 500}
                        />
                      ) : shape.type === "text" ? null : (
                        <>
                          <line
                            {...common}
                            x1={a.x * 1000}
                            y1={a.y * 1000}
                            x2={b.x * 1000}
                            y2={b.y * 1000}
                          />
                          {shape.type === "arrow" && (
                            <path
                              {...common}
                              d={(() => {
                                const angle = Math.atan2(b.y - a.y, b.x - a.x),
                                  len = 0.025;
                                return (
                                  "M" +
                                  (b.x - len * Math.cos(angle - 0.5)) * 1000 +
                                  "," +
                                  (b.y - len * Math.sin(angle - 0.5)) * 1000 +
                                  " L" +
                                  b.x * 1000 +
                                  "," +
                                  b.y * 1000 +
                                  " L" +
                                  (b.x - len * Math.cos(angle + 0.5)) * 1000 +
                                  "," +
                                  (b.y - len * Math.sin(angle + 0.5)) * 1000
                                );
                              })()}
                            />
                          )}
                        </>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
            {visible && (
              <div className="drawingCards" style={box}>
                {display
                  .filter((shape) => shape.type === "text")
                  .map((shape) => (
                    <div
                      key={shape.id}
                      className={"drawingCard" + (editing ? " drawingCardEditable" : "")}
                      data-card={shape.id}
                      data-light-surface={lightTextSurface(shape.color)}
                      style={{
                        left: `min(${shape.points[0].x * 100}%, max(0px, 100% - 220px))`,
                        top: `min(${shape.points[0].y * 100}%, max(0px, 100% - min(150px, 100%)))`,
                        color: shape.color,
                      }}
                      onPointerDown={(event) => {
                        if (!editing || !canEdit || (event.target as HTMLElement).closest("button"))
                          return;
                        event.stopPropagation();
                        event.preventDefault();
                        const rect = event.currentTarget.parentElement!.getBoundingClientRect();
                        const card = event.currentTarget.getBoundingClientRect();
                        const original = working.current;
                        gesture.current = {
                          start: { x: event.clientX, y: event.clientY },
                          original,
                          shapeId: shape.id,
                          moving: true,
                        };
                        event.currentTarget.setPointerCapture(event.pointerId);
                        event.currentTarget.dataset.startX = String(
                          (card.left - rect.left) / rect.width,
                        );
                        event.currentTarget.dataset.startY = String(
                          (card.top - rect.top) / rect.height,
                        );
                      }}
                      onPointerMove={(event) => {
                        const drag = gesture.current;
                        if (!drag?.moving || drag.shapeId !== shape.id) return;
                        const parent = event.currentTarget.parentElement!.getBoundingClientRect();
                        const card = event.currentTarget.getBoundingClientRect();
                        const x = Math.max(
                          0,
                          Math.min(
                            (parent.width - card.width) / parent.width,
                            Number(event.currentTarget.dataset.startX) +
                              (event.clientX - drag.start.x) / parent.width,
                          ),
                        );
                        const y = Math.max(
                          0,
                          Math.min(
                            (parent.height - Math.min(150, parent.height)) / parent.height,
                            Number(event.currentTarget.dataset.startY) +
                              (event.clientY - drag.start.y) / parent.height,
                          ),
                        );
                        replace(
                          drag.original.map((item) =>
                            item.id === shape.id ? { ...item, points: [{ x, y }] } : item,
                          ),
                          false,
                        );
                      }}
                      onPointerUp={() => {
                        const drag = gesture.current;
                        if (!drag?.moving || drag.shapeId !== shape.id) return;
                        gesture.current = null;
                        if (!same(drag.original, working.current)) {
                          setUndo((items) => [...items.slice(-29), drag.original]);
                          setRedo([]);
                        }
                        replace(working.current, false);
                      }}
                      onPointerCancel={() => {
                        const drag = gesture.current;
                        gesture.current = null;
                        if (drag) replace(drag.original, false);
                      }}
                    >
                      <div className="drawingCardHeader">
                        <span>{shape.author || active?.author || author}</span>
                        {editing && canEdit && (
                          <button
                            type="button"
                            aria-label={
                              locale === "de" ? "Textanmerkung löschen" : "Delete text annotation"
                            }
                            onClick={() =>
                              replace(working.current.filter((item) => item.id !== shape.id))
                            }
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <div className="drawingCardText">{shape.text}</div>
                    </div>
                  ))}
              </div>
            )}
            {editing && tool === "text" && textBox && (
              <div
                className="drawingTextBox"
                onMouseDown={(event) => {
                  // WebKit can synthesize a mouse press on the new editor's
                  // padding after a placement tap. Keep textarea focus until
                  // the user taps outside, without blocking text selection.
                  if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
                }}
                data-light-surface={lightTextSurface(color)}
                style={{
                  left:
                    box.left +
                    Math.min(
                      Math.min(textBox.start.x, textBox.end.x) * box.width,
                      Math.max(0, box.width - 220),
                    ),
                  top:
                    box.top +
                    Math.min(
                      Math.min(textBox.start.y, textBox.end.y) * box.height,
                      Math.max(0, box.height - 150),
                    ),
                  width: Math.min(box.width, 220),
                  height: Math.min(box.height, 150),
                  pointerEvents: textBox.ready ? "auto" : "none",
                }}
              >
                {textBox.ready && (
                  <>
                    <div className="drawingCardHeader">
                      <span>{author}</span>
                      <button
                        type="button"
                        aria-label={
                          locale === "de" ? "Textanmerkung verwerfen" : "Discard text annotation"
                        }
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setTextBox(null);
                          setTextValue("");
                        }}
                      >
                        ×
                      </button>
                    </div>
                    <textarea
                      autoFocus
                      aria-label={t("Annotation text")}
                      value={textValue}
                      maxLength={240}
                      style={{ color }}
                      onChange={(event) => setTextValue(event.target.value)}
                      onBlur={acceptText}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          setTextBox(null);
                          setTextValue("");
                        }
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          event.stopPropagation();
                          acceptText();
                        }
                      }}
                    />
                  </>
                )}
              </div>
            )}
            {editing && (
              <div className="drawingToolbar" aria-label={t("Drawing tools")}>
                <span className="srOnly">
                  {locale === "de" ? "Freihandzeichnung bei" : "Freehand drawing at"}{" "}
                  {timestamp(draft?.time_us ?? anchor)}
                </span>
                <button
                  type="button"
                  aria-label={t("Pen settings")}
                  title={t("Pen settings")}
                  aria-expanded={settings}
                  onClick={() => setSettings((value) => !value)}
                >
                  <span className="penSample" style={{ backgroundColor: color }} />
                </button>
                <button
                  type="button"
                  aria-label={t("Draw freehand")}
                  title={t("Draw freehand")}
                  aria-pressed={tool === "freehand"}
                  onClick={() => {
                    setSettings(false);
                    setTool("freehand");
                  }}
                >
                  <DrawingIcon name="pen" />
                </button>
                <button
                  type="button"
                  aria-label={t("Add text annotation")}
                  title={t("Add text annotation")}
                  aria-pressed={tool === "text"}
                  onClick={() => {
                    setSettings(false);
                    setTool("text");
                  }}
                >
                  <strong aria-hidden="true">T</strong>
                </button>
                {settings && (
                  <div className="drawingPenSettings">
                    <div className="penColors">
                      {["#ffffff", "#15171c", "#ff384c", "#ffcc00", "#32dc82", "#36adff"].map(
                        (c) => (
                          <button
                            type="button"
                            key={c}
                            aria-label={t("Drawing color") + " " + c}
                            aria-pressed={color === c}
                            style={{ background: c }}
                            onClick={() => setColor(c)}
                          />
                        ),
                      )}
                      <input
                        type="color"
                        aria-label={t("Drawing color")}
                        value={color}
                        onChange={(event) => setColor(event.target.value)}
                      />
                    </div>
                    <div className="penWidth">
                      <i />
                      <input
                        type="range"
                        min="1"
                        max="30"
                        step="1"
                        aria-label={t("Stroke width")}
                        value={Math.round(width * 1000)}
                        onChange={(event) => setWidth(Number(event.target.value) / 1000)}
                      />
                      <i />
                    </div>
                    <div role="group" aria-label={t("Stroke style")}>
                      {(["solid", "dashed", "dash-dotted"] as const).map((kind, index) => (
                        <button
                          type="button"
                          key={kind}
                          aria-label={t((["Solid", "Dashed", "Dash-dotted"] as const)[index])}
                          aria-pressed={style === kind}
                          onClick={() => setStyle(kind)}
                        >
                          <svg aria-hidden="true" viewBox="0 0 56 18" width="56" height="18">
                            <path
                              d="M5 9H51"
                              stroke="currentColor"
                              strokeWidth={2 + width * 135}
                              strokeLinecap="round"
                              strokeDasharray={[undefined, "8 10", "9 8 1 8"][index]}
                            />
                          </svg>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  aria-label={t("Undo")}
                  title={t("Undo")}
                  disabled={busy || !undo.length}
                  onClick={() => {
                    const last = undo[undo.length - 1],
                      previous = working.current;
                    setUndo((items) => items.slice(0, -1));
                    setRedo((items) => [...items, previous]);
                    replace(last, false);
                  }}
                >
                  <DrawingIcon name="undo" />
                </button>
                <button
                  type="button"
                  aria-label={t("Redo")}
                  title={t("Redo")}
                  disabled={busy || !redo.length}
                  onClick={() => {
                    const last = redo[redo.length - 1],
                      previous = working.current;
                    setRedo((items) => items.slice(0, -1));
                    setUndo((items) => [...items, previous]);
                    replace(last, false);
                  }}
                >
                  <DrawingIcon name="redo" />
                </button>
                <button
                  type="button"
                  aria-label={t("Clear")}
                  title={t("Clear drawing")}
                  disabled={busy || !shapes.length}
                  onClick={() => replace([])}
                >
                  <DrawingIcon name="clear" />
                </button>
              </div>
            )}
          </>,
          host,
        )}
    </>
  );
}

function DrawingIcon({ name }: { name: "pen" | "undo" | "redo" | "clear" | "save" | "close" }) {
  const paths = {
    pen: "m4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4",
    undo: "M9 5 3 11l6 6M3 11h11a6 6 0 0 1 0 12",
    redo: "m15 5 6 6-6 6m6-6H10a6 6 0 0 0 0 12",
    clear: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
    save: "m5 12 4 4L19 6",
    close: "m6 6 12 12M6 18 18 6",
  };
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
      <path d={paths[name]} />
    </svg>
  );
}
