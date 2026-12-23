"use client";
import { useState, type CSSProperties } from "react";
import type { Branding } from "../../lib/types";
import { initials } from "./profile-avatar";
import "./organizations.css";

export function BrandMark({ name, brand, base }: { name: string; brand: Branding; base: string }) {
  const [failed, setFailed] = useState<string>();
  const src = brand.logo_version ? base + "/logo?v=" + encodeURIComponent(brand.logo_version) : "";
  const showLogo = src && failed !== src;
  return (
    <span
      aria-hidden="true"
      className={showLogo ? "clubMark" : "clubMark clubMarkInitials"}
      style={{ "--club-color": brand.color || "var(--theme-accent)" } as CSSProperties}
    >
      {showLogo ? (
        <img alt="" crossOrigin="use-credentials" src={src} onError={() => setFailed(src)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}
