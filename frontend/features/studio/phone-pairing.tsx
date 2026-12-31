"use client";
import { useEffect, useMemo, useState } from "react";
import { apiJson, apiFetch } from "../../lib/api-client";
import { useLocale } from "../../lib/locale";
import { renderSVG } from "../../lib/uqr/svg";

type Challenge = { team_id: string; seconds: number; challenge: string };
type Token = { href: string; expires: number };

export default function PhonePairing({
  path,
  id,
  controller,
}: {
  path: string;
  id: string;
  controller: boolean;
}) {
  const { t } = useLocale();
  const [token, show] = useState<Token>();
  const [remaining, tick] = useState(0);
  const [busy, mark] = useState(false);
  const [failed, fail] = useState(false);
  const qr = useMemo(
    () =>
      token
        ? "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(renderSVG(token.href, { ecc: "M", border: 4 }))
        : "",
    [token],
  );
  useEffect(() => {
    if (!token) return;
    if (controller) {
      show(undefined);
      return;
    }
    const timer = setInterval(() => {
      const seconds = Math.ceil((token.expires - Date.now()) / 1000);
      if (seconds <= 0) {
        show(undefined);
        clearInterval(timer);
      }
      tick(seconds);
    }, 500);
    return () => clearInterval(timer);
  }, [token, controller]);
  async function pair() {
    if (busy) return;
    fail(false);
    mark(true);
    try {
      const start = Date.now();
      const { team_id, seconds, challenge } = await apiJson<Challenge>(path + "/challenge", {
        method: "POST",
      });
      if (
        !team_id ||
        !Number.isInteger(seconds) ||
        seconds <= 0 ||
        !/^[a-zA-Z0-9_-]{32,128}$/.test(challenge)
      )
        throw new Error();
      const url = new URL("/remote", location.origin);
      url.hash = new URLSearchParams({ id, team: team_id, challenge }).toString();
      tick(seconds);
      show({ href: url.href, expires: start + seconds * 1000 });
    } catch {
      fail(true);
    } finally {
      mark(false);
    }
  }
  async function revoke() {
    if (busy) return;
    fail(false);
    mark(true);
    try {
      const result = await apiFetch(path + "/control", { method: "DELETE" });
      if (!result.ok) throw new Error();
      show(undefined);
    } catch {
      fail(true);
    } finally {
      mark(false);
    }
  }
  return (
    <div className="phonePairing">
      <h3>{t("Phone remote")}</h3>
      {failed && (
        <p role="alert">
          {t("Could not confirm phone access. Check the connection and try again.")}
        </p>
      )}
      {controller ? (
        <p role="status">{t("Your phone and this screen can control playback.")}</p>
      ) : token ? (
        <>
          <p>{t("Scan in a browser signed in to your account on this team.")}</p>
          {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && (
            <p>
              {t(
                "This address works on this computer only. For a separate phone, open Film Hub at your team's HTTPS address.",
              )}
            </p>
          )}
          <img src={qr} alt={t("Scan to pair this presentation")} width={234} height={234} />
          <p>
            {t("Expires in")} {remaining} s
          </p>
        </>
      ) : null}
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void (controller || token ? revoke() : pair())}
      >
        {t(controller ? "Revoke phone" : token ? "Cancel pairing" : "Pair phone")}
      </button>
    </div>
  );
}
