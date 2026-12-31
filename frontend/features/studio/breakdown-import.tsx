"use client";
import { useState } from "react";
import { useLocale } from "../../lib/locale";
import type { Film } from "../../lib/types";
import { readTable } from "./breakdown-table";
import { useRoster } from "./roster";
import {
  breakdownProblem,
  createChange,
  displayValue,
  missing,
  parseCell,
  rawValue,
  submitBatch,
  type Batch,
  type Change,
  type Scalar,
  type Target,
} from "./breakdown-fields";

type Props = {
  api: string;
  game: string;
  films: Film[];
  fields: Target[];
  update: (films: Film[]) => void;
  busy: boolean;
  mark: (value: boolean) => void;
};
type Row = { id: string; line: number; details: string[]; errors: string[]; existing: boolean };
type Review = { batch: Batch; rows: Row[] };
export default function BreakdownImport({ api, game, films, fields, update, busy, mark }: Props) {
  const { t, locale } = useLocale();
  const { reload } = useRoster();
  const [text, change] = useState("");
  const [separator, split] = useState(",");
  const [table, show] = useState<ReturnType<typeof readTable>>();
  const [mapping, map] = useState<string[]>([]);
  const [review, check] = useState<Review>();
  const [overwrite, allow] = useState(false);
  const [failed, fail] = useState(false);
  const [invalid, warn] = useState(false);
  const [unreadable, fileError] = useState(false);
  const [count, report] = useState(0);
  function reset() {
    check(undefined);
    allow(false);
    fail(false);
    warn(false);
    fileError(false);
    report(0);
  }
  function unmap() {
    reset();
    show(undefined);
    map([]);
  }
  async function refresh() {
    mark(true);
    try {
      await reload();
      reset();
    } catch {
      fail(true);
    } finally {
      mark(false);
    }
  }
  async function readFile(file: File) {
    if (busy) return;
    unmap();
    change("");
    mark(true);
    try {
      if (file.size > 1000000 || !file.size) throw new Error();
      const contents = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (contents.includes("\0")) throw new Error();
      change(contents);
      split(file.name.toLowerCase().endsWith(".tsv") ? "\t" : ",");
    } catch {
      fileError(true);
    } finally {
      mark(false);
    }
  }
  function parse() {
    unmap();
    try {
      const next = readTable(text, separator);
      show(next);
      map(next.headers.map((header) => (/^\d+ · (id|film_id)$/i.test(header) ? "id" : "")));
    } catch {
      warn(true);
    }
  }
  const unique = mapping.filter(Boolean);
  const valid =
    !!table && unique.length > 1 && unique.includes("id") && new Set(unique).size === unique.length;
  async function preview() {
    if (!table || !valid || busy) return;
    reset();
    const idIndex = mapping.indexOf("id");
    const ids = table.rows.map((cells) => cells[idIndex].trim());
    const byId = new Map(films.map((f) => [f.id, f]));
    const changes: Change[] = [];
    const rows = table.rows.map((cells, index) => {
      const id = ids[index],
        film = byId.get(id);
      const row: Row = { id, line: index + 2, existing: false, errors: [], details: [] };
      if (!film) row.errors.push(t("No matching clip ID"));
      if (ids.indexOf(id) !== ids.lastIndexOf(id)) row.errors.push(t("Duplicate clip ID"));
      const edits: [Target, Scalar][] = [];
      for (const [column, key] of mapping.entries()) {
        if (!key || key === "id" || !cells[column].trim()) continue;
        const target = fields.find((field) => field.id === key);
        if (!target) {
          row.errors.push(t("Field unavailable"));
          continue;
        }
        const value = parseCell(target, cells[column]);
        if (value === undefined || value === null) {
          row.errors.push(t("Invalid value") + " · " + target.label);
          continue;
        }
        if (!film) continue;
        const old = rawValue(film, target);
        if (value === old) continue;
        if (film.player_links?.[target.id]) {
          row.errors.push(t("Resolve the player link in the logger first.") + " · " + target.label);
          continue;
        }
        row.existing ||= !missing(old);
        row.details.push(
          target.label +
            " · " +
            displayValue(target, old, locale) +
            " → " +
            displayValue(target, value, locale),
        );
        edits.push([target, value]);
      }
      if (film && edits.length && !row.errors.length) changes.push(createChange(film, edits));
      return row;
    });
    const batch = { rows: changes };
    if (changes.length) {
      mark(true);
      try {
        const result = await submitBatch(api, game, batch, false);
        for (const error of result.errors) {
          const row = rows.find((item) => item.id === error.film_id);
          if (!row) throw new Error();
          row.errors.push(t(breakdownProblem(error.detail)));
        }
      } catch {
        fail(true);
        return;
      } finally {
        mark(false);
      }
    }
    check({ rows, batch });
  }
  async function commit() {
    if (!review || busy || blocked) return;
    fail(false);
    mark(true);
    try {
      const result = await submitBatch(api, game, review.batch, true);
      if (result.errors.length) {
        check({
          ...review,
          rows: review.rows.map((row) => ({
            ...row,
            errors: result.errors
              .filter((issue) => issue.film_id === row.id)
              .map((issue) => t(breakdownProblem(issue.detail))),
          })),
        });
        allow(false);
        fail(true);
        return;
      }
      if (
        result.films.length !== review.batch.rows.length ||
        result.films.some((film, i) => film.id !== review.batch.rows[i].film_id)
      )
        throw new Error();
      update(result.films);
      report(result.films.length);
      check(undefined);
    } catch {
      fail(true);
    } finally {
      mark(false);
    }
  }
  const guarded = review?.rows.some((row) => row.existing);
  const blocked =
    !review?.batch.rows.length ||
    review.rows.some((row) => row.errors.length > 0) ||
    (!!guarded && !overwrite);
  return (
    <fieldset disabled={busy}>
      <p>
        {t(
          "Paste up to 250 rows with headers. Match by exported clip ID. Blank cells leave values unchanged.",
        )}
      </p>
      <label>
        {t("Open a CSV or TSV file")}
        <input
          type="file"
          accept=".csv,.tsv,text/csv,text/tab-separated-values"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void readFile(file);
          }}
        />
      </label>
      {unreadable && <p role="alert">{t("Choose a UTF-8 table up to 1 MB.")}</p>}
      <label>
        {t("Table data")}
        <textarea
          rows={5}
          value={text}
          onChange={(event) => {
            unmap();
            change(event.target.value);
          }}
        />
      </label>
      <div className="logToolsRow">
        <label>
          {t("Separator")}
          <select
            value={separator}
            onChange={(event) => {
              unmap();
              split(event.target.value);
            }}
          >
            <option value=",">{t("Comma")}</option>
            <option value=";">{t("Semicolon")}</option>
            <option value={"\t"}>{t("Tab")}</option>
          </select>
        </label>
        <button type="button" className="secondary" disabled={!text.trim()} onClick={parse}>
          {t("Map columns")}
        </button>
      </div>
      {invalid && <p role="alert">{t("Check the separator, quoted cells and row lengths.")}</p>}
      {table && (
        <>
          <div className="logFieldGrid">
            {table.headers.map((header, i) => (
              <label key={i}>
                {header}
                <select
                  value={mapping[i]}
                  onChange={(event) => {
                    reset();
                    map(mapping.map((key, index) => (index === i ? event.target.value : key)));
                  }}
                >
                  <option value="">{t("Skip")}</option>
                  <option value="id">{t("Clip ID")}</option>
                  {fields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {!valid && <p>{t("Choose one ID column and map each field at most once.")}</p>}
          <button
            type="button"
            className="secondary"
            disabled={!valid}
            onClick={() => void preview()}
          >
            {t("Preview changes")}
          </button>
        </>
      )}
      {failed && (
        <p role="alert">{t("Could not confirm changes. Check for updated rows or retry.")}</p>
      )}
      {(failed || review?.rows.some((row) => row.errors.length)) && (
        <button type="button" className="secondary" onClick={() => void refresh()}>
          {t("Refresh")}
        </button>
      )}
      {count > 0 && (
        <p role="status">
          {t("Updated clips")} · {count}
        </p>
      )}
      {review && (
        <>
          <p role="status">
            {t("Rows with errors")} · {review.rows.filter((row) => row.errors.length).length} /{" "}
            {review.rows.length}
          </p>
          <ol className="importReview">
            {review.rows.map((row) => (
              <li key={row.line}>
                <strong>
                  {row.line} · {films.find((f) => f.id === row.id)?.title} · {row.id || "—"}
                </strong>
                {row.details.map((detail) => (
                  <p key={detail}>{detail}</p>
                ))}
                {row.errors.map((error, index) => (
                  <p role="alert" key={index}>
                    {error}
                  </p>
                ))}
                {!row.errors.length && !row.details.length && <p>{t("No changes")}</p>}
              </li>
            ))}
          </ol>
          {guarded && (
            <label className="logToolsRow">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => allow(e.target.checked)}
              />
              {t("Replace existing values shown above")}
            </label>
          )}
          <button
            type="button"
            className="primary"
            disabled={blocked}
            onClick={() => void commit()}
          >
            {t("Confirm import")} · {review.batch.rows.length}
          </button>
          <button type="button" className="secondary" onClick={reset}>
            {t("Cancel")}
          </button>
        </>
      )}
    </fieldset>
  );
}
