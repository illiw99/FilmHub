"use client";
import { useReviewRequest } from "./review-request";
import { createContext, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";

export type Quiz = { question: string; seconds: number; revision: number; explanation?: string };
export const QuizDrafts = createContext<Map<string, Quiz> | null>(null);
type Props = {
  url: string;
  source: string;
  teacher: boolean;
  video: RefObject<HTMLVideoElement | null>;
  checking: boolean;
};
type State = "playing" | "question" | "reveal" | "finish";
const stamp = (time: number) => Math.round(time * 1000) / 1000;
// At millisecond precision the final prompt can coincide with native ended.
// Seeking during a prompt can clear video.ended without changing that fact.
const finalPrompt = (quiz: Quiz, player: HTMLVideoElement) =>
  quiz.seconds + 0.001 >= player.duration;
export default function LessonQuiz({ url, source, teacher, video, checking }: Props) {
  const { t } = useLocale();
  const reviewRequest = useReviewRequest();
  const [item, put] = useState<Quiz | null>();
  const [answer, type] = useState("");
  const [explanation, reveal] = useState("");
  const [stage, advance] = useState<State>("playing");
  const running = useRef(false);
  useEffect(() => {
    running.current = false;
  }, [stage]);
  const [busy, mark] = useState(false);
  const [message, warn] = useState<TranslationKey>();
  const drafts = useContext(QuizDrafts);
  const key = JSON.stringify([url, source]);
  const [draft, setDraft] = useState<Quiz | undefined>(() =>
    teacher ? drafts?.get(key) : undefined,
  );
  function edit(value?: Quiz) {
    if (value) drafts?.set(key, value);
    else drafts?.delete(key);
    setDraft(value);
  }
  const [version, refresh] = useState(0);
  const [duration, measure] = useState(0);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    function ready() {
      measure(node?.duration || 0);
    }
    ready();
    node.addEventListener("durationchange", ready);
    return () => node.removeEventListener("durationchange", ready);
  }, [video]);
  const lifetime = useRef<AbortController | null>(null);
  const response = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    warn(undefined);
    reveal("");
    type("");
    advance("playing");
    reviewRequest<Quiz | null>(url, { signal })
      .then((quiz) => {
        if (signal.aborted) return;
        if (quiz && (!Number.isFinite(quiz.seconds) || typeof quiz.question !== "string"))
          throw new Error();
        put(quiz);
      })
      .catch(() => {
        if (!signal.aborted) warn("Could not load the lesson question.");
      });
    return () => controller.abort();
  }, [url, version, reviewRequest]);
  const paused = stage === "question" || stage === "reveal";
  const invalidTime = !!draft && !(draft.seconds >= 0 && draft.seconds < duration);
  const changed = !!draft && item !== undefined && draft.revision !== (item?.revision ?? 0);
  useEffect(() => {
    const player = video.current;
    if (!player || teacher || checking || item === null) return;
    if (item === undefined) {
      const hold = () => player.pause();
      player.addEventListener("play", hold);
      hold();
      return () => player.removeEventListener("play", hold);
    }
    function step() {
      if (!player || !item || checking || running.current) return;
      if (
        stage === "finish" &&
        (player.currentTime < item.seconds - 0.001 ||
          (item.seconds === 0 && player.seeking && player.currentTime === 0))
      ) {
        type("");
        reveal("");
        advance("playing");
        return;
      }
      if (stage === "finish") return;
      if (
        stage === "playing" &&
        (player.readyState < 1 || player.currentTime + 0.001 < item.seconds)
      )
        return;
      player.pause();
      const target = finalPrompt(item, player) ? player.duration : item.seconds;
      if (Math.abs(player.currentTime - target) > 0.001 && player.duration >= target)
        player.currentTime = target;
      if (stage === "playing") {
        advance("question");
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      }
    }
    // Handle user seeks and native playback as well as ordinary frame delivery.
    const events = ["play", "timeupdate", "seeking", "seeked", "loadedmetadata", "ended"];
    for (const event of events) player.addEventListener(event, step);
    let frame = 0;
    function checkFrame() {
      if (!player) return;
      step();
      frame = player.requestVideoFrameCallback(checkFrame);
    }
    if ("requestVideoFrameCallback" in player) frame = player.requestVideoFrameCallback(checkFrame);
    if (player.readyState >= 1) step();
    return () => {
      for (const event of events) player.removeEventListener(event, step);
      if (frame) player.cancelVideoFrameCallback(frame);
    };
  }, [video, item, teacher, stage, checking]);
  useEffect(() => {
    if (stage === "question") response.current?.focus();
  }, [stage]);
  async function send(action: "save" | "remove" | "answer") {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || busy || checking) return;
    mark(true);
    warn(undefined);
    try {
      const options = { signal, headers: { "Content-Type": "application/json" } };
      if (action === "answer" && item) {
        const value = await reviewRequest<{ explanation: string }>(url + "/answer", {
          ...options,
          method: "POST",
          body: JSON.stringify({ revision: item.revision, answer: answer.trim() }),
        });
        if (signal.aborted) return;
        if (!value.explanation) throw new Error();
        reveal(value.explanation);
        advance("reveal");
      } else if (action === "save" && draft) {
        const updated = await reviewRequest<Quiz>(url, {
          ...options,
          method: "PUT",
          body: JSON.stringify(draft),
        });
        if (!signal.aborted) {
          put(updated);
          edit(undefined);
        }
      } else if (action === "remove" && item) {
        await reviewRequest(url + "?revision=" + item.revision, { ...options, method: "DELETE" });
        if (!signal.aborted) {
          put(null);
          edit(undefined);
        }
      }
    } catch {
      if (!signal.aborted) warn("Could not confirm the question. Refresh or try again.");
    } finally {
      if (!signal.aborted) mark(false);
    }
  }
  function continueLesson(restart = false) {
    const player = video.current;
    if (!player) return;
    reveal("");
    type("");
    running.current = true;
    advance(restart ? "playing" : "finish");
    if (restart) player.currentTime = 0;
    else if (item && finalPrompt(item, player)) {
      // play() at the end implicitly restarts the entire clip. Only Replay
      // should do that, even if a native seek is still settling.
      player.pause();
      if (player.currentTime !== player.duration) player.currentTime = player.duration;
      return;
    } else if (item && Math.abs(player.currentTime - item.seconds) > 0.001) {
      player.currentTime = item.seconds;
    }
    requestAnimationFrame(() => {
      if (player !== video.current || (!restart && player.ended)) return;
      void player.play().catch(() => player.focus());
    });
  }
  if (!teacher && !paused && !message && !(stage === "finish" && item))
    return item === undefined ? <p role="status">{t("Loading…")}</p> : null;
  return (
    <fieldset className="lessonQuiz" disabled={busy || checking}>
      {message && (
        <p role="alert">
          {t(message)}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              put(undefined);
              refresh((n) => n + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </p>
      )}
      {teacher &&
        item !== undefined &&
        (draft ? (
          <>
            <legend>{t("Pause and answer")}</legend>
            {changed && (
              <p role="alert">
                {t("The question changed. Copy your draft and cancel to see the current question.")}
              </p>
            )}
            <label>
              {t("Pause at (seconds)")}
              <input
                type="number"
                step="0.001"
                min="0"
                aria-invalid={invalidTime}
                value={Number.isFinite(draft.seconds) ? draft.seconds : ""}
                onChange={(event) => edit({ ...draft, seconds: event.target.valueAsNumber })}
              />
            </label>
            {invalidTime && (
              <p role="alert">
                {t("Choose a time before the end of the clip.")}{" "}
                {Number.isFinite(duration) && duration > 0 && <span>{stamp(duration)} s</span>}
              </p>
            )}
            <label>
              {t("Question")}
              <textarea
                value={draft.question}
                maxLength={1000}
                onChange={(event) => edit({ ...draft, question: event.target.value })}
              />
            </label>
            <label>
              {t("Explanation")}
              <textarea
                value={draft.explanation ?? ""}
                maxLength={2000}
                onChange={(event) => edit({ ...draft, explanation: event.target.value })}
              />
            </label>
            <button
              type="button"
              className="primary"
              disabled={
                changed || !draft.question.trim() || !draft.explanation?.trim() || invalidTime
              }
              onClick={() => void send("save")}
            >
              {t("Save question")}
            </button>
            <button type="button" className="secondary" onClick={() => edit(undefined)}>
              {t("Cancel")}
            </button>
          </>
        ) : (
          <>
            {item && (
              <p>
                {stamp(item.seconds)} s · {item.question}
              </p>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                video.current?.pause();
                edit(
                  item ?? {
                    question: "",
                    explanation: "",
                    seconds: stamp(video.current?.currentTime ?? 0),
                    revision: 0,
                  },
                );
              }}
            >
              {t(item ? "Edit question" : "Add question at current time")}
            </button>
            {item && (
              <button type="button" className="secondary" onClick={() => void send("remove")}>
                {t("Remove question")}
              </button>
            )}
          </>
        ))}
      {!teacher && item && paused && (
        <>
          <legend>{t("Pause and answer")}</legend>
          <p>{item.question}</p>
          <label>
            {t("Your answer")}
            <textarea
              ref={response}
              readOnly={stage === "reveal"}
              value={answer}
              maxLength={2000}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          {stage === "question" ? (
            <button
              type="button"
              className="primary"
              disabled={!answer.trim()}
              onClick={() => void send("answer")}
            >
              {t("Show explanation")}
            </button>
          ) : (
            <>
              <p role="status">{explanation}</p>
              <button type="button" className="primary" onClick={() => continueLesson()}>
                {t("Continue lesson")}
              </button>
            </>
          )}
        </>
      )}
      {!teacher && item && (stage === "finish" || stage === "reveal") && (
        <button type="button" className="secondary" onClick={() => continueLesson(true)}>
          {t("Replay question")}
        </button>
      )}
    </fieldset>
  );
}
