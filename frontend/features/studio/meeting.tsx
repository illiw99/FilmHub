"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../lib/locale";
import { apiJson } from "../../lib/api-client";
import CueEditor from "./cue-editor";
import Presenter from "./presenter";
import type { PresenterState } from "./presentation";
import type { Board } from "./teaching-api";
import "./presentation.css";

type Props = {
  api: string;
  board: Board;
  at: number;
  select: (id: string) => void;
  name: (id: string | null) => string;
  blocked: boolean;
  onReturn: () => void;
};
export default function Meeting({ api, board, at, select, name, blocked, onReturn }: Props) {
  const { t } = useLocale();
  const [minutes, setMinutes] = useState("15");
  const [session, start] = useState<PresenterState>();
  const [edit, prepare] = useState(false);
  const [failed, fail] = useState(false);
  const [busy, mark] = useState(false);
  const [occurrence, remember] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  const active = edit || !!session;
  const chosen = board.items.find((i) => i.id === occurrence);
  const item = board.items[at];
  const playable = item?.source;
  const valid = Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 180;
  useEffect(() => {
    if (!active) return;
    const node = modal.current!;
    node.parentElement
      ?.closest("dialog.teaching")
      ?.querySelector<HTMLVideoElement>(".lessonReview video")
      ?.pause();
    node.showModal();
    return () => {
      node.close();
    };
  }, [active]);
  async function begin() {
    if (!valid || !playable || busy) return;
    fail(false);
    mark(true);
    try {
      const result = await apiJson<PresenterState>(api + "/api/presentations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          board_id: board.id,
          board_revision: board.revision,
          item_id: item.id,
          minutes: Number(minutes),
        }),
      });
      remember(item.id);
      start(result);
    } catch {
      fail(true);
    } finally {
      mark(false);
    }
  }
  function closeEditor() {
    prepare(false);
    onReturn();
  }
  if (blocked && !active) return null;
  return (
    <div className="presentationSetup">
      <button
        className="secondary"
        type="button"
        disabled={!playable || busy}
        onClick={() => {
          remember(item.id);
          prepare(true);
        }}
      >
        {t("Prepare lesson")}
      </button>
      <label>
        {t("Minutes")}
        <input
          type="number"
          step={1}
          min={1}
          max={180}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="primary"
        disabled={!playable || !valid || busy}
        onClick={() => void begin()}
      >
        {t("Start presentation")}
      </button>
      {failed && <p role="alert">{t("Could not start. Check the playlist and refresh.")}</p>}
      {active && (
        <dialog
          className="teaching meeting"
          ref={modal}
          aria-label={t(edit ? "Prepare lesson" : "Presenting")}
          onCancel={(event) => {
            event.stopPropagation();
            event.preventDefault();
            modal.current?.querySelector<HTMLButtonElement>("[data-close-editor]")?.click();
          }}
        >
          {session ? (
            <Presenter
              api={api}
              board={board}
              initial={session}
              name={name}
              leave={(id) => {
                select(id);
                start(undefined);
                onReturn();
              }}
            />
          ) : chosen?.source ? (
            <CueEditor
              api={api}
              board={board.id}
              item={chosen.id}
              film={chosen.source}
              name={name(chosen.source)}
              leave={closeEditor}
            />
          ) : (
            <>
              <p>{t("Source unavailable")}</p>
              <button className="secondary" type="button" onClick={closeEditor}>
                {t("Back to playlist")}
              </button>
            </>
          )}
        </dialog>
      )}
    </div>
  );
}
