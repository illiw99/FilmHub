"use client";
import ActionIcon from "../../components/action-icon";
import { IconButton } from "../../components/ui";

import { useEffect, useRef, type ReactNode } from "react";
import { useLocale } from "../../lib/locale";

export default function SessionDialog({
  title,
  busy,
  onClose,
  returnFocus,
  fallbackFocusId,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
  fallbackFocusId?: string;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = returnFocus || (document.activeElement as HTMLElement | null);
    dialog?.showModal();
    return () => {
      dialog?.close();
      setTimeout(() => {
        if (previous?.isConnected) previous.focus();
        // An edited row may no longer match the library's active filters.
        else if (fallbackFocusId) document.getElementById(fallbackFocusId)?.focus();
      }, 0);
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="sessionDialog"
      aria-labelledby="session-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="dialogHeading">
        <h2 id="session-dialog-title">{title}</h2>
        <IconButton label={t("Close")} disabled={busy} onClick={onClose}>
          <ActionIcon name="close" />
        </IconButton>
      </header>
      {children}
    </dialog>
  );
}
