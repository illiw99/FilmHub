import type { ReactNode } from "react";
import ActionIcon from "./action-icon";
import BrandMark from "./brand-mark";
import "./content-state.css";

export function LoadingState({
  label,
  kind = "list",
}: {
  label: string;
  kind?: "list" | "watch" | "comments" | "sessions";
}) {
  return (
    <div className="loadingState" data-kind={kind} role="status">
      <span className={kind === "sessions" ? "srOnly" : undefined}>{label}</span>
      <div aria-hidden="true" className="stateSkeleton">
        {kind === "watch" && <div className="skeletonFrame" />}
        {Array.from({ length: kind === "comments" ? 2 : 3 }, (_, index) => (
          <div key={index} className="skeletonRow">
            <span />
            <span />
            <span />
          </div>
        ))}
      </div>
    </div>
  );
}

// Render the same non-interactive shell during the switch request, navigation
// and initial library load. Never reuse the previous team's name or controls.
export function LibraryLoading({ label }: { label: string }) {
  return (
    <main className="filmApp startupScreen libraryLoading">
      <div className="appTopbar" aria-hidden="true">
        <div className="teamNavigation">
          <div className="teamBrand" aria-disabled="true">
            <BrandMark />
            <strong>Film Hub</strong>
          </div>
          <span className="skeletonTeam" />
        </div>
        <div className="skeletonAccount">
          <span />
          <span />
          <span />
        </div>
      </div>
      <div>
        <div className="skeletonTabs" aria-hidden="true">
          <span />
          <span />
        </div>
        <div className="skeletonSearch" aria-hidden="true">
          <span />
          <span />
        </div>
        <LoadingState kind="sessions" label={label} />
      </div>
    </main>
  );
}

export function EmptyState({
  title,
  hint,
  icon = "film",
  children,
}: {
  title: string;
  hint?: string;
  icon?: "film" | "search" | "team";
  children?: ReactNode;
}) {
  return (
    <div className="emptyState">
      <ActionIcon name={icon} />
      <div role="status">
        <strong>{title}</strong>
        {hint && <p>{hint}</p>}
      </div>
      {children}
    </div>
  );
}
