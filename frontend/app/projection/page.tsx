"use client";
import { useEffect, useRef, useState } from "react";
import { normalizeApiUrl } from "../../lib/api-url";
import { useLocale } from "../../lib/locale";
import { usePresentation, type Frame } from "../../features/studio/presentation";
import StageFilm from "../../features/studio/stage-film";
import "../../features/studio/presentation.css";

// This route deliberately has no film library, board, cue or profile request.
export default function Projection() {
  const [target, setTarget] = useState<{ api: string; id: string }>();
  const [error, setError] = useState(false);
  const { t } = useLocale();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function bootstrap() {
      const id = location.hash.slice(1);
      if (!/^[a-zA-Z0-9_-]{20,128}$/.test(id)) throw new Error();
      const res = await fetch("/config", { signal, cache: "no-store" });
      if (!res.ok) throw new Error();
      const { apiUrl } = await res.json();
      if (!signal.aborted)
        setTarget({ id, api: normalizeApiUrl(apiUrl, location.hostname, location.origin) });
    }
    void bootstrap().catch(() => {
      if (!signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, []);
  return (
    <main className="projection">
      {target ? (
        <ProjectionScreen {...target} />
      ) : (
        <p role="status">{t(error ? "Projection unavailable." : "Loading…")}</p>
      )}
    </main>
  );
}
function ProjectionScreen({ api, id }: { api: string; id: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const { t } = useLocale();
  const { state, ended, failed } = usePresentation<Frame>(api + "/api/projection/" + id);
  if (ended || failed || !state)
    return (
      <p role="status">
        {t(ended ? "Projection unavailable." : failed ? "Reconnecting…" : "Loading…")}
      </p>
    );
  return (
    <StageFilm
      key={state.film_id}
      api={api}
      film={state.film_id}
      player={video}
      clock={state}
      layers={state.layers}
    />
  );
}
