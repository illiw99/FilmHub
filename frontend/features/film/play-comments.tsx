"use client";
import { LoadingState } from "../../components/content-state";
import ActionIcon from "../../components/action-icon";
import { Button, IconButton } from "../../components/ui";
import { apiFetch } from "../../lib/api-client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";

type Comment = {
  id: string;
  film_id: string;
  author: string;
  body: string;
  created_at: string;
  can_delete: boolean;
};
export default function PlayComments({
  api,
  filmId,
  drafts,
}: {
  api: string;
  filmId: string;
  drafts: Map<string, string>;
}) {
  // A local controlled field avoids rerendering the entire playlist on every keystroke.
  const [text, setText] = useState(() => drafts.get(filmId) ?? "");
  function edit(value: string) {
    setText(value);
    if (value) drafts.set(filmId, value);
    else drafts.delete(filmId);
  }

  const { t, locale } = useLocale();
  const list = useRef<HTMLDivElement>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletion = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    apiFetch(`${api}/api/films/${filmId}/comments`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load comments.");
        return response.json() as Promise<Comment[]>;
      })
      .then((items) => {
        if (!controller.signal.aborted) setComments(items);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e.message);
          setFailed(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, filmId, reload]);
  useEffect(
    () => () => {
      pending.current?.abort();
      deletion.current?.abort();
    },
    [],
  );
  useEffect(() => {
    setDeleting(null);
    return () => {
      deletion.current?.abort();
      deletion.current = null;
    };
  }, [filmId]);
  async function deleteComment(id: string) {
    if (deletion.current) return;
    const controller = new AbortController();
    deletion.current = controller;
    setDeleting(id);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${filmId}/comments/${id}`, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Could not delete comment. Try again.");
      if (!controller.signal.aborted)
        setComments((items) => items.filter((item) => item.id !== id));
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Could not delete comment. Try again.");
    } finally {
      if (!controller.signal.aborted) setDeleting(null);
      if (deletion.current === controller) deletion.current = null;
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const body = text.trim();
    if (!body) {
      setError("Write a comment first.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${filmId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Could not post your comment. Try again.");
      const item: Comment = await response.json();
      if (!controller.signal.aborted) {
        setComments((items) => [item, ...items]);
        if (list.current) list.current.scrollTop = 0;
        edit("");
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Comment failed.");
    } finally {
      if (!controller.signal.aborted) setSaving(false);
      if (pending.current === controller) pending.current = null;
    }
  }
  return (
    <aside className="playComments" aria-label={t("Team comments")}>
      <div className="sectionTitle">
        <h3>{t("Team comments")}</h3>
        <span>{comments.length}</span>
      </div>
      {error && (
        <p role="alert" className="inlineError">
          {t(error as TranslationKey)}
        </p>
      )}
      <form onSubmit={submit}>
        <label>
          {t("Your comment")}
          <textarea
            name="body"
            value={text}
            onChange={(event) => edit(event.currentTarget.value)}
            rows={2}
            maxLength={4000}
            required
            disabled={loading || failed || saving}
            placeholder={t("Discuss this play with your team…")}
          />
        </label>
        <Button variant="secondary" disabled={loading || failed || saving} type="submit">
          {t(saving ? "Posting…" : "Post comment")}
        </Button>
      </form>
      {loading ? (
        <LoadingState label={t("Loading comments…")} kind="comments" />
      ) : failed ? (
        <Button
          variant="secondary"
          onClick={() => {
            setError("");
            setReload((value) => value + 1);
          }}
        >
          {t("Retry comments")}
        </Button>
      ) : (
        <div className="commentList" ref={list}>
          {comments.length === 0 ? (
            <p className="muted" role="status">
              <strong>{t("No comments on this play yet.")}</strong>{" "}
              {t("Start the discussion above.")}
            </p>
          ) : (
            comments.map((comment) => (
              <article key={comment.id}>
                <div className="commentHeader">
                  <strong>{comment.author}</strong>
                  {comment.can_delete && (
                    <IconButton
                      className="commentDelete"
                      label={t("Delete comment")}
                      disabled={deleting !== null}
                      aria-busy={deleting === comment.id}
                      onClick={() => void deleteComment(comment.id)}
                    >
                      <ActionIcon name="trash" />
                    </IconButton>
                  )}
                </div>
                <time dateTime={comment.created_at}>
                  {new Date(comment.created_at).toLocaleString(locale === "de" ? "de-DE" : "en-US")}
                </time>
                <p>{comment.body}</p>
              </article>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
