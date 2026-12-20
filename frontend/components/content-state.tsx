import type { ReactNode } from "react";
import ActionIcon from "./action-icon";
import "./content-state.css";

export function LoadingState({
  label,
  kind = "list",
}: {
  label: string;
  kind?: "list" | "watch" | "comments";
}) {
  return (
    <div className="loadingState" data-kind={kind} role="status">
      <span>{label}</span>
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
