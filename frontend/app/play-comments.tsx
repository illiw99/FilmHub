"use client";
import { apiFetch } from "./api-client";
import { useEffect, useState, type FormEvent } from "react";

type Comment = { id: string; film_id: string; author: string; body: string; created_at: string };
export default function PlayComments({ api, filmId }: { api: string; filmId: string }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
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
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const body = String(new FormData(form).get("body") || "").trim();
    if (!body) {
      setError("Write a comment first.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await apiFetch(`${api}/api/films/${filmId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) throw new Error("Could not post your comment. Try again.");
      const item: Comment = await response.json();
      setComments((items) => [...items, item]);
      form.reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Comment failed.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <aside className="playComments" aria-labelledby="comments-title">
      <div className="sectionTitle">
        <h3 id="comments-title">Team comments</h3>
        <span>{comments.length}</span>
      </div>
      {error && (
        <p role="alert" className="inlineError">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status" className="muted">
          Loading comments…
        </p>
      ) : failed ? (
        <button
          className="secondary"
          onClick={() => {
            setError("");
            setReload((value) => value + 1);
          }}
        >
          Retry comments
        </button>
      ) : (
        <div className="commentList">
          {comments.length === 0 ? (
            <p className="muted">No comments on this play yet.</p>
          ) : (
            comments.map((comment) => (
              <article key={comment.id}>
                <strong>{comment.author}</strong>
                <time dateTime={comment.created_at}>
                  {new Date(comment.created_at).toLocaleString()}
                </time>
                <p>{comment.body}</p>
              </article>
            ))
          )}
        </div>
      )}
      <form onSubmit={submit}>
        <label htmlFor="comment-body">Your comment</label>
        <textarea
          id="comment-body"
          name="body"
          rows={3}
          maxLength={4000}
          required
          disabled={loading || failed || saving}
          placeholder="Discuss this play with your team…"
        />
        <button className="secondary" disabled={loading || failed || saving} type="submit">
          {saving ? "Posting…" : "Post comment"}
        </button>
      </form>
    </aside>
  );
}
