"use client";

import { useEffect, useState } from "react";
import { datedSessionName } from "./session-labels";
import ActionIcon from "../../components/action-icon";
import { useConfirm } from "../../components/confirmation";
import SegmentedChoice from "../../components/segmented-choice";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Game } from "../../lib/types";
import "./session-transfer.css";

type Team = { id: string; name: string };
type Action = "move" | "copy";
export type TransferOptions = {
  source: Team;
  sessionHint?: string;
  blocked: boolean;
  onComplete: (action: Action, team: Team) => void;
};

export default function SessionTransfer({
  api,
  session,
  sessionHint,
  source,
  blocked,
  onComplete,
  onBack,
  onBusyChange,
}: TransferOptions & {
  api: string;
  session: Game;
  onBack: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const name = [sessionHint, datedSessionName(session, locale)].filter(Boolean).join(" · ");
  const confirm = useConfirm(JSON.stringify([session.id, name]));
  const [action, setAction] = useState<Action>("move");
  const [teams, setTeams] = useState<Team[]>();
  const [target, setTarget] = useState("");
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const root = api + "/api/games/" + encodeURIComponent(session.id);
  const destination = teams?.find((team) => team.id === target);
  const label = action === "move" ? "Move session" : "Copy session";
  const effect =
    action === "move"
      ? "The original team will lose access to this session."
      : "Both teams will have independently editable sessions.";
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void apiJson<Team[]>(root + "/transfer-targets", { signal })
      .then((result) => {
        if (signal.aborted) return;
        if (
          !Array.isArray(result) ||
          !result.every(
            (team) =>
              typeof team?.id === "string" &&
              team.id &&
              typeof team.name === "string" &&
              team.name.trim() &&
              team.id !== source.id,
          )
        )
          throw new Error();
        setTeams(result);
      })
      .catch(() => {
        if (!signal.aborted) setError("Could not load eligible teams.");
      });
    return () => controller.abort();
  }, [root, source.id, reload]);

  async function submit() {
    if (!destination || pending || blocked) return;
    const route = source.name + " → " + destination.name;
    const prompt =
      locale === "de"
        ? "„" +
          name +
          "“ inklusive aller Videos, Spieldaten, Kommentare und Zeichnungen " +
          (action === "move" ? "verschieben" : "kopieren") +
          "?"
        : (action === "move" ? "Move" : "Copy") +
          " “" +
          name +
          "” including all videos, play data, comments and drawings?";
    if (!(await confirm(label, route + "\n" + prompt + " " + t(effect), action === "move"))) return;
    setError(undefined);
    setPending(true);
    onBusyChange(true);
    try {
      const result = await apiJson<{ id: string; team_id: string; action: Action }>(
        root + "/transfer",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, destination_team_id: destination.id }),
        },
      );
      if (
        typeof result?.id !== "string" ||
        !result.id ||
        result.team_id !== destination.id ||
        result.action !== action ||
        (result.id === session.id) !== (action === "move")
      )
        throw new Error();
      onComplete(action, destination);
    } catch (reason) {
      if (reason instanceof ApiResponseError && [403, 404].includes(reason.status)) {
        setTarget("");
        setTeams(undefined);
        setError("Session or team unavailable. Refresh the team list.");
      } else if (reason instanceof ApiResponseError && [409, 503].includes(reason.status)) {
        setError(
          reason.message === "Resolve team field values before transferring this session."
            ? "Team fields cannot transfer between teams. Export your clips as CSV before clearing those values."
            : reason.message === "Wait until video processing and deletion are complete."
              ? "Wait until video processing and deletion are complete."
              : action === "copy"
                ? "Unable to copy the video files. Check the media storage."
                : "Session changed. Refresh and try again.",
        );
      } else {
        setError("Could not confirm the transfer. Check the destination before trying again.");
      }
    } finally {
      setPending(false);
      onBusyChange(false);
    }
  }

  return (
    <section className="sessionTransfer" aria-label={t("Move or copy session")}>
      <button
        className="secondary transferBack"
        type="button"
        onClick={onBack}
        disabled={pending}
        autoFocus
      >
        <ActionIcon name="back" />
        {t("Session details")}
      </button>
      <div className="transferSource">
        <strong>{name}</strong>
        <span>{source.name}</span>
      </div>
      {blocked ? (
        <p role="status">
          {t("Finish uploads and save or discard pending edits before transferring this session.")}
        </p>
      ) : teams?.length ? (
        <>
          <SegmentedChoice
            label={t("Action")}
            showLabel={false}
            required
            value={action}
            disabled={pending}
            options={[
              { value: "move", label: "Move" },
              { value: "copy", label: "Copy" },
            ]}
            onChange={(value) => {
              setAction(value as Action);
              setError(undefined);
            }}
          />
          <label>
            {t("Destination team")}
            <select
              value={target}
              disabled={pending}
              onChange={(event) => {
                setTarget(event.target.value);
                setError(undefined);
              }}
            >
              <option value="" disabled>
                {t("Choose team")}
              </option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <p>{t(effect)}</p>
          <button
            type="button"
            className="primary transferSubmit"
            onClick={() => void submit()}
            disabled={!destination || pending}
          >
            <ActionIcon name={action} />
            {t(pending ? "Please wait…" : label)}
          </button>
        </>
      ) : teams ? (
        <p role="status">{t("No other teams are available to you in this club.")}</p>
      ) : (
        !error && <p role="status">{t("Loading teams…")}</p>
      )}
      {error && (
        <div className="notice error" role="alert">
          {t(error)}
          {!teams && (
            <button
              className="secondary"
              type="button"
              onClick={() => {
                setError(undefined);
                setReload((n) => n + 1);
              }}
            >
              {t("Retry")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
