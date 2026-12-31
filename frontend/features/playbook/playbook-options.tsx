"use client";

import { useEffect, useState } from "react";
import { apiJson, ApiResponseFallbackError } from "../../lib/api-client";
import type { TranslationKey } from "../../lib/locale";

export const optionFields = [
  ["formation", "Formation"],
  ["motion", "Motion"],
  ["offense_call", "Play"],
  ["modifier", "Add"],
  ["result", "Result"],
  ["quarterback", "Quarterback"],
  ["receiver", "Receiver"],
  ["position", "Position"],
  ["alignment", "Alignment"],
  ["defense_call", "D# Call"],
  ["coverage", "Coverage"],
  ["blitz", "Blitz"],
  ["assignment", "Assignment"],
] as const;
export type OptionField = (typeof optionFields)[number][0];
export type PlaybookOption = { id: string; field: OptionField | "season"; value: string };
type ChoiceError =
  | { kind: "http"; error: ApiResponseFallbackError }
  | { kind: "detail"; message: string }
  | {
      kind: "local";
      key: "Could not load choices." | "Could not save choice." | "Could not remove choice.";
    };

function choiceError(
  error: unknown,
  key: Extract<ChoiceError, { kind: "local" }>["key"],
): ChoiceError {
  if (error instanceof ApiResponseFallbackError) return { kind: "http", error };
  if (error instanceof Error) return { kind: "detail", message: error.message };
  return { kind: "local", key };
}

export function formatChoiceError(
  error: ChoiceError,
  locale: "en" | "de",
  t: (key: TranslationKey) => string,
) {
  if (error.kind === "detail") return error.message;
  if (error.kind === "local") return t(error.key);
  return locale === "de"
    ? `Anfrage fehlgeschlagen (${error.error.status}). Bitte versuche es erneut.`
    : error.error.message;
}

export function usePlaybookOptions(api: string, scope?: "season") {
  const [options, setOptions] = useState<PlaybookOption[]>([]);
  const [error, setError] = useState<ChoiceError | null>(null);
  useEffect(() => {
    let active = true;
    setError(null);
    setOptions([]);
    apiJson<PlaybookOption[]>(`${api}/api/playbook-options${scope ? "?field=season" : ""}`)
      .then((items) => {
        if (active)
          setOptions((current) => [
            ...items,
            ...current.filter((added) => !items.some((item) => item.id === added.id)),
          ]);
      })
      .catch((e) => {
        if (active) setError(choiceError(e, "Could not load choices."));
      });
    return () => {
      active = false;
    };
  }, [api, scope]);
  async function add(field: PlaybookOption["field"], value: string) {
    const trimmed = value.trim();
    if (!trimmed) return false;
    setError(null);
    try {
      const item = await apiJson<PlaybookOption>(`${api}/api/playbook-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field, value: trimmed }),
      });
      setOptions((current) => [...current.filter((option) => option.id !== item.id), item]);
      setError(null);
      if (field === "offense_call" || field === "defense_call")
        window.dispatchEvent(new Event("filmhub-calls"));
      return item;
    } catch (e) {
      setError(choiceError(e, "Could not save choice."));
      return false;
    }
  }
  async function remove(id: string) {
    setError(null);
    try {
      await apiJson(`${api}/api/playbook-options/${id}`, { method: "DELETE" });
      setOptions((current) => current.filter((option) => option.id !== id));
      setError(null);
      if (
        options.some(
          (item) =>
            item.id === id && (item.field === "offense_call" || item.field === "defense_call"),
        )
      )
        window.dispatchEvent(new Event("filmhub-calls"));
      return true;
    } catch (e) {
      setError(choiceError(e, "Could not remove choice."));
      return false;
    }
  }
  return { options, add, remove, error };
}
