"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocale, type TranslationKey } from "../lib/locale";
import ActionIcon from "./action-icon";
import "./confirmation.css";

const shortLabels: Partial<Record<TranslationKey, TranslationKey>> = {
  "Delete team": "Delete",
  "Delete clip": "Delete",
  "Delete selected videos": "Delete",
  "Delete choice": "Delete",
  "Discard uploads": "Discard",
  "Discard preset changes": "Discard",
  "Discard drawing": "Discard",
  "Reset play statistics": "Reset",
};

type Request = {
  owner: symbol;
  action: TranslationKey;
  message: string;
  danger: boolean;
  opener: HTMLElement | null;
  resolve: (answer: boolean) => void;
};
type Controller = {
  ask: (options: Omit<Request, "resolve" | "opener">) => Promise<boolean>;
  dismiss: (owner?: symbol) => void;
};

const Confirmation = createContext<Controller | null>(null);

export function useConfirm(scope?: string) {
  const { ask, dismiss } = useContext(Confirmation)!;
  const owner = useMemo(() => Symbol(), [scope]);
  useLayoutEffect(() => () => dismiss(owner), [dismiss, owner]);
  return (action: TranslationKey, message: string, danger = true) =>
    ask({ owner, action, message, danger });
}

// A route or account change can leave hidden trees mounted. Revoke their prompts as well.
export function useConfirmationScope(scope: string) {
  const { dismiss } = useContext(Confirmation)!;
  useLayoutEffect(() => () => dismiss(), [scope, dismiss]);
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const pending = useRef<Request | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  function finish(item: Request, answer: boolean) {
    if (pending.current !== item) return;
    pending.current = null;
    setRequest(null);
    item.resolve(answer);
  }
  const controller = useMemo<Controller>(
    () => ({
      ask(options) {
        if (pending.current) return Promise.resolve(false);
        return new Promise<boolean>((resolve) => {
          const opener = trigger.current ?? (document.activeElement as HTMLElement | null);
          const item = { ...options, opener, resolve };
          pending.current = item;
          setRequest(item);
        });
      },
      dismiss(owner) {
        const item = pending.current;
        if (item && (!owner || item.owner === owner)) finish(item, false);
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    // Safari doesn't focus tapped buttons, and the player clears pointer focus for shortcuts.
    function remember(event: MouseEvent) {
      const button =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("button,a,select,input")
          : null;
      // Menu actions disappear when the dialog takes focus. Return to the stable control.
      const returnId = button?.dataset.confirmFocus;
      trigger.current = returnId ? (document.getElementById(returnId) ?? button) : button;
      requestAnimationFrame(() => {
        trigger.current = null;
      });
    }
    const cancel = () => controller.dismiss();
    document.addEventListener("click", remember, true);
    window.addEventListener("filmhub-session-expired", cancel);
    window.addEventListener("popstate", cancel);
    return () => {
      document.removeEventListener("click", remember, true);
      window.removeEventListener("filmhub-session-expired", cancel);
      window.removeEventListener("popstate", cancel);
      cancel();
    };
  }, [controller]);

  return (
    <Confirmation.Provider value={controller}>
      {children}
      {request &&
        createPortal(
          <ConfirmationDialog request={request} finish={finish} />,
          document.fullscreenElement ??
            document.querySelector(".viewportFullscreen") ??
            document.body,
        )}
    </Confirmation.Provider>
  );
}

function ConfirmationDialog({
  request,
  finish,
}: {
  request: Request;
  finish: (item: Request, answer: boolean) => void;
}) {
  const { t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    function blockBackgroundKeys(event: KeyboardEvent) {
      if (!(event.target instanceof Node && node.contains(event.target))) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("keydown", blockBackgroundKeys, true);
    node.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", blockBackgroundKeys, true);
      node.close();
      request.opener?.focus({ preventScroll: true });
    };
  }, [request]);

  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      className="confirmDialog"
      data-danger={request.danger}
      onCancel={(event) => {
        event.preventDefault();
        finish(request, false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) finish(request, false);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Tab") {
          event.preventDefault();
          const buttons = event.currentTarget.querySelectorAll("button");
          (document.activeElement === buttons[0] ? buttons[1] : buttons[0]).focus();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          finish(request, false);
        }
      }}
    >
      <div className="confirmContent">
        <h2 id="confirm-title">
          <ActionIcon name={request.danger ? "unavailable" : "info"} />
          {t(request.action)}
        </h2>
        <p className="confirmMessage" id="confirm-message">
          {request.message}
        </p>
        <div className="confirmButtons">
          <button
            ref={cancel}
            type="button"
            className="secondary"
            onClick={() => finish(request, false)}
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            className="primary confirmAction"
            onClick={() => finish(request, true)}
          >
            {t(shortLabels[request.action] ?? request.action)}
          </button>
        </div>
      </div>
    </dialog>
  );
}
