"use client";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { apiJson } from "../../_shared/api-client";
import type { DrawingDraft, DrawingDrafts, DrawingScene } from "./video-drawings";

export type DrawingUpdate = {
  key: string;
  scene?: DrawingScene;
  deletedId?: string;
  sequence: number;
  resume?: boolean;
};

export function useDrawingAutosave(
  api: string,
  scope: string,
  drafts: DrawingDrafts,
  setDrafts: Dispatch<SetStateAction<DrawingDrafts>>,
  availableFilms: { id: string; status: string }[],
  sessions: Record<string, string>,
) {
  const [updates, setUpdates] = useState<Record<string, DrawingUpdate>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [retryCount, setRetryCount] = useState(0);
  const latestDrafts = useRef(drafts);
  latestDrafts.current = drafts;
  const editorIntent = useRef(sessions);
  editorIntent.current = sessions;
  const available = useRef(availableFilms);
  available.current = availableFilms;
  const inFlight = useRef(new Set<string>());
  const failed = useRef(new WeakSet<DrawingDraft>());
  const generation = useRef(0);
  const previousScope = useRef(scope);
  if (previousScope.current !== scope) {
    previousScope.current = scope;
    generation.current += 1;
    inFlight.current = new Set();
    failed.current = new WeakSet();
  }
  useEffect(() => {
    setUpdates({});
    setErrors({});
  }, [scope]);
  useEffect(() => {
    if (!api || !scope) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const [id, draft] of Object.entries(drafts)) {
      if (
        draft.pending ||
        inFlight.current.has(id) ||
        failed.current.has(draft) ||
        (!draft.scene && !draft.shapes.length)
      )
        continue;
      const epoch = generation.current;
      timers.push(
        setTimeout(async () => {
          inFlight.current.add(id);
          const deleting = !!draft.scene && !draft.shapes.length;
          try {
            const url =
              api + "/api/films/" + id + "/drawings" + (draft.scene ? "/" + draft.scene.id : "");
            const scene = await apiJson<DrawingScene | undefined>(
              deleting ? url + "?revision=" + draft.scene!.revision : url,
              {
                method: deleting ? "DELETE" : draft.scene ? "PUT" : "POST",
                ...(deleting
                  ? {}
                  : {
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        time_us: draft.time_us,
                        schema_version: 1,
                        shapes: draft.shapes,
                        ...(draft.scene ? { revision: draft.scene.revision } : {}),
                      }),
                    }),
              },
            );
            if (epoch !== generation.current) return;
            setErrors((items) => ({ ...items, [id]: "" }));
            const resume = deleting && latestDrafts.current[id] === draft;
            setUpdates((items) => ({
              ...items,
              [id]: {
                key: draft.key,
                scene: deleting ? undefined : scene,
                deletedId: deleting ? draft.scene!.id : undefined,
                resume,
                sequence: (items[id]?.sequence ?? 0) + 1,
              },
            }));
            setDrafts((items) => {
              const current = items[id];
              const sameTarget = !!current?.scene?.id && current.scene.id === draft.scene?.id;
              if (editorIntent.current[id] && editorIntent.current[id] !== draft.key && !sameTarget)
                return items;
              if (!current) {
                if (!available.current.some((film) => film.id === id && film.status !== "deleting"))
                  return items;
                if (deleting && draft.scene)
                  return {
                    ...items,
                    [id]: { key: draft.key, time_us: draft.time_us, shapes: draft.scene.shapes },
                  };
                if (!scene) return items;
                return {
                  ...items,
                  [id]: {
                    key: draft.key,
                    scene,
                    time_us: draft.time_us,
                    shapes: draft.scene?.shapes ?? [],
                  },
                };
              }
              if (current.key !== draft.key && !sameTarget) return items;
              const next = { ...items };
              if (current === draft) delete next[id];
              else next[id] = { ...current, scene: deleting ? undefined : scene };
              return next;
            });
          } catch (e) {
            if (epoch !== generation.current) return;
            failed.current.add(draft);
            setErrors((items) => ({
              ...items,
              [id]:
                (e instanceof Error ? e.message : "Could not save drawing.") +
                " Your drawing is kept. Reopen the pen to retry.",
            }));
          } finally {
            if (epoch === generation.current) {
              inFlight.current.delete(id);
              setRetryCount((value) => value + 1);
            }
          }
        }, 300),
      );
    }
    return () => timers.forEach(clearTimeout);
  }, [api, scope, drafts, setDrafts, retryCount]);
  function retry(id: string) {
    const draft = drafts[id];
    if (draft) failed.current.delete(draft);
    setRetryCount((value) => value + 1);
  }
  return { updates, errors, retry };
}
