"use client";
import { useWorkspace } from "../studio/workspaces";

import { useEffect, useState, type ReactNode } from "react";
import { useFields } from "../studio/fields";
import ActionIcon from "../../components/action-icon";
import { useLocale } from "../../lib/locale";

export type SessionView = "clips" | "data" | "comments" | "stats" | "breakdown";

// Mirrors the breakpoint where .reviewWorkspace switches to a side-by-side logger.
export function useCompactReview() {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1100px)");
    const update = () => setCompact(!query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return compact;
}

export default function SessionNavigation({
  compact,
  current,
  view,
  grouped,
  onSelect,
  children,
}: {
  compact: boolean;
  current: boolean;
  view: SessionView;
  grouped: boolean;
  onSelect: (view: SessionView) => void;
  children?: ReactNode;
}) {
  const { t, locale } = useLocale();
  const { terms } = useFields();
  const { tools } = useWorkspace();
  const breakdown = grouped && tools.includes("breakdown") && (
    <button
      type="button"
      className="sessionBreakdown"
      aria-pressed={view === "breakdown"}
      aria-label={t("Breakdown")}
      title={t("Breakdown")}
      onClick={() => onSelect("breakdown")}
    >
      {compact && <ActionIcon name="breakdown" />}
      <span>{t("Breakdown")}</span>
    </button>
  );
  return (
    <div
      className={`gameViews${compact ? " compactGameViews" : ""}`}
      role="group"
      aria-label={t("Session views")}
    >
      <button type="button" aria-pressed={view === "clips"} onClick={() => onSelect("clips")}>
        {t("Clips")}
      </button>
      {compact && current && (
        <>
          <button type="button" aria-pressed={view === "data"} onClick={() => onSelect("data")}>
            {locale === "de" ? t("Play data") : terms.singular + " data"}
          </button>
          {tools.includes("comments") && (
            <button
              type="button"
              aria-pressed={view === "comments"}
              onClick={() => onSelect("comments")}
            >
              {t("Discussion")}
            </button>
          )}
        </>
      )}
      {!compact && breakdown}
      {grouped && tools.includes("stats") && (
        <button type="button" aria-pressed={view === "stats"} onClick={() => onSelect("stats")}>
          {t("Stats")}
        </button>
      )}
      {compact && breakdown}
      {children}
    </div>
  );
}
