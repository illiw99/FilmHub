"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Film } from "../../lib/types";
import { useLocale } from "../../lib/locale";
import { useClipNames, gameOrder } from "../library/session-labels";
import { useFields } from "./fields";
import { useRoster } from "./roster";
import {
  breakdownProblem,
  createChange,
  dataFields,
  displayValue,
  missing,
  rawValue,
  submitBatch,
  type Target,
} from "./breakdown-fields";
import BreakdownImport from "./breakdown-import";

type Props = {
  api: string;
  game: string;
  films: Film[];
  selected: Film[];
  dirty: boolean;
  pendingPlayIds: ReadonlySet<string>;
  update: (films: Film[]) => void;
  open: (id: string, resolveDraft?: boolean) => void;
};
type Queue = { fields: string[]; ids?: string[] };
const tools = ["Missing data", "Copy fields", "Import breakdown"] as const;
type Tool = (typeof tools)[number];

export default function BreakdownTools(props: Props) {
  const { t } = useLocale();
  const { ready } = useFields();
  const [tool, show] = useState<Tool | null>(null);
  return (
    <>
      <button
        className="secondary"
        type="button"
        disabled={!ready || !props.films.length}
        onClick={() => show("Missing data")}
      >
        {t("Breakdown tools")}
      </button>
      {tool && <ToolsDialog {...props} tool={tool} show={show} />}
    </>
  );
}
function ToolsDialog({
  game,
  api,
  films,
  dirty,
  pendingPlayIds,
  selected,
  update,
  open,
  tool,
  show,
}: Props & { tool: Tool; show: (next: Tool | null) => void }) {
  const { t, locale } = useLocale();
  const { profileFor, ready } = useFields();
  const { owner, reload } = useRoster();
  const profile = profileFor(game);
  const fields = dataFields(profile, t);
  const ordered = [...films].sort(gameOrder);
  const unsaved = ordered.filter((film) => pendingPlayIds.has(film.id));
  const blocked = !ready || dirty || unsaved.length > 0;
  const title = useClipNames(ordered, profile.terms.singular);
  const node = useRef<HTMLDialogElement>(null);
  const [busy, mark] = useState(false);
  const [source, select] = useState("");
  const [copy, setCopy] = useState<string[]>([]);
  const [failed, fail] = useState<ReturnType<typeof breakdownProblem>>();
  const [message, report] = useState("");
  const key = "filmhub.queue." + owner + "." + game;
  const [queue, review] = useState<Queue>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (Array.isArray(saved?.fields) && (!saved.ids || Array.isArray(saved.ids))) return saved;
    } catch {}
    return { fields: [] };
  });
  const subset = new Set(queue.ids ?? []);
  const scope = queue.ids ? ordered.filter((f) => subset.has(f.id)) : ordered;
  const wanted = fields.filter((f) => queue.fields.includes(f.id));
  const incomplete = scope
    .map((film) => ({ film, blank: wanted.filter((f) => missing(rawValue(film, f))) }))
    .filter((item) => item.blank.length);
  function changeQueue(value: Queue) {
    review(value);
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }
  useEffect(() => {
    const dialog = node.current!;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  function options(
    list: string[],
    change: (list: string[]) => void,
    render?: (field: Target) => string,
  ) {
    return (
      <div className="logFieldGrid">
        {fields.map((f) => (
          <label key={f.id}>
            <input
              type="checkbox"
              checked={list.includes(f.id)}
              onChange={(event) =>
                change(event.target.checked ? [...list, f.id] : list.filter((id) => id !== f.id))
              }
            />
            <span>
              {f.label}
              {render && <small>{render(f)}</small>}
            </span>
          </label>
        ))}
      </div>
    );
  }
  const index = source ? ordered.findIndex((f) => f.id === source) : 0;
  const from = ordered[index];
  const to = index < 0 ? undefined : ordered[index + 1];
  const picked = fields.filter((f) => copy.includes(f.id));
  const eligible =
    from && to ? picked.filter((f) => !missing(rawValue(from, f)) && missing(rawValue(to, f))) : [];
  async function carry() {
    if (busy || blocked || !eligible.length || !from || !to) return;
    mark(true);
    fail(undefined);
    report("");
    try {
      const rows = [
        createChange(
          to,
          eligible.map((f) => [f, rawValue(from, f)]),
        ),
      ];
      const result = await submitBatch(api, game, { rows, copy_from: from.id }, true);
      if (result.errors.length) {
        fail(breakdownProblem(result.errors[0].detail));
        return;
      }
      if (result.films.length !== 1 || result.films[0].id !== to.id) throw new Error();
      if (!node.current?.open) return;
      update(result.films);
      report(t("Copied fields") + " · " + eligible.length + " → " + title(to));
      select(to.id);
    } catch {
      fail(breakdownProblem());
    } finally {
      mark(false);
    }
  }
  function close() {
    if (!busy) show(null);
  }
  return createPortal(
    <dialog
      className="rosterDialog logTools"
      ref={node}
      aria-label={t("Breakdown tools")}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2>{t("Breakdown tools")}</h2>
        <button className="secondary" type="button" disabled={busy} onClick={close}>
          {t("Close")}
        </button>
      </header>
      <div className="logToolsRow">
        {tools.map((name) => (
          <button
            type="button"
            className={tool === name ? "primary" : "secondary"}
            key={name}
            disabled={busy}
            aria-pressed={tool === name}
            onClick={() => {
              fail(undefined);
              report("");
              show(name);
            }}
          >
            {t(name)}
          </button>
        ))}
      </div>
      {blocked && <p role="status">{t("Wait for pending edits and check any errors first.")}</p>}
      {unsaved.length > 0 && (
        <div className="logToolsRow">
          {unsaved.map((film) => (
            <button
              type="button"
              key={film.id}
              className="secondary"
              disabled={busy}
              onClick={() => {
                close();
                open(film.id, true);
              }}
            >
              {t("Review unsaved clip")} · {title(film)}
            </button>
          ))}
        </div>
      )}
      <fieldset disabled={busy || blocked}>
        {tool === "Missing data" ? (
          <>
            <div className="logToolsRow">
              <button
                className="secondary"
                type="button"
                aria-pressed={!queue.ids}
                onClick={() => changeQueue({ fields: queue.fields })}
              >
                {t("Whole session")} · {ordered.length}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={!selected.length}
                aria-pressed={!!queue.ids}
                onClick={() => changeQueue({ ...queue, ids: selected.map((f) => f.id) })}
              >
                {t("Use selected rows")} · {selected.length}
              </button>
            </div>
            {!wanted.length ? (
              <p>{t("Choose fields to check.")}</p>
            ) : (
              <div className="logToolsRow">
                <span role="status">
                  {queue.ids ? t("Selected rows") : t("Whole session")} · {t("Incomplete")} ·{" "}
                  {incomplete.length} / {scope.length}
                </span>
                {incomplete.length > 0 && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      close();
                      open(incomplete[0].film.id);
                    }}
                  >
                    {t("Review next incomplete clip")}
                  </button>
                )}
              </div>
            )}
            {options(queue.fields, (fields) => changeQueue({ ...queue, fields }))}
            {incomplete.length > 0 && (
              <ul>
                {incomplete.map(({ film, blank }) => (
                  <li key={film.id}>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        close();
                        open(film.id);
                      }}
                    >
                      {title(film)}
                    </button>
                    <span>{blank.map((f) => f.label).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : tool === "Copy fields" ? (
          <>
            <p>
              {t("Only empty fields on the next clip will change. Player links are never copied.")}
            </p>
            <label>
              {t("Copy from")}
              <select
                value={from?.id ?? ""}
                onChange={(event) => {
                  select(event.target.value);
                  fail(undefined);
                  report("");
                }}
              >
                {ordered.map((film, i) => (
                  <option key={film.id} value={film.id}>
                    {i + 1} · {title(film)}
                  </option>
                ))}
              </select>
            </label>
            {from && to ? (
              <>
                <p>
                  {t("Next clip")} · {title(to)}
                </p>
                {options(
                  copy,
                  (keys) => {
                    setCopy(keys);
                    fail(undefined);
                    report("");
                  },
                  (f) =>
                    !missing(rawValue(to, f))
                      ? t("Already filled")
                      : missing(rawValue(from, f))
                        ? t("Empty")
                        : displayValue(f, rawValue(from, f), locale),
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={!eligible.length}
                  onClick={() => void carry()}
                >
                  {t("Copy to next clip")} · {eligible.length}
                </button>
              </>
            ) : (
              <p>{t("End of session")}</p>
            )}
            {failed && (
              <p role="alert">
                {t(failed)}{" "}
                <button
                  className="secondary"
                  type="button"
                  onClick={async () => {
                    mark(true);
                    try {
                      await reload();
                      fail(undefined);
                    } catch {
                      fail(breakdownProblem());
                    } finally {
                      mark(false);
                    }
                  }}
                >
                  {t("Refresh")}
                </button>
              </p>
            )}
            {message && <p role="status">{message}</p>}
          </>
        ) : (
          <BreakdownImport
            api={api}
            game={game}
            fields={fields}
            films={ordered}
            busy={busy || blocked}
            mark={mark}
            update={(rows) => {
              if (node.current?.open) update(rows);
            }}
          />
        )}
      </fieldset>
    </dialog>,
    document.body,
  );
}
