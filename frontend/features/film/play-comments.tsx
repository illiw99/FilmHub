"use client";
import { LoadingState } from "../../components/content-state";
import { useConfirm } from "../../components/confirmation";
import ActionIcon from "../../components/action-icon";
import { Button, IconButton } from "../../components/ui";
import { apiFetch } from "../../lib/api-client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";
import "./play-comments.css";

type Comment = {
  id: string;
  film_id: string;
  author: string;
  body: string;
  created_at: string;
  can_delete: boolean;
};

export type CommentDraft = { text: string; label: string };

export function CommentDraftNotice({
  draft,
  onDiscard,
}: {
  draft: CommentDraft;
  onDiscard: () => void;
}) {
  const { t } = useLocale();
  const confirm = useConfirm();
  return (
    <aside className="commentDraftNotice" aria-label={draft.label}>
      <strong>{draft.label}</strong>
      <p role="alert">{t("This play is unavailable. Copy your draft before refreshing.")}</p>
      <textarea
        readOnly
        rows={2}
        aria-label={`${t("Unsent comment")} · ${draft.label}`}
        value={draft.text}
      />
      <Button
        type="button"
        variant="secondary"
        aria-label={`${t("Discard draft")} · ${draft.label}`}
        onClick={async () => {
          if (
            await confirm("Discard draft", `${t("Discard this unsent comment?")}\n${draft.label}`)
          )
            onDiscard();
        }}
      >
        {t("Discard draft")}
      </Button>
    </aside>
  );
}

export default function PlayComments({
  readOnly = false,
  question,
  api,
  filmId,
  drafts,
  label,
  deletingFilms,
}: {
  readOnly?: boolean;
  question?: ReactNode;
  api: string;
  filmId: string;
  drafts: Map<string, CommentDraft>;
  label: string;
  deletingFilms: Set<string>;
}) {
  // A local controlled field avoids rerendering the entire playlist on every keystroke.
  const [text, setText] = useState(() => drafts.get(filmId)?.text ?? "");
  function edit(value: string) {
    setText(value);
    if (value) drafts.set(filmId, { text: value, label });
    else drafts.delete(filmId);
  }

  const { t, locale } = useLocale();
  const list = useRef<HTMLDivElement>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(() => deletingFilms.has(filmId));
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
    setUnavailable(deletingFilms.has(filmId));
    apiFetch(`${api}/api/films/${filmId}/comments`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 404 && !controller.signal.aborted) setUnavailable(true);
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
  }, [api, filmId, reload, deletingFilms]);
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
  async function writeSucceeded(
    response: Response,
    method: "POST" | "DELETE",
    signal: AbortSignal,
  ) {
    if (response.ok) return true;
    if (response.status === 404 || response.status === 409) {
      const detail = (await response.json().catch(() => null))?.detail;
      if (signal.aborted) return false;
      if (response.status === 404) {
        // A missing comment is already gone. A missing play may be restored from Trash.
        if (method === "DELETE" && detail === "Comment not found.") return true;
        setUnavailable(true);
        return false;
      }
      if (detail === "Film is being deleted.") {
        // Existing comments are still readable until the worker removes this play.
        // Remember only permanent deletion for this signed-in account and team.
        deletingFilms.add(filmId);
        setUnavailable(true);
        return false;
      }
      if (detail === "Active team changed. Reload Film Hub.") return false;
    }
    throw new Error(
      method === "POST"
        ? "Could not post your comment. Try again."
        : "Could not delete comment. Try again.",
    );
  }
  async function deleteComment(id: string) {
    if (deletion.current || unavailable) return;
    const controller = new AbortController();
    deletion.current = controller;
    setDeleting(id);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${filmId}/comments/${id}`, {
        method: "DELETE",
        signal: controller.signal,
      });
      if (!(await writeSucceeded(response, "DELETE", controller.signal))) return;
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
    if (saving || loading || failed || unavailable) return;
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
      if (!(await writeSucceeded(response, "POST", controller.signal))) return;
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
      {question}
      {(error || unavailable) && (
        <p role="alert" className="inlineError">
          {unavailable
            ? t(
                text
                  ? "This play is unavailable. Copy your draft before refreshing."
                  : "This play is unavailable. Refresh Film Hub.",
              )
            : t(error as TranslationKey)}
        </p>
      )}
      {!readOnly && (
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
              disabled={saving || ((loading || failed || unavailable) && !text)}
              placeholder={t("Discuss this play with your team…")}
            />
          </label>
          <Button
            variant="secondary"
            disabled={loading || failed || saving || unavailable}
            type="submit"
          >
            {t(saving ? "Posting…" : "Post comment")}
          </Button>
        </form>
      )}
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
              {!unavailable && t("Start the discussion above.")}
            </p>
          ) : (
            comments.map((comment) => (
              <article key={comment.id}>
                <div className="commentHeader">
                  <strong>{comment.author}</strong>
                  {!readOnly && comment.can_delete && (
                    <IconButton
                      className="commentDelete"
                      label={t("Delete comment")}
                      disabled={deleting !== null || unavailable}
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
