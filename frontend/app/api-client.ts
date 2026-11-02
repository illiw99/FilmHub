export async function apiFetch(input: RequestInfo | URL, init?: RequestInit) {
  const controller = new AbortController();
  const originalSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const cancel = () => controller.abort(originalSignal?.reason);
  if (originalSignal?.aborted) cancel();
  else originalSignal?.addEventListener("abort", cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15000);
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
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
  if (response.status === 401 && typeof window !== "undefined") {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      window.location.href,
    );
    if (/\/(api|admin)\//.test(url.pathname))
      window.dispatchEvent(new Event("filmhub-session-expired"));
  }
  return response;
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof payload.detail === "string"
        ? payload.detail
        : `Request failed (${response.status}). Please try again.`,
    );
  return payload as T;
}
