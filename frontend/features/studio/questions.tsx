"use client";
import { useReviewRequest } from "./review-request";
import { useEffect, useRef, useState } from "react";
import { ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { useClipNames, useSessionLabels } from "../library/session-labels";
import { useFields } from "./fields";
import { useRoster } from "./roster";
import { teachingId } from "./teaching-api";
import type { SnapProps } from "./my-snaps";

type Question = {
  id: string;
  film_id: string;
  game_id: string | null;
  seconds: number;
  question: string;
  answer: string | null;
  read: boolean;
  author: string;
  answered_by: string | null;
  own: boolean;
};
export type Inbox = { items: Question[]; problem?: boolean; loading?: boolean };
const timestamp = (time: number) =>
  Math.floor(time / 60) +
  ":" +
  String(Math.floor(time % 60)).padStart(2, "0") +
  "." +
  String(Math.round(time * 1000) % 1000).padStart(3, "0");
const resource = (id: string) => "/api/questions/" + encodeURIComponent(id);

export function useInbox(enabled: boolean) {
  const reviewRequest = useReviewRequest();
  const { owner, api, coach, films } = useRoster();
  const [record, update] = useState<Inbox & { owner: string | null }>();
  const [version, refresh] = useState(0);
  useEffect(() => {
    if (!enabled || !owner) {
      update(undefined);
      return;
    }
    let request: AbortController | undefined;
    function check() {
      request?.abort();
      if (document.visibilityState === "hidden") {
        update(undefined);
        return;
      }
      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      reviewRequest<Question[]>(api + "/api/questions", { signal })
        .then((items) => {
          if (!Array.isArray(items)) throw new Error();
          if (!signal.aborted) update({ items, owner });
        })
        .catch(() => {
          if (!signal.aborted) update({ owner, items: [], problem: true });
        });
    }
    check();
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      request?.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [api, enabled, owner, version, reviewRequest]);
  const available = new Set(films.filter((f) => f.status !== "deleting").map((f) => f.id));
  const inbox: Inbox =
    enabled && owner && record?.owner === owner
      ? { ...record, items: record.items.filter((q) => available.has(q.film_id)) }
      : { items: [], loading: true };
  const unread = inbox.items.filter((q) =>
    q.own ? q.answer && !q.read : coach && !q.answer,
  ).length;
  return { inbox, unread, reload: () => refresh((n) => n + 1) };
}

type Props = SnapProps & {
  id?: string;
  seconds?: number;
  inbox: Inbox;
  reload: () => void;
  open: (id: string) => void;
};
export default function Questions({
  film,
  id,
  seconds,
  current,
  protect,
  lock,
  inbox,
  reload,
  open,
}: Props) {
  const { t } = useLocale();
  const reviewRequest = useReviewRequest();
  const { api, films, games, coach } = useRoster();
  const { terms } = useFields();
  const title = useClipNames(films, terms.singular);
  const names = useSessionLabels(games).names;
  const [nonce] = useState(teachingId);
  const [item, show] = useState<Question>();
  const [body, edit] = useState("");
  const [error, warn] = useState<TranslationKey>();
  const [busy, mark] = useState(false);
  const [version, retry] = useState(0);
  const [broken, fail] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!id || busy) return;
    function focus() {
      retry((n) => n + 1);
    }
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [id, busy]);
  const label = (play: string) => {
    const f = films.find((f) => f.id === play && f.status !== "deleting");
    return f
      ? [names.get(f.game_id ?? ""), title(f)].filter(Boolean).join(" · ")
      : t("Source unavailable");
  };
  useEffect(() => protect(body.length > 0), [body, protect]);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const { signal } = controller;
    show(undefined);
    warn(undefined);
    fail(false);
    if (id && current) {
      reviewRequest<Question>(api + resource(id), { signal })
        .then((value) => {
          if (signal.aborted) return;
          if (value.id !== id || !(value.seconds >= 0 && Number.isFinite(value.seconds)))
            throw new Error();
          show(value);
          if (value.own && value.answer && !value.read) {
            reviewRequest(api + resource(id) + "/read", { signal, method: "PUT" })
              .then(() => {
                if (!signal.aborted) reload();
              })
              .catch(() => {
                if (!signal.aborted) warn("Could not mark this reply as read.");
              });
          }
        })
        .catch(() => {
          if (!signal.aborted) warn("Question unavailable.");
        });
    }
    return () => controller.abort();
  }, [id, api, version, current, reviewRequest]);
  async function send() {
    const signal = lifetime.current?.signal;
    if (!current || busy || !body.trim() || !signal || signal.aborted || (!film && !item)) return;
    lock(true);
    mark(true);
    warn(undefined);
    const path = film
      ? "/api/films/" + encodeURIComponent(film.id) + "/questions"
      : resource(item!.id) + "/reply";
    const payload = film ? { question: body.trim(), id: nonce, seconds } : { answer: body.trim() };
    try {
      const result = await reviewRequest<Question>(api + path, {
        signal,
        method: film ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (signal.aborted) return;
      edit("");
      protect(false);
      reload();
      if (film) open(result.id);
      else show(result);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiResponseError && [403, 404].includes(e.status)) {
        show(undefined);
        reload();
        warn("Question unavailable.");
      } else warn("Could not confirm the question. Refresh or try again.");
    } finally {
      if (!signal.aborted) {
        mark(false);
        lock(false);
      }
    }
  }
  function jump() {
    const player = video.current;
    if (!player || !item || !(player.duration > item.seconds)) {
      fail(true);
      return;
    }
    player.pause();
    player.currentTime = item.seconds;
  }
  const clip = films.find(
    (f) => f.id === item?.film_id && ["ready", "original"].includes(f.status),
  );
  const listed = item && inbox.items.find((q) => q.id === item.id);
  // Either authenticated refresh can learn that another coach answered first.
  const answered = item?.answer ? item : listed?.answer ? listed : undefined;
  const compose = film || (item && coach && !item.own && !answered && clip);
  const withdrawn = item && (!clip || inbox.problem || (!inbox.loading && !listed));
  if (id && withdrawn)
    return (
      <p role="alert">
        {t("Question unavailable.")}{" "}
        <button
          type="button"
          className="secondary"
          onClick={() => {
            reload();
            retry((n) => n + 1);
          }}
        >
          {t("Refresh")}
        </button>
      </p>
    );
  if (!current) return <p role="status">{t("Loading…")}</p>;
  if (!film && !id)
    return (
      <>
        {inbox.loading ? (
          <p role="status">{t("Loading…")}</p>
        ) : inbox.problem ? (
          <p role="alert">
            {t("Questions unavailable.")}{" "}
            <button type="button" className="secondary" onClick={reload}>
              {t("Retry")}
            </button>
          </p>
        ) : !inbox.items.length ? (
          <p>{t("No questions yet.")}</p>
        ) : null}
        <ol>
          {inbox.items.map((q) => (
            <li key={q.id}>
              <button type="button" className="secondary" onClick={() => open(q.id)}>
                <strong>
                  {q.answer ? t(q.own && !q.read ? "New reply" : "Answered") : t("Awaiting reply")}
                </strong>{" "}
                · {label(q.film_id)} · {timestamp(q.seconds)}
                <br />
                {q.author} · {q.question}
              </button>
            </li>
          ))}
        </ol>
      </>
    );
  return (
    <>
      {error && (
        <p role="alert">
          {t(error)}{" "}
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              reload();
              retry((n) => n + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </p>
      )}
      {film && (
        <p>
          {label(film.id)} ·{" "}
          {typeof seconds === "number" ? timestamp(seconds) : t("Source unavailable")}
        </p>
      )}
      {id && !item && !error && <p role="status">{t("Loading…")}</p>}
      {item && (
        <>
          <h3>
            {label(item.film_id)} · {timestamp(item.seconds)}
          </h3>
          {clip && !broken ? (
            <>
              <video
                key={item.id}
                ref={video}
                aria-label={t("Question clip")}
                controls
                playsInline
                crossOrigin="use-credentials"
                preload="metadata"
                src={api + "/api/films/" + encodeURIComponent(item.film_id) + "/video"}
                onLoadedMetadata={jump}
                onError={() => fail(true)}
              />
              <button type="button" className="secondary" onClick={jump}>
                {t("Return to question time")}
              </button>
            </>
          ) : (
            <p role="alert">{t("Source unavailable")}</p>
          )}
          <p>
            <strong>{item.author}</strong> · {item.question}
          </p>
          {answered ? (
            <p role="status">
              <strong>{answered.answered_by}</strong> · {answered.answer}
            </p>
          ) : (
            <p>{t("Awaiting reply")}</p>
          )}
          {answered && coach && !item.own && body && (
            <fieldset>
              <label>
                {t("Your draft")}
                <textarea value={body} rows={3} readOnly />
              </label>
              <button type="button" className="secondary" disabled={busy} onClick={() => edit("")}>
                {t("Discard draft")}
              </button>
            </fieldset>
          )}
        </>
      )}
      {compose && (
        <fieldset disabled={busy || (!!film && seconds === undefined)}>
          <label>
            {t(film ? "Question" : "Reply")}
            <textarea
              value={body}
              rows={3}
              maxLength={film ? 1000 : 2000}
              onChange={(event) => edit(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={!body.trim()}
            onClick={() => void send()}
          >
            {t(film ? "Send question" : "Send reply")}
          </button>
        </fieldset>
      )}
    </>
  );
}
