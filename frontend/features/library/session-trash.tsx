"use client";

import { useEffect, useRef, useState } from "react";
import { datedSessionName } from "./session-labels";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import { Button } from "../../components/ui";
import { ApiResponseError, apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Game } from "../../lib/types";
import SessionDialog from "./session-dialog";
import "./session-trash.css";

type Summary = Pick<Game, "id" | "title" | "season" | "week" | "played_on">;
type TrashedSession = Summary & {
  deleted_at: string;
  purge_at: string;
  restorable: boolean;
  film_count: number;
};

export type TrashOptions = {
  filmIds: string[];
  blocked: boolean;
  onComplete: () => void;
};

export function sessionInfo(session: Summary, count: number, locale: string) {
  return [
    session.season,
    session.week != null && (locale === "de" ? "Woche " : "Week ") + session.week,
    session.played_on && new Date(session.played_on + "T12:00:00").toLocaleDateString(locale),
    count + (count === 1 ? " Clip" : " Clips"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export async function changeRetention(
  api: string,
  session: Summary,
  change: { film_ids: string[] } | { deleted_at: string },
) {
  const { id, title, season, week, played_on } = session;
  const action = "film_ids" in change ? "trash" : "restore";
  const result = await apiJson<{ id: string; action: string }>(
    api + "/api/games/" + encodeURIComponent(id) + "/" + action,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        action === "trash"
          ? { id, title, season, week: week ?? null, played_on, ...change }
          : change,
      ),
    },
  );
  if (result?.id !== id || result.action !== action) throw new Error();
}

export function retentionError(reason: unknown): TranslationKey {
  if (reason instanceof ApiResponseError) {
    if (reason.status === 410) return "The 30-day restore period has expired.";
    if (reason.message === "Wait until clip deletion is complete.") return reason.message;
    if ([403, 404, 409].includes(reason.status)) return "Session changed. Refresh and try again.";
  }
  return "Could not confirm the change. Check Session Trash and try again.";
}

export default function SessionTrash({
  api,
  disabled,
  onBusyChange,
  onRestored,
}: {
  api: string;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onRestored: (title: string) => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const confirm = useConfirm();
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<TrashedSession[]>();
  const [error, setError] = useState<TranslationKey>();
  const [pending, setPending] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError(undefined);
    setRows(undefined);
    void apiJson<TrashedSession[]>(api + "/api/games/trash", { signal })
      .then((items) => {
        if (signal.aborted) return;
        if (
          !Array.isArray(items) ||
          !items.every(
            (item) =>
              typeof item?.id === "string" &&
              item.id &&
              typeof item.title === "string" &&
              typeof item.season === "string" &&
              (item.week === null || Number.isInteger(item.week)) &&
              (item.played_on === null || typeof item.played_on === "string") &&
              Number.isSafeInteger(item.film_count) &&
              item.film_count >= 0 &&
              Number.isFinite(Date.parse(item.deleted_at)) &&
              Number.isFinite(Date.parse(item.purge_at)) &&
              typeof item.restorable === "boolean",
          )
        )
          throw new Error();
        setRows(items);
      })
      .catch(() => {
        if (!signal.aborted) setError("Could not load Session Trash.");
      });
    return () => controller.abort();
  }, [open, retry, api]);

  async function restore(row: TrashedSession) {
    if (disabled || pending || !row.restorable) return;
    if (
      !(await confirm(
        "Restore session",
        row.title +
          "\n" +
          sessionInfo(row, row.film_count, locale) +
          "\n" +
          t("Restore this session and its clips to the team library?"),
        false,
      ))
    )
      return;
    setError(undefined);
    setPending(row.id);
    onBusyChange(true);
    try {
      await changeRetention(api, row, { deleted_at: row.deleted_at });
      await onRestored(datedSessionName(row, locale));
      setOpen(false);
    } catch (reason) {
      setError(retentionError(reason));
      if (reason instanceof ApiResponseError && reason.status === 410)
        setRows((items) =>
          items?.map((item) => (item === row ? { ...row, restorable: false } : item)),
        );
    } finally {
      setPending("");
      onBusyChange(false);
    }
  }

  return (
    <>
      <button
        ref={opener}
        className="secondary libraryTrash"
        type="button"
        disabled={disabled}
        title={t("Session Trash")}
        aria-label={t("Session Trash")}
        aria-haspopup="dialog"
        onClick={() => {
          setRows(undefined);
          setError(undefined);
          setOpen(true);
        }}
      >
        <ActionIcon name="trash" />
      </button>
      {open && (
        <SessionDialog
          title={t("Session Trash")}
          busy={!!pending}
          returnFocus={opener.current}
          onClose={() => setOpen(false)}
        >
          <div className="sessionTrash">
            <p>
              {t(
                "Sessions and their clips stay in Trash for 30 days. Restore them before the deadline shown.",
              )}
            </p>
            {!rows && !error && <p role="status">{t("Loading Trash…")}</p>}
            {error && (
              <div role="alert" className="notice error">
                {t(error)}{" "}
                <Button type="button" variant="secondary" onClick={() => setRetry((n) => n + 1)}>
                  {t("Retry")}
                </Button>
              </div>
            )}
            {rows?.length === 0 && <p role="status">{t("No sessions in Trash.")}</p>}
            {rows?.map((row) => (
              <article key={row.id}>
                <div>
                  <strong>{row.title}</strong>
                  <span>{sessionInfo(row, row.film_count, locale)}</span>
                  <span>
                    {t("Deleted on")}: {new Date(row.deleted_at).toLocaleDateString(locale)}
                  </span>
                  <span>
                    {t("Permanently deleted on")}:{" "}
                    {new Date(row.purge_at).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                </div>
                {row.restorable ? (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-description={datedSessionName(row, locale)}
                    disabled={disabled || !!pending}
                    onClick={() => void restore(row)}
                  >
                    <ActionIcon name="reset" />{" "}
                    {t(pending === row.id ? "Please wait…" : "Restore session")}
                  </Button>
                ) : (
                  <strong>{t("Retention expired")}</strong>
                )}
              </article>
            ))}
          </div>
        </SessionDialog>
      )}
    </>
  );
}
