import type { Film } from "../../_shared/types";
import { useLocale } from "../../_shared/locale";

export default function ConversionProgress({ film }: { film: Film }) {
  const { t, locale } = useLocale();
  if (film.status !== "queued" && film.status !== "processing") return null;
  const queued = film.status === "queued";
  const percent =
    typeof film.processing_progress === "number" && Number.isFinite(film.processing_progress)
      ? Math.min(99, Math.max(0, Math.floor(film.processing_progress)))
      : null;
  const label = queued
    ? t("Waiting to process")
    : percent === null
      ? t("Processing video…")
      : percent >= 99
        ? t("Finalizing video · 99%")
        : locale === "de"
          ? `Video wird konvertiert · ${percent}%`
          : `Converting video · ${percent}%`;
  return (
    <div className="conversionProgress">
      <div className="conversionProgressLabel">{label}</div>
      <progress
        max={100}
        value={queued ? 0 : (percent ?? undefined)}
        aria-label={`${film.title}: ${t("conversion progress")}`}
        aria-valuetext={label}
      />
    </div>
  );
}
