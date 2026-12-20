"use client";

import { useId } from "react";
import ActionIcon from "../../components/action-icon";
import { useAppearance } from "../../components/theme-toggle";
import { palettes, paletteNames, type Palette } from "../../lib/appearance";
import { useLocale } from "../../lib/locale";

// Render the same film room in each half. Both sides use the actual theme
// tokens, independent of the mode currently applied to the page.
function FilmRoomPreview({ palette }: { palette: Palette }) {
  return (
    <span className="paletteFrame" aria-hidden="true">
      {(["light", "dark"] as const).map((mode) => (
        <svg
          key={mode}
          className="palettePreview"
          data-theme={mode}
          data-palette={palette}
          viewBox="0 0 188 100"
          focusable="false"
        >
          <rect width="188" height="100" fill="var(--theme-bg)" />
          <g fill="var(--theme-surface)">
            <path d="M0 0H188V16H0Z" />
            <rect x="7" y="29" width="106" height="64" rx="4" />
            <rect x="118" y="29" width="63" height="64" rx="4" />
          </g>
          <g fill="var(--preview-tint)">
            <rect x="10" y="32" width="100" height="46" rx="3" />
            <rect x="122" y="34" width="55" height="15" rx="3" />
          </g>
          <g fill="var(--theme-accent)">
            <circle cx="10" cy="8" r="3.5" />
            <circle cx="176" cy="8" r="4" />
            <rect x="7" y="21" width="24" height="3" rx="1.5" />
            <path d="M25 32V78M48 32V78M72 32V78M95 32V78" stroke="currentColor" opacity=".15" />
            <path
              d="M10 41H110M10 69H110"
              stroke="currentColor"
              opacity=".27"
              strokeWidth="2.6"
              strokeDasharray="1 5"
            />
            <circle cx="60" cy="55" r="11" />
            <path d="M57 49.8L65.5 55 57 60.2Z" fill="var(--theme-surface)" />
            <path d="M15 83L20 86 15 89Z" />
            <circle cx="52" cy="86" r="3" />
          </g>
          <g strokeLinecap="round" fill="none">
            <path
              d="M18 8H44M130 39H165M130 58H159M130 77H170"
              stroke="var(--theme-muted)"
              strokeWidth="3.6"
            />
            <path
              d="M40 23H57M64 23H78M25 86H102M130 44H148M130 63H154M130 82H149M145 8H165"
              stroke="var(--theme-muted)"
              opacity=".42"
              strokeWidth="3"
            />
            <path d="M124 37V46M25 86H52" stroke="currentColor" strokeWidth="2.5" />
          </g>
        </svg>
      ))}
    </span>
  );
}

export default function PalettePicker() {
  const { t } = useLocale();
  const { theme, palette, setPalette } = useAppearance();
  const id = useId();
  return (
    <div className="palettePicker" role="group" aria-labelledby={id}>
      <div className="paletteHeading">
        <strong id={id}>{t("Color scheme")}</strong>
        <span className="paletteStatus" role="status">
          {t(paletteNames[palette])} · {t(theme === "dark" ? "Dark" : "Light")}
        </span>
      </div>
      <div className="paletteGrid">
        {palettes.map((id) => (
          <button
            type="button"
            className="paletteOption"
            key={id}
            aria-pressed={palette === id}
            onClick={() => setPalette(id)}
          >
            <FilmRoomPreview palette={id} />
            <span className="paletteCaption">
              {t(paletteNames[id])}
              <span className="paletteCheck">
                <ActionIcon name="check" />
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
