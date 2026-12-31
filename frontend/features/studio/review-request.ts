"use client";
import { useCallback } from "react";
import { apiJson, ApiResponseError } from "../../lib/api-client";
import { useRoster } from "./roster";

// Keep the identity that opened the room, even if a different tab logs in
// to another account on the same team. The API still authenticates the cookie.
export function useReviewRequest() {
  const { user, leaveRoom } = useRoster();
  return useCallback(
    async function request<T>(url: string, options: RequestInit = {}) {
      const headers = new Headers(options.headers);
      if (user) headers.set("X-Filmhub-Actor", user);
      try {
        return await apiJson<T>(url, { ...options, headers });
      } catch (error) {
        if (
          user &&
          error instanceof ApiResponseError &&
          (error.status === 401 ||
            (error.status === 409 &&
              (error.message === "Active account changed. Reload Film Hub." ||
                error.message === "Active team changed. Reload Film Hub.")))
        ) {
          leaveRoom();
        }
        throw error;
      }
    },
    [user, leaveRoom],
  );
}
