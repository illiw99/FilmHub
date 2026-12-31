"use client";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { Film } from "../../lib/types";
import { useLocale } from "../../lib/locale";
import { useWorkspace } from "./workspaces";
import { useRoster } from "./roster";
import MySnaps, { type Personal } from "./my-snaps";
import Questions, { useInbox } from "./questions";
import "./learning.css";
import Highlights from "./highlights";

type View =
  | { kind: "tags" | "ask"; source: string; seconds?: number }
  | { kind: "snaps" }
  | { kind: "questions"; id?: string };
type Controls = {
  show: (view: View) => void;
  account?: Personal;
  clips: boolean;
  discussion: boolean;
  unread: number;
  player: RefObject<HTMLVideoElement | null>;
};
const Context = createContext<Controls | null>(null);
export function useLearningPlayer(player: RefObject<HTMLVideoElement | null>, id: string) {
  const context = useContext(Context);
  const selected = context?.player;
  useEffect(() => {
    if (!selected) return;
    const element = player.current;
    selected.current = element;
    return () => {
      if (selected.current === element) selected.current = null;
    };
  }, [player, selected, id]);
}
export function LearningButtons() {
  const learning = useContext(Context);
  const { t } = useLocale();
  if (!learning) return null;
  return (
    <>
      {learning.clips && (
        <button
          type="button"
          className="secondary rosterButton"
          onClick={() => learning.show({ kind: "snaps" })}
        >
          {t("My snaps")}
        </button>
      )}
      {learning.clips && learning.account && <Highlights account={learning.account} />}
      {learning.discussion && (
        <button
          type="button"
          className="secondary rosterButton"
          onClick={() => learning.show({ kind: "questions" })}
        >
          {t("Questions")}
          {learning.unread > 0 && <strong aria-live="polite"> · {learning.unread}</strong>}
        </button>
      )}
    </>
  );
}
export function TagPlayers({ film }: { film: Film }) {
  const learning = useContext(Context);
  const { t } = useLocale();
  return (
    learning && (
      <button
        type="button"
        className="secondary participantButton"
        onClick={() => learning.show({ kind: "tags", source: film.id })}
      >
        {t("Tag players")}
      </button>
    )
  );
}
export function AskCoach({ film }: { film: Film }) {
  const learning = useContext(Context);
  const { t } = useLocale();
  if (!learning?.discussion) return null;
  return (
    <button
      type="button"
      className="secondary askCoach"
      onClick={() => {
        const player = learning.player.current;
        const valid = player?.dataset.filmId === film.id && player.duration > player.currentTime;
        learning.show({
          kind: "ask",
          source: film.id,
          seconds: valid ? Math.floor(player.currentTime * 1000) / 1000 : undefined,
        });
      }}
    >
      {t("Ask at this moment")}
    </button>
  );
}

type Props = {
  children: ReactNode;
  account?: Personal;
  enabled: boolean;
  edit: boolean;
  library: boolean;
};
const deepLink = () => new URLSearchParams(location.hash.slice(1)).get("question") || undefined;
export function LearningRoom({ children, account, enabled, edit, library }: Props) {
  const { owner, films } = useRoster();
  const { tools } = useWorkspace();
  const player = useRef<HTMLVideoElement>(null);
  const [panel, set] = useState<{ owner: string; view: View }>();
  const discussion = enabled && !!account && !!owner && tools.includes("comments");
  const clips = enabled && !!account && !!owner && tools.includes("clips");
  const { inbox, unread, reload } = useInbox(
    discussion && (library || panel?.view.kind === "questions"),
  );
  const [dirty, protect] = useState(false);
  const [busy, lock] = useState(false);
  const active = panel?.owner === owner && enabled ? panel?.view : undefined;
  function show(view: View) {
    if (!owner) return;
    player.current?.pause();
    if (view.kind === "questions") reload();
    set({ owner, view });
  }
  function close() {
    if (active?.kind === "questions" && deepLink())
      history.replaceState(history.state, "", location.pathname + location.search);
    set(undefined);
    protect(false);
    lock(false);
  }
  const openLink = useEffectEvent(() => {
    if (busy || dirty) return;
    const id = deepLink();
    if (id) show({ kind: "questions", id });
  });
  useEffect(() => {
    if (!discussion || !owner) return;
    const jump = () => openLink();
    jump();
    window.addEventListener("hashchange", jump);
    return () => window.removeEventListener("hashchange", jump);
  }, [discussion, owner]);
  useEffect(() => {
    if (
      !enabled ||
      (panel && owner !== panel.owner) ||
      (active?.kind === "snaps" && !clips) ||
      (active?.kind === "tags" && !edit) ||
      (active && ["questions", "ask"].includes(active.kind) && !discussion)
    ) {
      set(undefined);
      lock(false);
      protect(false);
    }
  }, [enabled, owner, panel, active, clips, discussion, edit]);
  const film =
    active && "source" in active
      ? films.find((f) => f.id === active.source && f.status !== "deleting")
      : undefined;
  const question = active?.kind === "questions" ? active.id : undefined;
  const mine = active?.kind === "snaps" || active?.kind === "tags";
  const available = mine ? (active.kind === "snaps" ? clips : edit) : discussion;
  return (
    <Context.Provider
      value={enabled && owner ? { show, clips, discussion, unread, player, account } : null}
    >
      {children}
      {active && owner && available && (
        <ReviewDialog
          key={owner}
          view={active}
          close={close}
          busy={busy}
          dirty={dirty}
          back={() => {
            if (deepLink())
              history.replaceState(history.state, "", location.pathname + location.search);
            show({ kind: "questions" });
          }}
        >
          {(current) =>
            "source" in active && !film ? (
              <Unavailable />
            ) : mine ? (
              <MySnaps
                account={account}
                film={film}
                protect={protect}
                lock={lock}
                current={current}
              />
            ) : (
              <Questions
                key={question ?? active.kind}
                film={film}
                id={question}
                seconds={active.kind === "ask" ? active.seconds : undefined}
                protect={protect}
                lock={lock}
                current={current}
                inbox={inbox}
                reload={reload}
                open={(id) => {
                  history.replaceState(
                    history.state,
                    "",
                    location.pathname + location.search + "#question=" + encodeURIComponent(id),
                  );
                  show({ kind: "questions", id });
                }}
              />
            )
          }
        </ReviewDialog>
      )}
    </Context.Provider>
  );
}
function Unavailable() {
  const { t } = useLocale();
  return <p role="alert">{t("Source unavailable")}</p>;
}
type DialogProps = {
  view: View;
  close: () => void;
  back: () => void;
  dirty: boolean;
  busy: boolean;
  children: (current: boolean) => ReactNode;
};
function ReviewDialog({ view, close, back, dirty, busy, children }: DialogProps) {
  const node = useRef<HTMLDialogElement>(null);
  const [discard, ask] = useState(false);
  const [current, live] = useState(true);
  const { t } = useLocale();
  const heading =
    view.kind === "tags"
      ? "Tag players"
      : view.kind === "snaps"
        ? "My snaps"
        : view.kind === "ask"
          ? "Ask at this moment"
          : "Questions";
  useEffect(() => {
    const dialog = node.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    function visibility() {
      live(document.visibilityState !== "hidden");
    }
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);
  function dismiss() {
    if (busy) return;
    if (dirty) ask(true);
    else close();
  }
  return (
    <dialog
      ref={node}
      className="learningDialog"
      aria-labelledby="reviewHeading"
      onCancel={(event) => {
        event.preventDefault();
        if (!discard) dismiss();
      }}
    >
      <header>
        <h2 id="reviewHeading">{t(heading)}</h2>
        {view.kind === "questions" && view.id && (
          <button type="button" className="secondary" disabled={busy || dirty} onClick={back}>
            {t("All questions")}
          </button>
        )}
        <button type="button" className="secondary" onClick={dismiss} disabled={busy}>
          {t("Close")}
        </button>
      </header>
      {discard && (
        <div role="alert">
          <p>{t("Discard changes?")}</p>
          <button type="button" className="secondary" onClick={() => ask(false)}>
            {t("Cancel")}
          </button>
          <button type="button" className="primary" onClick={close}>
            {t("Discard")}
          </button>
        </div>
      )}
      <div inert={discard}>{children(current || busy)}</div>
    </dialog>
  );
}
