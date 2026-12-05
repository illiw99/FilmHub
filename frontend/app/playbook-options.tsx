"use client";

import { useEffect, useState } from "react";
import { apiJson } from "./api-client";

export const optionFields = [
  ["formation", "Formation"],
  ["motion", "Motion"],
  ["offense_call", "Play"],
  ["modifier", "Add"],
  ["result", "Result"],
  ["receiver", "Receiver"],
  ["position", "Position"],
  ["alignment", "Alignment"],
  ["blitz", "Blitz"],
  ["assignment", "Assignment"],
] as const;
export type OptionField = (typeof optionFields)[number][0];
export type PlaybookOption = { id: string; field: OptionField; value: string };

export function usePlaybookOptions(api: string) {
  const [options, setOptions] = useState<PlaybookOption[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    apiJson<PlaybookOption[]>(`${api}/api/playbook-options`)
      .then((items) => {
        if (active) setOptions(items);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Could not load choices.");
      });
    return () => {
      active = false;
    };
  }, [api]);
  async function add(field: OptionField, value: string) {
    const trimmed = value.trim();
    if (!trimmed) return false;
    try {
      const item = await apiJson<PlaybookOption>(`${api}/api/playbook-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field, value: trimmed }),
      });
      setOptions((current) => [...current.filter((option) => option.id !== item.id), item]);
      setError("");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save choice.");
      return false;
    }
  }
  async function remove(id: string) {
    try {
      await apiJson(`${api}/api/playbook-options/${id}`, { method: "DELETE" });
      setOptions((current) => current.filter((option) => option.id !== id));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove choice.");
    }
  }
  return { options, add, remove, error };
}
