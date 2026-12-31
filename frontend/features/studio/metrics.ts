import { apiJson } from "../../lib/api-client";
import type { Film } from "../../lib/types";
import { teachingId } from "./teaching-api";
import { type Target, type Scalar, missing, parseCell, rawValue } from "./breakdown-fields";

export const operators = {
  eq: "Equals",
  ne: "Does not equal",
  gt: "Greater than",
  lt: "Less than",
  set: "Is logged",
  unset: "Is missing",
} as const;
export type Operator = keyof typeof operators;
export type Rule = { field: string; op: Operator; value: Scalar };
export type Metric = { id: string; name: string; revision: number; qualify: Rule[]; count: Rule[] };
export type Result = { numerator: string[]; denominator: string[]; missing: string[] };
export type RuleDraft = { key: string; field: string; op: Operator; raw: string };
export type Draft = Omit<Metric, "qualify" | "count"> & {
  qualify: RuleDraft[];
  count: RuleDraft[];
};
export const numeric = (field?: Target) =>
  field?.field?.kind === "number" || field?.id === "down" || field?.id === "distance";
export const needsValue = (op: Operator) => op !== "set" && op !== "unset";
export const toDraft = (item?: Metric): Draft => ({
  id: item?.id ?? teachingId(),
  name: item?.name ?? "",
  revision: item?.revision ?? 0,
  qualify: item?.qualify.map(draftRule) ?? [],
  count: item?.count.map(draftRule) ?? [draftRule()],
});
export function draftRule(rule?: Rule): RuleDraft {
  return {
    key: teachingId(),
    field: rule?.field ?? "",
    op: rule?.op ?? "eq",
    raw: rule?.value == null ? "" : String(rule.value),
  };
}
export function compiled(rows: RuleDraft[], fields: Target[]): Rule[] | undefined {
  const rules: Rule[] = [];
  for (const item of rows) {
    const target = fields.find((field) => field.id === item.field);
    if (!target || !(item.op in operators) || (["gt", "lt"].includes(item.op) && !numeric(target)))
      return;
    let value: Scalar | undefined = null;
    if (needsValue(item.op)) {
      value =
        target.field?.kind === "choice" && target.field.options.some((o) => o.id === item.raw)
          ? item.raw
          : parseCell(target, item.raw);
      if (value == null) return;
    }
    rules.push({ field: item.field, op: item.op, value });
  }
  return rules;
}
export async function saveMetric(api: string, item: Metric, signal: AbortSignal) {
  return apiJson<Metric>(api + "/api/metrics/" + encodeURIComponent(item.id), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
    signal,
  });
}
export async function removeMetric(api: string, item: Draft, signal: AbortSignal) {
  await apiJson(
    api + "/api/metrics/" + encodeURIComponent(item.id) + "?revision=" + item.revision,
    { method: "DELETE", signal },
  );
}
type Sample = { ids: string[]; body: string };
const maxBytes = 4 * 1024 * 1024;
// This exact request also identifies the displayed calculation. Compare only
// the observations the report uses, in qualifying then counting rule order.
export function prepareSample(films: Film[], metric: Metric, fields: Target[]): Sample | null {
  if (films.length > 5000) return null;
  const sources = [...metric.qualify, ...metric.count].map(
    (rule) => fields.find((field) => field.id === rule.field)!,
  );
  const ids = films.map((film) => film.id);
  const expected: Scalar[][] = [];
  let characters = 0;
  for (const film of films) {
    const observations = sources.map((source) => {
      const value = rawValue(film, source);
      if (typeof value === "string") characters += value.length;
      return missing(value) ? null : value;
    });
    // Avoid constructing an oversized string for sessions with long notes.
    if (characters > maxBytes) return null;
    expected.push(observations);
  }
  const body = JSON.stringify({
    qualify: metric.qualify,
    count: metric.count,
    film_ids: ids,
    expected,
  });
  return new Blob([body]).size <= maxBytes ? { ids, body } : null;
}

export async function evaluate(
  api: string,
  game: string,
  { ids, body }: Sample,
  signal: AbortSignal,
) {
  const result = await apiJson<Result>(
    api + "/api/games/" + encodeURIComponent(game) + "/metrics/evaluate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body,
    },
  );
  const allowed = new Set(ids);
  for (const key of ["denominator", "numerator", "missing"] as const) {
    const rows = result[key];
    if (
      !Array.isArray(rows) ||
      new Set(rows).size !== rows.length ||
      rows.some((id) => !allowed.has(id))
    )
      throw new Error();
  }
  const sample = new Set(result.denominator);
  if (result.numerator.some((id) => !sample.has(id)) || result.missing.some((id) => sample.has(id)))
    throw new Error();
  return result;
}
