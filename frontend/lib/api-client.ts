export class ApiResponseError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiResponseError";
  }
}

export class ApiResponseFallbackError extends ApiResponseError {
  constructor(status: number) {
    super(status, `Request failed (${status}). Please try again.`);
    this.name = "ApiResponseFallbackError";
  }
}

// A tab keeps its original team until it leaves the room. The server independently
// resolves the cookie and membership; this header can only reject stale requests.
let expectedTeam: string | undefined;
export function bindTeam(teamId?: string) {
  expectedTeam = teamId;
}
export function teamHeaders(): Record<string, string> {
  return expectedTeam === undefined ? {} : { "X-Filmhub-Team": expectedTeam };
}
export function checkTeamConflict(status: number, detail?: string) {
  if (status === 409 && detail === "Active team changed. Reload Film Hub.")
    window.dispatchEvent(new Event("filmhub-team-changed"));
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit, timeoutMs = 15000) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const scoped = /\/(api|admin)\//.test(url);
  if (scoped && expectedTeam !== undefined) headers.set("X-Filmhub-Team", expectedTeam);
  const controller = new AbortController();
  const originalSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const cancel = () => controller.abort(originalSignal?.reason);
  if (originalSignal?.aborted) cancel();
  else originalSignal?.addEventListener("abort", cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      headers,
      signal: controller.signal,
      credentials: "include",
      cache: "no-store",
    });
  } catch (error) {
    if (timedOut)
      throw new Error(
        "The server took too long to respond. Check that the API is running, then try again.",
      );
    throw error;
  } finally {
    clearTimeout(timer);
    originalSignal?.removeEventListener("abort", cancel);
  }
  if (response.status === 409 && expectedTeam !== undefined) {
    const payload = await response
      .clone()
      .json()
      .catch(() => null);
    checkTeamConflict(response.status, payload?.detail);
  }
  if (response.status === 401 && scoped && typeof window !== "undefined")
    window.dispatchEvent(new Event("filmhub-session-expired"));
  return response;
}

export async function apiJson<T>(url: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const response = await apiFetch(url, init, timeoutMs);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (typeof payload?.detail === "string")
      throw new ApiResponseError(response.status, payload.detail);
    throw new ApiResponseFallbackError(response.status);
  }
  return payload as T;
}
