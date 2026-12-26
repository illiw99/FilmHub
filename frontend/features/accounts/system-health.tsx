"use client";

import { useEffect, useState } from "react";
import ActionIcon from "../../components/action-icon";
import { LoadingState } from "../../components/content-state";
import { Button } from "../../components/ui";
import { ApiResponseError, apiJson } from "../../lib/api-client";
import { useLocale, type TranslationKey } from "../../lib/locale";
import type { Team } from "./admin-console";

type Result =
  | { invalid: true }
  | { invalid?: false; at: string; success: boolean; duration_seconds: number; stale: boolean };
type Diagnostics = {
  checked_at?: string;
  disk: { total_bytes: number; used_bytes: number; free_bytes: number; low: boolean } | null;
  worker: { online: boolean; last_seen: string | null };
  queue: { queued: number; processing: number; failed: number; deleting: number };
  backups: { invalid?: boolean; backup?: Result; verify?: Result };
  alerts: "off" | "enabled" | "misconfigured" | "failed";
  email_configured: boolean;
  email_delivery_failed: boolean;
  processing_failures: { id: string; team_id: string }[];
};
type StorageTeam = {
  id: string;
  name: string;
  trash: boolean;
  original_bytes: number;
  playback_bytes: number;
  films: number;
  incomplete: boolean;
};
type Club = { id: string; name: string; teams: StorageTeam[] };

function validStorage(data: Club[]) {
  return (
    Array.isArray(data) &&
    data.every(
      (club) =>
        Array.isArray(club?.teams) &&
        club.teams.every(
          (team) => Number.isFinite(team?.original_bytes) && Number.isFinite(team?.playback_bytes),
        ),
    )
  );
}

function validDiagnostics(data: Diagnostics) {
  // The preceding API version returns only email status and failed film IDs.
  return (
    Array.isArray(data?.processing_failures) &&
    data.processing_failures.every(
      (item) => typeof item?.id === "string" && typeof item?.team_id === "string",
    )
  );
}

function useReport<T>(url: string, revision: number, valid: (data: T) => boolean, live = false) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await apiJson<T>(url, { signal });
        if (signal.aborted) return;
        if (!valid(response)) throw new Error("Invalid operations response");
        setData(response);
        setFailed(false);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiResponseError && [401, 403].includes(error.status))
          setData(undefined);
        setFailed(true);
      }
    }
    void load();
    const timer = live
      ? window.setInterval(() => {
          if (!document.hidden) void load();
        }, 30000)
      : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [url, revision, attempt, live, valid]);
  return {
    data,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}

function bytes(value: number, locale: string) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return value.toLocaleString(locale, { maximumFractionDigits: 1 }) + "\u00a0" + units[unit];
}

function ReportError({ retry }: { retry: () => void }) {
  const { t } = useLocale();
  return (
    <div className="healthRetry" role="alert">
      {t("Could not update this report. Check your connection.")}
      <Button type="button" variant="secondary" onClick={retry}>
        {t("Retry")}
      </Button>
    </div>
  );
}

function Storage({ api, revision }: { api: string; revision: number }) {
  const { locale, t } = useLocale();
  const { data, failed, retry } = useReport<Club[]>(
    api + "/admin/diagnostics/storage",
    revision,
    validStorage,
  );
  return (
    <>
      {failed && <ReportError retry={retry} />}
      {!data && !failed && <LoadingState label={t("Loading storage…")} />}
      {data && (
        <div
          className="healthBreakdown"
          tabIndex={0}
          role="region"
          aria-label={t("Storage by club and team")}
        >
          <p>
            {t(
              "Logical sizes include Trash. Linked copies count for each team but share disk space.",
            )}
          </p>
          {!data.length && <p>{t("No clubs yet.")}</p>}
          {data.map((club) => (
            <section key={club.id}>
              <h4>
                {club.name}
                <span>
                  {bytes(
                    club.teams.reduce(
                      (sum, item) => sum + item.original_bytes + item.playback_bytes,
                      0,
                    ),
                    locale,
                  )}
                  {club.teams.some((team) => team.incomplete) && "*"}
                </span>
              </h4>
              {!club.teams.length && <p>{t("No teams yet.")}</p>}
              {club.teams.map((team) => (
                <div className="healthTeam" key={team.id}>
                  <span>
                    {team.name}
                    {team.trash && " · " + t("Trash")}
                  </span>
                  <strong>
                    {bytes(team.original_bytes + team.playback_bytes, locale)}
                    {team.incomplete && "*"}
                  </strong>
                  <small>
                    {t("Originals")} ({team.films}): {bytes(team.original_bytes, locale)} ·{" "}
                    {t("Playback files")}: {bytes(team.playback_bytes, locale)}
                  </small>
                </div>
              ))}
            </section>
          ))}
          {data.some((club) => club.teams.some((team) => team.incomplete)) && (
            <p className="adminFailure">
              {t(
                "* Partial total. Some playback files could not be measured. Check storage and refresh.",
              )}
            </p>
          )}
        </div>
      )}
    </>
  );
}

function Backup({ label, result }: { label: TranslationKey; result?: Result }) {
  const { locale, t } = useLocale();
  return (
    <div className="healthBackup">
      <strong>{t(label)}</strong>
      {!result ? (
        <span>{t("Not configured")}</span>
      ) : result.invalid ? (
        <span className="adminFailure">{t("Check the status file.")}</span>
      ) : (
        <>
          <span className={!result.success || result.stale ? "adminFailure" : undefined}>
            {t(!result.success ? "Failed" : result.stale ? "Overdue" : "Successful")}
          </span>
          <small>
            {new Date(result.at).toLocaleString(locale)} ·{" "}
            {result.duration_seconds.toLocaleString(locale)} s
          </small>
        </>
      )}
    </div>
  );
}

const alertLabels = {
  off: "Off",
  enabled: "Enabled",
  misconfigured: "Check recipient and SMTP settings.",
  failed: "Delivery failed. Check SMTP and storage.",
} as const;

export default function SystemHealth({
  api,
  revision,
  teams,
}: {
  api: string;
  revision: number;
  teams: Team[];
}) {
  const { locale, t } = useLocale();
  const { data, failed, retry } = useReport<Diagnostics>(
    api + "/admin/diagnostics",
    revision,
    validDiagnostics,
    true,
  );
  const [expanded, setExpanded] = useState(false);
  const { disk, worker, queue, backups, alerts } = data ?? {};
  return (
    <>
      <div className="healthHeading">
        <h2>{t("Operations")}</h2>
        {data?.checked_at && (
          <small role="status">
            {t("Updated")} {new Date(data.checked_at).toLocaleTimeString(locale)}
          </small>
        )}
      </div>
      {failed && <ReportError retry={retry} />}
      {!data && !failed && <LoadingState label={t("Loading system health…")} />}
      {data && (
        <div className="adminDiagnostics">
          {worker && (
            <section className="adminSurface">
              <h3>
                <ActionIcon name="film" />
                {t("Media storage")}
              </h3>
              {disk ? (
                <>
                  <dl className="healthMetrics">
                    <div>
                      <dt>{t("Free")}</dt>
                      <dd>{bytes(disk.free_bytes, locale)}</dd>
                    </div>
                    <div>
                      <dt>{t("Used")}</dt>
                      <dd>{bytes(disk.used_bytes, locale)}</dd>
                    </div>
                    <div>
                      <dt>{t("Capacity")}</dt>
                      <dd>{bytes(disk.total_bytes, locale)}</dd>
                    </div>
                  </dl>
                  <progress
                    aria-label={t("Used disk space")}
                    value={disk.used_bytes}
                    max={disk.total_bytes || 1}
                  />
                  {disk.low && (
                    <p className="adminFailure">
                      {t("Low space. Free up storage before uploading more video.")}
                    </p>
                  )}
                </>
              ) : (
                <p className="adminFailure">{t("Storage unavailable. Check the media volume.")}</p>
              )}
              <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
                <summary>{t("Storage by club and team")}</summary>
                {expanded && <Storage api={api} revision={revision} />}
              </details>
            </section>
          )}
          <section className="adminSurface">
            <h3>
              <ActionIcon name="activity" />
              {t("Video processing")}
            </h3>
            {worker && (
              <>
                <div className="healthWorker">
                  <span className="adminStatus" data-state={worker.online ? "active" : "disabled"}>
                    {t(worker.online ? "Worker online" : "No worker heartbeat")}
                  </span>
                  {worker.last_seen && (
                    <small>
                      {t("Last seen")} {new Date(worker.last_seen).toLocaleString(locale)}
                    </small>
                  )}
                </div>
                {!worker.online && (
                  <p className="adminFailure">{t("Check the worker service and shared volume.")}</p>
                )}
              </>
            )}
            {queue && (
              <dl className="healthMetrics healthQueue">
                <div>
                  <dt>{t("Queued")}</dt>
                  <dd>{queue.queued}</dd>
                </div>
                <div>
                  <dt>{t("Processing")}</dt>
                  <dd>{queue.processing}</dd>
                </div>
                <div>
                  <dt>{t("Deleting")}</dt>
                  <dd>{queue.deleting}</dd>
                </div>
                <div>
                  <dt>{t("Failed")}</dt>
                  <dd className={queue.failed ? "adminFailure" : undefined}>{queue.failed}</dd>
                </div>
              </dl>
            )}
            {data.processing_failures.length ? (
              <details>
                <summary className="adminFailure">
                  {t("Processing failures")} ({data.processing_failures.length})
                </summary>
                <p>
                  {t(
                    "Up to 100 failed videos. Check source format and storage, then retry in Manage videos.",
                  )}
                </p>
                <ul className="healthFailures" tabIndex={0} aria-label={t("Processing failures")}>
                  {data.processing_failures.map((item) => (
                    <li key={item.id}>
                      {teams.find((team) => team.id === item.team_id)?.name ?? item.team_id}
                      <small>
                        {t("Film")} {item.id}
                      </small>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <p>{t("No processing failures.")}</p>
            )}
          </section>
          {backups && (
            <section className="adminSurface">
              <h3>
                <ActionIcon name="history" />
                {t("Data protection")}
              </h3>
              {backups.invalid ? (
                <p className="adminFailure">{t("Check the status file.")}</p>
              ) : (
                <>
                  <Backup label="Backup" result={backups.backup} />
                  <Backup label="Restore test" result={backups.verify} />
                  {[backups.backup, backups.verify].some(
                    (result) => result && !result.invalid && (!result.success || result.stale),
                  ) && (
                    <p className="adminFailure">{t("Check the backup schedule and job logs.")}</p>
                  )}
                </>
              )}
            </section>
          )}
          <section className="adminSurface">
            <h3>
              <ActionIcon name="mail" />
              {t("Notifications")}
            </h3>
            <div className="healthBackup">
              <strong>{t("Email delivery:")}</strong>
              <span>{t(data.email_configured ? "SMTP configured" : "Manual links")}</span>
            </div>
            {data.email_delivery_failed && (
              <p className="adminFailure">
                {t("Latest delivery attempt failed. Share links manually and check SMTP settings.")}
              </p>
            )}
            {alerts && (
              <div className="healthBackup">
                <strong>{t("Failure alerts")}</strong>
                <span
                  className={
                    alerts === "misconfigured" || alerts === "failed" ? "adminFailure" : undefined
                  }
                >
                  {t(alertLabels[alerts])}
                </span>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
