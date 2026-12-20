"use client";

import { useLocale } from "../lib/locale";
import BrandMark from "./brand-mark";

export default function BrandHome({
  team,
  onHome,
  disabled = false,
}: {
  team?: string;
  onHome?: () => void;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  return (
    <a
      className="teamBrand"
      href="/"
      title={t("Film Hub home")}
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        // Keep ordinary browser navigation for guests and modified clicks.
        if (
          !onHome ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        if (!disabled) onHome();
      }}
    >
      <BrandMark />
      <strong>Film Hub</strong>
      {team && <span>{team}</span>}
    </a>
  );
}
