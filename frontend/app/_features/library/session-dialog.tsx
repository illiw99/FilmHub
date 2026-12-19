"use client";
import { Button } from "../../_shared/ui/ui";

import { useEffect, useRef, type ReactNode } from "react";
import { useLocale } from "../../_shared/locale";

export default function SessionDialog({
  title,
  busy,
  onClose,
  returnFocus,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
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
      setTimeout(() => previous?.focus(), 0);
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
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          {t("Close")}
        </Button>
      </header>
      {children}
    </dialog>
  );
}
