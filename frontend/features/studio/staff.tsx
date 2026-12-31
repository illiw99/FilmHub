"use client";
import { useEffect, useState } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import { useConfirm } from "../../components/confirmation";
import type { Game, StaffScope } from "../../lib/types";
import { datedSessionName, useSessionLabels } from "../library/session-labels";
import { uploadStorageKey } from "../film/upload-recovery";
import UploadPlays from "../film/upload-plays";
import "./staff.css";

type Assignment = {
  membership_id: string;
  mode: StaffScope["mode"] | "member";
  game_ids: string[];
  revision: number;
};
type Member = { membership_id: string; name: string };

export function StaffAssignments({ api, members }: { api: string; members: Member[] }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ games: Game[]; members: Assignment[] }>();
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setData(undefined);
    setFailed(false);
    Promise.all([
      apiJson<Game[]>(api + "/api/games", { signal }),
      apiJson<Assignment[]>(api + "/api/staff", { signal }),
    ])
      .then(([games, assignments]) => {
        if (!signal.aborted) setData({ games, members: assignments });
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [api, members, open, reload]);
  const names = new Map(members.map((item) => [item.membership_id, item.name]));
  const counts = new Map<string, number>();
  for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const available = data?.members.filter((item) => names.has(item.membership_id)) ?? [];
  const target = available.find((item) => item.membership_id === selection) ?? available[0];
  function refresh() {
    setReload((i) => i + 1);
  }
  return (
    <details className="staffAssignments" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t("Session access")}</summary>
      {open &&
        (failed ? (
          <p role="alert">
            {t("Could not load session access.")}{" "}
            <button type="button" className="secondary" onClick={refresh}>
              {t("Retry")}
            </button>
          </p>
        ) : !data ? (
          <p role="status">{t("Loading…")}</p>
        ) : target ? (
          <>
            <label>
              {t("Member")}
              <select
                disabled={busy}
                value={target.membership_id}
                onChange={(event) => setSelection(event.target.value)}
              >
                {available.map((item) => (
                  <option key={item.membership_id} value={item.membership_id}>
                    {names.get(item.membership_id)}
                    {(counts.get(names.get(item.membership_id) ?? "") ?? 0) > 1 &&
                      " · #" + item.membership_id.slice(-6)}
                  </option>
                ))}
              </select>
            </label>
            <EditScope
              key={target.membership_id}
              api={api}
              games={data.games}
              current={target}
              busy={busy}
              setBusy={setBusy}
              refresh={refresh}
              onSaved={(assignment) =>
                setData(
                  (last) =>
                    last && {
                      ...last,
                      members: last.members.map((item) =>
                        item.membership_id === target.membership_id ? assignment : item,
                      ),
                    },
                )
              }
            />
          </>
        ) : (
          <p>{t("Only members without coach or manager rights can be assigned.")}</p>
        ))}
    </details>
  );
}

function EditScope({
  api,
  games,
  current,
  onSaved,
  refresh,
  busy,
  setBusy,
}: {
  api: string;
  games: Game[];
  current: Assignment;
  onSaved: (row: Assignment) => void;
  refresh: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { t } = useLocale();
  const confirm = useConfirm(current.membership_id);
  const [mode, setMode] = useState(current.mode);
  const [selected, setSelected] = useState(current.game_ids);
  const [message, setMessage] = useState<"saved" | "stale" | "error">();
  const { names } = useSessionLabels(games);
  const ids = mode === "member" ? [] : selected;
  const dirty =
    mode !== current.mode ||
    ids.length !== current.game_ids.length ||
    ids.some((id) => !current.game_ids.includes(id));
  async function save() {
    if (busy || !dirty) return;
    if (
      mode === "member" &&
      !(await confirm(
        "Restore member access",
        t("Restore access to the whole team library and normal member permissions?"),
      ))
    )
      return;
    setBusy(true);
    setMessage(undefined);
    try {
      const row = await apiJson<Assignment>(api + "/api/staff/" + current.membership_id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: current.revision, mode, game_ids: ids }),
      });
      onSaved(row);
      setSelected(row.game_ids);
      setMessage("saved");
    } catch (error) {
      setMessage(error instanceof ApiResponseError && error.status === 409 ? "stale" : "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onChange={() => setMessage(undefined)}
    >
      <fieldset disabled={busy}>
        <label>
          {t("Access level")}
          <select value={mode} onChange={(e) => setMode(e.target.value as Assignment["mode"])}>
            <option value="member">{t("Member · full library")}</option>
            <option value="upload">{t("Upload only")}</option>
            <option value="analyst">{t("Analyst")}</option>
          </select>
        </label>
        {mode !== "member" && (
          <>
            <p>
              {t(
                mode === "upload"
                  ? "Upload local files to selected sessions without viewing film."
                  : "Review and tag only the selected sessions.",
              )}
            </p>
            <div className="staffList" role="group" aria-label={t("Assigned sessions")}>
              {games.map((game) => (
                <label key={game.id} className="staffChoice">
                  <input
                    type="checkbox"
                    checked={selected.includes(game.id)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, game.id]
                          : selected.filter((id) => id !== game.id),
                      )
                    }
                  />
                  {names.get(game.id)}
                </label>
              ))}
            </div>
            {selected.length > 0 && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSelected([]);
                  setMessage(undefined);
                }}
              >
                {t("Clear assignments")}
              </button>
            )}
            {!selected.length && (
              <p>{t("No sessions selected. Saving removes all film and upload access.")}</p>
            )}
          </>
        )}
        <button className="primary" type="submit" disabled={!dirty}>
          {t(busy ? "Saving…" : "Save access")}
        </button>
      </fieldset>
      {message === "saved" && <p role="status">{t("Access saved.")}</p>}
      {message === "error" && <p role="alert">{t("Could not save changes.")}</p>}
      {message === "stale" && (
        <p role="alert">
          {t("Access changed. Reload before editing.")}{" "}
          <button type="button" className="secondary" onClick={refresh}>
            {t("Refresh")}
          </button>
        </p>
      )}
    </form>
  );
}

export type UploadTarget = Pick<Game, "id" | "title" | "played_on">;
export function UploadDesk({
  games,
  api,
  ownerKey,
  gameId,
  busy,
  pending,
  onBusyChange,
  onPendingChange,
  onTarget,
}: {
  onTarget: (id: string) => void;
  games: UploadTarget[];
  api: string;
  ownerKey: string;
  gameId: string;
  busy: boolean;
  pending: number;
  onBusyChange: (value: boolean) => void;
  onPendingChange: (count: number) => void;
}) {
  const { t, locale } = useLocale();
  const [id, setId] = useState(gameId);
  const selected = games.find((game) => game.id === id) ?? games[0];
  const confirm = useConfirm(selected?.id);
  const labels = games.map((game) => datedSessionName(game, locale));
  const repeated = new Set(labels).size !== labels.length;
  useEffect(() => onTarget(selected?.id ?? ""), [selected?.id, onTarget]);
  return (
    <section className="accessCard uploadDesk">
      <h1>{t("Upload only")}</h1>
      {selected ? (
        <>
          <label>
            {t("Assigned sessions")}
            <select
              value={selected.id}
              disabled={busy}
              onChange={async (event) => {
                const next = event.target.value;
                if (
                  !pending ||
                  (await confirm(
                    "Switch session",
                    t("Files in this queue will need to be selected again. Continue?"),
                    false,
                  ))
                )
                  setId(next);
              }}
            >
              {games.map((game, index) => (
                <option key={game.id} value={game.id}>
                  {labels[index]}
                  {repeated && " · #" + game.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
          <p>{t("Choose one file per clip. Your coach will review the uploaded film.")}</p>
          <UploadPlays
            key={selected.id}
            api={api}
            gameId={selected.id}
            storageKey={uploadStorageKey(ownerKey, selected.id)}
            onBusyChange={onBusyChange}
            onPendingChange={onPendingChange}
            uploadOnly
          />
        </>
      ) : (
        <p>{t("No sessions assigned.")}</p>
      )}
    </section>
  );
}
