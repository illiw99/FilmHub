"use client";

import { useId, type FocusEvent, type ReactNode } from "react";
import ActionIcon from "../../components/action-icon";
import { useLocale } from "../../lib/locale";

export function ReportHelp({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const { t } = useLocale();
  return (
    <>
      <button
        type="button"
        className="secondary reportHelpButton"
        title={label}
        aria-label={label}
        popoverTarget={id}
      >
        <ActionIcon name="info" />
      </button>
      <section id={id} popover="auto" className="reportHelp" aria-label={label}>
        <div>
          <strong>{label}</strong>
          <button
            type="button"
            className="secondary"
            title={t("Close")}
            aria-label={t("Close")}
            popoverTarget={id}
            popoverTargetAction="hide"
          >
            <ActionIcon name="close" />
          </button>
        </div>
        {children}
      </section>
    </>
  );
}

// Native focus scrolling does not consistently account for sticky table cells.
// Only move the table's inner viewport; don't jump the film room or the player.
export function revealReportControl(event: FocusEvent<HTMLDivElement>) {
  const view = event.currentTarget;
  const control = event.target;
  const cell = control.closest("td");
  if (!cell) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== control) return;
    const frame = view.getBoundingClientRect();
    const header = cell.closest("table")?.tHead;
    const pinned = header?.rows[0].cells[0].getBoundingClientRect();
    if (!pinned || !view.clientWidth) return;
    const box = control.getBoundingClientRect();
    const right = frame.left + view.clientLeft + view.clientWidth - 4;
    const left = pinned.right + 4;
    if (box.left < left) view.scrollLeft += box.left - left;
    else if (box.right > right) view.scrollLeft += box.right - right;
    const top = pinned.bottom + 3;
    const bottom = frame.top + view.clientTop + view.clientHeight - 3;
    if (box.top < top) view.scrollTop += box.top - top;
    else if (box.bottom > bottom) view.scrollTop += box.bottom - bottom;
  });
}
