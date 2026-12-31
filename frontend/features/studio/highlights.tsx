"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale, type TranslationKey } from "../../lib/locale";
import { useReviewRequest } from "./review-request";
import { ApiResponseError } from "../../lib/api-client";
import { useRoster } from "./roster";
import { useFields } from "./fields";
import { useWorkspace } from "./workspaces";
import { gameOrder, useClipNames, useSessionLabels } from "../library/session-labels";
import { teachingId } from "./teaching-api";
import type { Personal } from "./my-snaps";

import "./highlights.css";

type Reference = { film_id: string; revision: number };
type Item = Reference & { approved: boolean; consent: boolean; nominated: boolean };
type State = "queued" | "processing" | "ready" | "failed" | "unavailable";
type Job = { id: string; film_ids: string[]; state: State; reason: string | null };
type Catalog = { items: Item[]; jobs: Job[] };
const resource = (id: string) => "/api/films/" + encodeURIComponent(id) + "/nomination";
const waiting = (job: Job) => job.state === "queued" || job.state === "processing";
const stateLabels: Record<State, TranslationKey> = {
  queued: "Queued",
  processing: "Preparing reel",
  ready: "Ready",
  failed: "Reel failed",
  unavailable: "Export unavailable",
};
const reasons = new Map<string, TranslationKey>([
  ["approval", "Approval or consent changed. Review the selection."],
  ["source", "A source clip is unavailable."],
  ["access", "Access to this reel changed."],
  ["duration", "Reels can be up to 10 minutes long."],
  ["format", "One of the clips could not be decoded."],
  ["storage", "Insufficient space for this export."],
  ["timeout", "Rendering took too long. Try a shorter reel."],
  ["interrupted", "Processing was interrupted."],
  ["render", "Could not combine these clips."],
  ["expired", "This download expired."],
  ["missing", "The export file is missing."],
]);
export function NominateClip({ id }: { id: string }) {
  const { api } = useRoster();
  const reviewRequest = useReviewRequest();
  const { t } = useLocale();
  const [state, set] = useState<"idle" | "posting" | "nominated" | "retry">("idle");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function nominate() {
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    set("posting");
    try {
      await reviewRequest<Item>(api + resource(id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal,
      });
      if (!signal.aborted) set("nominated");
    } catch {
      if (!signal.aborted) set("retry");
    }
  }
  if (state === "nominated") return <p role="status">{t("Clip nominated.")}</p>;
  return (
    <>
      {state === "retry" && (
        <p role="alert">{t("Could not confirm changes. Check for updated rows or retry.")}</p>
      )}
      <button
        type="button"
        className="secondary"
        disabled={state === "posting"}
        onClick={() => void nominate()}
      >
        {t("Nominate this clip")}
      </button>
    </>
  );
}
type Props = { account: Personal };
export default function Highlights({ account }: Props) {
  const { t } = useLocale();
  const [open, show] = useState<string>();
  const { owner } = useRoster();
  if (!owner) return null;
  return (
    <>
      <button className="secondary rosterButton" type="button" onClick={() => show(owner)}>
        {t("Highlights")}
      </button>
      {open === owner && <ReelRoom key={owner} account={account} close={() => show(undefined)} />}
    </>
  );
}
function ReelRoom({ account, close }: Props & { close: () => void }) {
  const { api, films, games, coach } = useRoster();
  const reviewRequest = useReviewRequest();
  const { tools } = useWorkspace();
  const { t } = useLocale();
  const { terms } = useFields();
  const title = useClipNames(films, terms.singular);
  const sessions = useSessionLabels(games).names;
  const [catalog, update] = useState<Catalog>();
  const [focus, choose] = useState("");
  const [plan, arrange] = useState<Reference[]>([]);
  const [nonce, replace] = useState(teachingId);
  const [revision, refresh] = useState(0);
  const [problem, warn] = useState<TranslationKey>();
  const [busy, mark] = useState(false);
  const [notice, announce] = useState<TranslationKey>();
  const [filter, search] = useState("");
  const [failed, error] = useState<string>();
  const node = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [drafts, change] = useState<Record<string, Item>>({});
  const keepEditing = useRef<HTMLButtonElement>(null);
  const [discard, ask] = useState(false);
  const canExport = coach && tools.includes("export");
  const sources = films
    .filter((f) => ["original", "ready"].includes(f.status))
    .sort((a, b) => (a.game_id ?? "").localeCompare(b.game_id ?? "") || gameOrder(a, b));
  const lookup = new Map(sources.map((f) => [f.id, f]));
  const items = new Map(catalog?.items.map((i) => [i.film_id, i]));
  const label = (id: string) => {
    const f = lookup.get(id);
    return f
      ? [sessions.get(f.game_id ?? "") ?? t("Ungrouped"), title(f)].join(" · ")
      : t("Source unavailable");
  };
  const candidates = sources.filter((f) =>
    label(f.id).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const selected = focus ? lookup.get(focus) : candidates[0];
  const active = selected && items.get(selected.id);
  const preview = useRef<HTMLVideoElement>(null);
  const position = useRef<{ id: string; time: number } | null>(null);
  function editReview(item: Item, next?: Item) {
    change((old) => {
      const edits = { ...old };
      if (next && (next.approved !== item.approved || next.consent !== item.consent))
        edits[item.film_id] = next;
      else delete edits[item.film_id];
      return edits;
    });
  }
  const dirty = (item: Item) => !!drafts[item.film_id];
  const chosen = new Set(plan.map((i) => i.film_id));
  const valid = (r: Reference) => {
    const item = items.get(r.film_id);
    return (
      lookup.has(r.film_id) &&
      item &&
      r.revision === item.revision &&
      item.consent &&
      item.approved &&
      !dirty(item)
    );
  };
  function dismiss() {
    if (busy || discard) return;
    if (plan.length || catalog?.items.some(dirty) || (!catalog && Object.keys(drafts).length)) {
      ask(true);
      node.current?.scrollTo(0, 0);
    } else close();
  }
  useEffect(() => {
    if (discard) keepEditing.current?.focus();
  }, [discard]);
  const pending = catalog?.jobs.some(waiting) ?? false;
  useEffect(() => {
    const dialog = node.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      request.current?.abort();
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (busy) return;
    let current: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function check(clear = false) {
      clearTimeout(timer);
      current?.abort();
      if (clear || document.hidden) {
        const video = preview.current;
        if (video?.dataset.source && video.readyState >= 1)
          position.current = { id: video.dataset.source, time: video.currentTime };
        update(undefined);
      }
      if (document.hidden) return;
      const controller = new AbortController();
      current = controller;
      const { signal } = controller;
      try {
        const next = await reviewRequest<Catalog>(api + "/api/highlights", { signal });
        if (!Array.isArray(next.items) || !Array.isArray(next.jobs)) throw new Error();
        if (!signal.aborted) {
          update(next);
          if (next.jobs.some((job) => job.id === nonce)) {
            arrange([]);
            replace(teachingId());
            announce("Reel queued.");
            warn(undefined);
          }
          warn((old) => (old === "Could not load highlights." ? undefined : old));
        }
      } catch {
        if (!signal.aborted) {
          update(undefined);
          warn("Could not load highlights.");
        }
      } finally {
        if (!signal.aborted) timer = setTimeout(() => void check(), pending ? 2500 : 30000);
      }
    }
    const recheck = () => void check(true);
    void check();
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      current?.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [api, busy, revision, pending, reviewRequest, nonce]);
  function setPlan(next: Reference[]) {
    replace(teachingId());
    arrange(next);
  }
  async function save(
    action: "nominate" | "review" | "export",
    data?: Pick<Item, "approved" | "consent">,
  ) {
    if (!catalog || busy || (action !== "export" && !selected)) return;
    const payload =
      action === "export"
        ? { ...account, id: nonce, items: plan }
        : action === "review"
          ? { revision: active?.revision, ...data }
          : {};
    mark(true);
    warn(undefined);
    announce(undefined);
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    try {
      const result = await reviewRequest<Item | Job>(
        api + (action === "export" ? "/api/highlights" : resource(selected!.id)),
        {
          method: action === "review" ? "PUT" : "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (signal.aborted) return;
      if ("state" in result) {
        setPlan([]);
        update({ ...catalog, jobs: [result, ...catalog.jobs.filter((j) => j.id !== result.id)] });
        announce("Reel queued.");
      } else {
        change((prev) => {
          const next = { ...prev };
          delete next[result.film_id];
          return next;
        });
        update({
          ...catalog,
          items: [result, ...catalog.items.filter((i) => i.film_id !== result.film_id)],
          jobs: [],
        });
        announce(action === "nominate" ? "Clip nominated." : "Review saved.");
      }
    } catch (e) {
      if (!signal.aborted) {
        if (e instanceof ApiResponseError && [403, 404, 409].includes(e.status)) update(undefined);
        if (e instanceof ApiResponseError && e.status === 429)
          warn("Export limit reached. Try again later.");
        else if (e instanceof ApiResponseError && e.status === 409)
          warn(
            e.message === "Another highlight export is active."
              ? "Another highlight export is active."
              : "Approval or consent changed. Review the selection.",
          );
        else warn("Could not confirm changes. Check for updated rows or retry.");
      }
    } finally {
      if (!signal.aborted) mark(false);
    }
  }
  return (
    <dialog
      ref={node}
      className="learningDialog reelRoom"
      aria-labelledby="reelTitle"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header>
        <h2 id="reelTitle">{t("Highlights")}</h2>
        <button className="secondary" type="button" disabled={busy || discard} onClick={dismiss}>
          {t("Close")}
        </button>
      </header>
      {discard && (
        <div role="alert">
          <p>{t("Discard changes?")}</p>
          <button ref={keepEditing} type="button" className="secondary" onClick={() => ask(false)}>
            {t("Keep editing")}
          </button>
          <button type="button" className="primary" onClick={close}>
            {t("Discard")}
          </button>
        </div>
      )}
      {problem && (
        <p role="alert">
          {t(problem)}{" "}
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              warn(undefined);
              error(undefined);
              refresh((n) => n + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      {!catalog && !problem && <p role="status">{t("Loading…")}</p>}
      {catalog && (
        <fieldset disabled={busy || discard}>
          <p>{t("Each clip needs coach approval and a recorded consent check before export.")}</p>
          <div className="reelGrid">
            <div>
              <label>
                {t("Find a clip")}
                <input
                  type="search"
                  value={filter}
                  onChange={(event) => {
                    announce(undefined);
                    search(event.target.value);
                    choose("");
                  }}
                />
              </label>
              <label>
                {t("Source clip")}
                <select
                  value={selected?.id ?? ""}
                  onChange={(event) => {
                    announce(undefined);
                    choose(event.target.value);
                  }}
                >
                  {!selected && <option value="">{t("No matching clips.")}</option>}
                  {candidates.map((f) => (
                    <option key={f.id} value={f.id}>
                      {label(f.id)}
                    </option>
                  ))}
                </select>
              </label>
              {selected && (
                <>
                  {failed === selected.id ? (
                    <p role="alert">
                      {t("Source unavailable")}{" "}
                      <button type="button" className="secondary" onClick={() => error(undefined)}>
                        {t("Retry")}
                      </button>
                    </p>
                  ) : (
                    <video
                      key={selected.id}
                      ref={preview}
                      data-source={selected.id}
                      onLoadedMetadata={({ currentTarget: video }) => {
                        // The room instance is tied to both account and team.
                        // Restore only after the catalog and media checks succeed.
                        const saved = position.current;
                        if (
                          saved?.id === selected.id &&
                          saved.time > 0 &&
                          saved.time < video.duration
                        )
                          video.currentTime = saved.time;
                        position.current = null;
                      }}
                      aria-label={t("Highlight source")}
                      crossOrigin="use-credentials"
                      controls
                      playsInline
                      preload="metadata"
                      onError={() => error(selected.id)}
                      src={api + "/api/films/" + encodeURIComponent(selected.id) + "/video"}
                    />
                  )}
                  {!active ? (
                    <button
                      type="button"
                      className="primary"
                      disabled={failed === selected.id}
                      onClick={() => void save("nominate")}
                    >
                      {t("Nominate clip")}
                    </button>
                  ) : coach ? (
                    <Decision
                      item={active}
                      draft={drafts[active.film_id] ?? active}
                      edit={(next) => editReview(active, next)}
                      save={(values) => void save("review", values)}
                    />
                  ) : null}
                </>
              )}
            </div>
            <div>
              <h3>{t("Nominations")}</h3>
              {!catalog.items.length && <p>{t("No nominations yet.")}</p>}
              <ol>
                {catalog.items
                  .filter((i) => lookup.has(i.film_id))
                  .map((i) => (
                    <li key={i.film_id}>
                      <button
                        type="button"
                        className="secondary"
                        aria-pressed={i === active}
                        onClick={() => {
                          search("");
                          choose(i.film_id);
                        }}
                      >
                        {label(i.film_id)}
                        <br />
                        {t(
                          dirty(i)
                            ? "Unsaved changes"
                            : !i.approved
                              ? "Awaiting approval"
                              : !i.consent
                                ? "Missing consent"
                                : "Approved with consent",
                        )}
                      </button>
                      {canExport && valid(i) && !chosen.has(i.film_id) && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={plan.length >= 12}
                          onClick={() =>
                            setPlan([...plan, { film_id: i.film_id, revision: i.revision }])
                          }
                        >
                          {t("Add to reel")} · {label(i.film_id)}
                        </button>
                      )}
                    </li>
                  ))}
              </ol>
            </div>
          </div>
          {canExport && (
            <>
              <h3>
                {t("Reel order")} · {plan.length} / 12
              </h3>
              <ol>
                {plan.map((ref, index) => (
                  <li key={ref.film_id}>
                    <strong>
                      {index + 1} · {label(ref.film_id)}
                    </strong>
                    {!valid(ref) && (
                      <span role="alert">
                        {t(
                          items.has(ref.film_id) && dirty(items.get(ref.film_id)!)
                            ? "Save or undo the review before exporting."
                            : "Approval or consent changed. Review the selection.",
                        )}
                      </span>
                    )}
                    {index > 0 && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          const next = [...plan];
                          next.splice(index, 1);
                          next.splice(index - 1, 0, ref);
                          setPlan(next);
                        }}
                      >
                        {t("Move earlier")} · {index + 1}
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setPlan(plan.filter((i) => i !== ref))}
                    >
                      {t("Remove")} · {index + 1}
                    </button>
                  </li>
                ))}
              </ol>
              <button
                type="button"
                className="primary"
                disabled={!plan.length || pending || !plan.every(valid)}
                onClick={() => void save("export")}
              >
                {t("Export clean reel")}
              </button>
              <p>
                {t("Exports contain the video without drawings, notes or questions.")}{" "}
                {t("Reels can be up to 10 minutes long.")} {t("Exports expire after 24 hours.")}
              </p>
              <ol aria-live="polite">
                {catalog.jobs.map((job) => (
                  <li key={job.id}>
                    <strong>{t(stateLabels[job.state])}</strong>
                    {job.film_ids.map(label).join(" → ")}
                    {job.reason && (
                      <span>{t(reasons.get(job.reason) ?? stateLabels[job.state])}</span>
                    )}
                    {job.state === "ready" &&
                      !busy &&
                      !discard &&
                      job.film_ids.every((key) => {
                        const row = items.get(key);
                        return row && valid(row);
                      }) && (
                        <a
                          download
                          href={api + "/api/highlights/" + encodeURIComponent(job.id) + "/video"}
                        >
                          {t("Download reel")}
                        </a>
                      )}
                    {(job.state === "failed" ||
                      job.reason === "expired" ||
                      job.reason === "missing") &&
                      job.reason !== "source" &&
                      job.film_ids.length > 0 && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={
                            plan.length > 0 ||
                            !job.film_ids.every((i) => {
                              const row = items.get(i);
                              return !!row && valid(row);
                            })
                          }
                          onClick={() =>
                            setPlan(
                              job.film_ids.map((key) => ({
                                film_id: key,
                                revision: items.get(key)!.revision,
                              })),
                            )
                          }
                        >
                          {t("Review and retry")}
                        </button>
                      )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </fieldset>
      )}
    </dialog>
  );
}
function Decision({
  item,
  draft,
  edit,
  save,
}: {
  item: Item;
  draft: Item;
  edit: (row?: Item) => void;
  save: (value: Pick<Item, "consent" | "approved">) => void;
}) {
  const { t } = useLocale();
  const { approved, consent } = draft;
  const conflict = draft.revision !== item.revision;
  return (
    <>
      {conflict && (
        <div role="alert">
          <p>
            {t(
              "The review changed. Your unsaved choices are shown below. Discard them to see the new review.",
            )}
          </p>
          <button type="button" className="secondary" onClick={() => edit()}>
            {t("Discard draft")}
          </button>
        </div>
      )}
      <label>
        <input
          type="checkbox"
          disabled={conflict}
          checked={approved}
          onChange={(e) => edit({ ...draft, approved: e.target.checked })}
        />
        {t("Coach approval")}
      </label>
      <label>
        <input
          type="checkbox"
          disabled={conflict}
          checked={consent}
          onChange={(e) => edit({ ...draft, consent: e.target.checked })}
        />
        {t("I checked consent for this clip.")}
      </label>
      <button
        type="button"
        className="primary"
        disabled={conflict || (consent === item.consent && approved === item.approved)}
        onClick={() => save({ approved, consent })}
      >
        {t("Save review")}
      </button>
      {item.consent && !conflict && (
        <button
          type="button"
          className="secondary"
          onClick={() => save({ consent: false, approved: item.approved })}
        >
          {t("Withdraw consent")}
        </button>
      )}
    </>
  );
}
