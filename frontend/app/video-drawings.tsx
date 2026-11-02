"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { apiJson } from "./api-client";

type Point = { x: number; y: number };
type Tool = "freehand" | "line" | "arrow" | "rectangle" | "ellipse" | "text";
export type Shape = {
  id: string;
  type: Tool;
  color: string;
  width: number;
  points: Point[];
  text?: string | null;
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
export type DrawingDraft = { scene?: DrawingScene; time_us: number; shapes: Shape[] };
export type DrawingDrafts = Record<string, DrawingDraft>;
const tools: Tool[] = ["freehand", "arrow", "line", "rectangle", "ellipse", "text"];
const timestamp = (us: number) => (us / 1000000).toFixed(3) + "s";
const same = (a: Shape[], b: Shape[]) => JSON.stringify(a) === JSON.stringify(b);

export default function VideoDrawings({
  api,
  filmId,
  canEdit,
  videoRef,
  drafts,
  onDraft,
  onEditing,
}: {
  api: string;
  filmId: string;
  canEdit: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  drafts: DrawingDrafts;
  onDraft: (id: string, value?: DrawingDraft) => void;
  onEditing: (value: boolean) => void;
}) {
  const [scenes, setScenes] = useState<DrawingScene[]>([]);
  const [loadedFilm, setLoadedFilm] = useState("");
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState<DrawingScene | null>(null);
  const [anchor, setAnchor] = useState(0);
  const [tool, setTool] = useState<Tool | "select">("arrow");
  const [color, setColor] = useState("#ffcc00");
  const [width, setWidth] = useState(0.004);
  const [text, setText] = useState("");
  const [selected, setSelected] = useState("");
  const [shown, setShown] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [box, setBox] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [undo, setUndo] = useState<Shape[][]>([]);
  const [redo, setRedo] = useState<Shape[][]>([]);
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
  const draft = drafts[filmId];
  const shapes = draft?.shapes ?? (editing ? (active?.shapes ?? []) : (active?.shapes ?? []));
  working.current = shapes;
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
    setSelected("");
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
          setScenes(items);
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
    const invalidateFrame = () => {
      presentedTime.current = null;
    };
    video.addEventListener("seeking", invalidateFrame);
    window.addEventListener("resize", resize);
    document.addEventListener("fullscreenchange", resize);
    resize();
    let frame = 0;
    function observeFrame(_now: number, metadata: VideoFrameCallbackMetadata) {
      presentedTime.current = Math.round(metadata.mediaTime * 1000000);
      frame = video!.requestVideoFrameCallback(observeFrame);
    }
    if (video.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(observeFrame);
    let previous = video.currentTime - 0.00001;
    function tick() {
      const now = video!.currentTime;
      const items = sceneRef.current;
      if (now < previous - 0.05) consumed.current.clear();
      if (!video!.paused && !video!.seeking && !editingRef.current && shownRef.current) {
        const scene = items.find(
          (item) =>
            !consumed.current.has(item.id) &&
            item.time_us / 1000000 >= previous - 0.000001 &&
            item.time_us / 1000000 <= now + 0.000001,
        );
        if (scene) {
          consumed.current.add(scene.id);
          requestedScene.current = scene;
          video!.pause();
          video!.currentTime = scene.time_us / 1000000;
          setActive(scene);
          previous = scene.time_us / 1000000;
          return;
        }
        setActive(null);
      }
      previous = now;
    }
    function sought() {
      const now = video!.currentTime;
      const requested = requestedScene.current;
      requestedScene.current = null;
      if (requested && Math.abs(requested.time_us / 1000000 - now) < 0.0005) {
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
    const timer = setInterval(tick, 30);
    video.addEventListener("seeked", sought);

    return () => {
      clearInterval(timer);
      observer.disconnect();
      video.removeEventListener("loadedmetadata", resize);
      video.removeEventListener("seeking", invalidateFrame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("fullscreenchange", resize);
      video.removeEventListener("seeked", sought);

      if (frame) video.cancelVideoFrameCallback(frame);
    };
  }, [videoRef, filmId]);

  function replace(next: Shape[], history = true) {
    if (history) {
      const previous = working.current;
      setUndo((items) => [...items.slice(-29), previous]);
      setRedo([]);
    }
    working.current = next;
    if (same(next, draft?.scene?.shapes ?? active?.shapes ?? [])) {
      onDraft(filmId);
      return;
    }
    onDraft(filmId, {
      time_us: draft?.time_us ?? anchor,
      scene: draft?.scene ?? active ?? undefined,
      shapes: next,
    });
  }
  function open(scene?: DrawingScene) {
    const video = videoRef.current;
    if (!video || loadedFilm !== filmId) return;
    video.pause();
    if (!scene && draft) video.currentTime = draft.time_us / 1000000;
    if (scene) {
      if (draft && !window.confirm("Discard this clip's unsaved drawing and open another scene?"))
        return;
      onDraft(filmId);
      requestedScene.current = scene;
      consumed.current.add(scene.id);
      video.currentTime = scene.time_us / 1000000;
    }
    const saved = scene ?? draft?.scene ?? null;
    setActive(saved);
    setAnchor(
      scene?.time_us ??
        draft?.time_us ??
        presentedTime.current ??
        Math.round(video.currentTime * 1000000),
    );
    setEditing(true);
    onEditing(true);
    setShown(true);
    setSelected("");
    setUndo([]);
    setRedo([]);
    setError("");
  }
  async function save() {
    if (!draft || busy) return;
    const id = filmId;
    setBusy(true);
    setError("");
    try {
      const saved = await apiJson<DrawingScene>(
        api + "/api/films/" + id + "/drawings" + (draft.scene ? "/" + draft.scene.id : ""),
        {
          method: draft.scene ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            time_us: draft.time_us,
            schema_version: 1,
            shapes: draft.shapes,
            ...(draft.scene ? { revision: draft.scene.revision } : {}),
          }),
        },
      );
      if (currentFilm.current === id) {
        setScenes((items) =>
          [...items.filter((item) => item.id !== saved.id), saved].sort(
            (a, b) => a.time_us - b.time_us,
          ),
        );
        setActive(saved);
        setUndo([]);
        setRedo([]);
      }
      onDraft(id);
    } catch (e) {
      if (currentFilm.current === id)
        setError(e instanceof Error ? e.message : "Could not save drawing.");
    } finally {
      setBusy(false);
    }
  }
  async function removeScene() {
    if (!active || busy || !window.confirm("Delete this saved drawing scene?")) return;
    const scene = active,
      id = filmId;
    setBusy(true);
    setError("");
    try {
      await apiJson(
        api + "/api/films/" + id + "/drawings/" + scene.id + "?revision=" + scene.revision,
        { method: "DELETE" },
      );
      if (currentFilm.current === id) {
        setScenes((items) => items.filter((item) => item.id !== scene.id));
        setActive(null);
        setEditing(false);
        onEditing(false);
      }
      onDraft(id);
    } catch (e) {
      if (currentFilm.current === id)
        setError(e instanceof Error ? e.message : "Could not delete drawing.");
    } finally {
      setBusy(false);
    }
  }
  function jump(scene: DrawingScene) {
    if (editing) {
      setEditing(false);
      onEditing(false);
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      requestedScene.current = scene;
      consumed.current.add(scene.id);
      video.currentTime = scene.time_us / 1000000;
    }
    setActive(scene);
    setShown(true);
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
  return (
    <>
      <div className="drawingControls">
        {canEdit && (
          <button
            type="button"
            className="secondary"
            disabled={busy || loadedFilm !== filmId}
            aria-pressed={editing}
            onClick={() => (editing ? (setEditing(false), onEditing(false)) : open())}
          >
            ✎ Draw{draft ? " •" : ""}
          </button>
        )}
        <label>
          <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
          Drawings
        </label>
        {scenes.length > 0 && (
          <select
            aria-label="Saved drawing scenes"
            value={active?.id ?? ""}
            onChange={(e) => {
              const scene = scenes.find((item) => item.id === e.target.value);
              if (scene) jump(scene);
            }}
          >
            <option value="">Jump to drawing ({scenes.length})</option>
            {scenes.map((scene, i) => (
              <option key={scene.id} value={scene.id}>
                {i + 1} · {timestamp(scene.time_us)} · {scene.author}
              </option>
            ))}
          </select>
        )}
        {active && canEdit && !editing && (
          <button type="button" className="secondary" onClick={() => open(active)}>
            Edit drawing
          </button>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
      {host &&
        createPortal(
          <>
            {visible && (
              <svg
                className={"drawingSurface" + (editing ? " drawingEditable" : "")}
                style={box}
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-label="Video drawing surface"
                onPointerDown={(event) => {
                  if (!editing || busy || !canEdit) return;
                  event.preventDefault();
                  videoRef.current?.pause();
                  const start = point(event),
                    id =
                      (event.target as Element)
                        .closest("[data-shape]")
                        ?.getAttribute("data-shape") ?? "";
                  if (tool === "select") {
                    setSelected(id);
                    if (id)
                      gesture.current = {
                        start,
                        shapeId: id,
                        original: working.current,
                        moving: true,
                      };
                  } else {
                    if (
                      working.current.length >= 100 ||
                      working.current.reduce((n, s) => n + s.points.length, 0) >= 4998
                    ) {
                      setError("Drawing limit reached. Remove shapes or save a separate scene.");
                      return;
                    }
                    if (tool === "text" && !text.trim()) {
                      setError("Enter drawing text first.");
                      return;
                    }
                    const shape: Shape = {
                      id: crypto.randomUUID(),
                      type: tool,
                      color,
                      width,
                      points: tool === "text" ? [start] : [start, start],
                      ...(tool === "text" ? { text: text.trim() } : {}),
                    };
                    gesture.current = {
                      start,
                      shapeId: shape.id,
                      original: working.current,
                      moving: false,
                    };
                    replace([...working.current, shape]);
                    setSelected(shape.id);
                  }
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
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
                  const drag = gesture.current;
                  if (drag?.moving) {
                    setUndo((items) => [...items.slice(-29), drag.original]);
                    setRedo([]);
                  }
                  gesture.current = null;
                }}
                onPointerCancel={() => {
                  if (gesture.current) replace(gesture.current.original, false);
                  gesture.current = null;
                }}
              >
                {display.map((shape) => {
                  const a = shape.points[0],
                    b = shape.points[shape.points.length - 1];
                  const common = {
                    stroke: shape.color,
                    strokeWidth: shape.width * 1000,
                    fill: "none",
                    strokeLinecap: "round" as const,
                    strokeLinejoin: "round" as const,
                  };
                  return (
                    <g
                      key={shape.id}
                      data-shape={shape.id}
                      opacity={editing && selected && selected !== shape.id ? 0.65 : 1}
                    >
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
                      ) : shape.type === "text" ? (
                        <text x={a.x * 1000} y={a.y * 1000} fill={shape.color} fontSize="28">
                          {shape.text}
                        </text>
                      ) : (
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
            {editing && (
              <div className="drawingToolbar" aria-label="Drawing tools">
                <strong>
                  {timestamp(draft?.time_us ?? anchor)}
                  {draft ? " · Unsaved" : ""}
                </strong>
                <select
                  aria-label="Drawing tool"
                  value={tool}
                  disabled={busy}
                  onChange={(e) => setTool(e.target.value as Tool | "select")}
                >
                  <option value="select">Select / move</option>
                  {tools.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <input
                  type="color"
                  aria-label="Drawing color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
                <select
                  aria-label="Stroke width"
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                >
                  <option value=".002">Thin</option>
                  <option value=".004">Medium</option>
                  <option value=".008">Thick</option>
                </select>
                {tool === "text" && (
                  <input
                    aria-label="Drawing text"
                    maxLength={240}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                )}
                <button
                  type="button"
                  disabled={busy || !undo.length}
                  onClick={() => {
                    const last = undo[undo.length - 1];
                    setUndo((items) => items.slice(0, -1));
                    const previous = working.current;
                    setRedo((items) => [...items, previous]);
                    replace(last, false);
                  }}
                >
                  Undo
                </button>
                <button
                  type="button"
                  disabled={busy || !redo.length}
                  onClick={() => {
                    const last = redo[redo.length - 1];
                    setRedo((items) => items.slice(0, -1));
                    const previous = working.current;
                    setUndo((items) => [...items, previous]);
                    replace(last, false);
                  }}
                >
                  Redo
                </button>
                <button
                  type="button"
                  disabled={busy || !selected}
                  onClick={() => {
                    replace(shapes.filter((s) => s.id !== selected));
                    setSelected("");
                  }}
                >
                  Delete shape
                </button>
                <button type="button" disabled={busy || !shapes.length} onClick={() => replace([])}>
                  Clear
                </button>
                <button
                  type="button"
                  disabled={busy || !draft || same(draft.shapes, draft.scene?.shapes ?? [])}
                  onClick={save}
                >
                  Save drawing
                </button>
                {draft && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      onDraft(filmId);
                      setUndo([]);
                      setRedo([]);
                    }}
                  >
                    Discard changes
                  </button>
                )}
                {active && (
                  <button type="button" disabled={busy} onClick={removeScene}>
                    Delete scene
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    onEditing(false);
                  }}
                >
                  Done
                </button>
              </div>
            )}
          </>,
          host,
        )}
    </>
  );
}
