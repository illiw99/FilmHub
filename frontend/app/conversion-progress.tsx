import type { Film } from "./types";

export default function ConversionProgress({ film }: { film: Film }) {
  if (film.status !== "queued" && film.status !== "processing") return null;
  const queued = film.status === "queued";
  const percent =
    typeof film.processing_progress === "number" && Number.isFinite(film.processing_progress)
      ? Math.min(99, Math.max(0, Math.floor(film.processing_progress)))
      : null;
  const label = queued
    ? "Waiting to process"
    : percent === null
      ? "Processing video…"
      : percent >= 99
        ? "Finalizing video · 99%"
        : `Converting video · ${percent}%`;
  return (
    <div className="conversionProgress">
      <div className="conversionProgressLabel">{label}</div>
      <progress
        max={100}
        value={queued ? 0 : (percent ?? undefined)}
        aria-label={`${film.title}: conversion progress`}
        aria-valuetext={label}
      />
    </div>
  );
}
