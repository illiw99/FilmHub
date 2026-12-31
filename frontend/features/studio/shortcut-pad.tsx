"use client";
import { useContext, useEffect, useRef, useState } from "react";
import type { Film } from "../../lib/types";
import { useLocale } from "../../lib/locale";
import { dataFields, displayValue, parseCell, type Target } from "./breakdown-fields";
import { TeamFieldControl, useFields } from "./fields";
import { useRoster } from "./roster";

import { DeskContext, type Shortcut as Action } from "./private-desk";
import { DeskStatus } from "./private-controls";
const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
function read(key: string): Action[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (
      Array.isArray(saved) &&
      saved.length <= digits.length &&
      saved.every(
        (a) =>
          typeof a?.field === "string" && typeof a.value === "string" && digits.includes(a.key),
      ) &&
      new Set(saved.map((a) => a.key)).size === saved.length
    )
      return saved;
  } catch {}
  return [];
}
export default function ShortcutPad({
  film,
  disabled,
  apply,
}: {
  film: Film;
  disabled: boolean;
  apply: (key: Target["id"], value: string) => void;
}) {
  const { t, locale } = useLocale();
  const { profileFor } = useFields();
  const fields = dataFields(profileFor(film.game_id), t);
  const { owner } = useRoster();
  const storage = "filmhub.pad." + owner;
  const desk = useContext(DeskContext);
  const [fallback, set] = useState<{ storage: string; actions: Action[] }>();
  const actions = desk
    ? (desk.row?.shortcuts ?? [])
    : fallback?.storage === storage
      ? fallback.actions
      : [];
  const locked = desk && (!desk.row || desk.busy || !!desk.problem);
  const [failed, fail] = useState(false);
  const [open, configure] = useState(false);
  const [selected, select] = useState("");
  const [raw, change] = useState("");
  const [key, assign] = useState("");
  const [feedback, report] = useState("");
  const controls = useRef<HTMLDivElement>(null);
  const field = fields.find((item) => item.id === selected);
  const parsed = field && parseCell(field, raw);
  const invalid =
    parsed == null || String(parsed).length > 120 || !key || actions.some((a) => a.key === key);
  const local = !desk;
  useEffect(() => {
    if (local) set({ storage, actions: read(storage) });
  }, [storage, local]);
  function save(next: Action[]) {
    if (locked) return;
    if (desk) {
      desk.save({ shortcuts: next });
      return;
    }
    set({ storage, actions: next });
    fail(false);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      fail(true);
    }
  }
  function resolve(action: Action) {
    const target = fields.find((item) => item.id === action.field);
    if (!target) return;
    const value = parseCell(target, action.value);
    if (value == null || String(value) !== action.value) return;
    return { target, label: target.label + " · " + displayValue(target, value, locale) };
  }
  function run(action: Action) {
    const result = resolve(action);
    if (!result || disabled || !owner) return;
    apply(result.target.id, action.value);
    report(result.label);
  }
  useEffect(() => {
    if (disabled || !owner) return;
    function keyboard(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        !event.key
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input,textarea,select,button,summary,a,dialog,video,audio,[contenteditable],[role=textbox],[role=combobox],[role=slider]",
        )
      )
        return;
      if (
        !controls.current?.getClientRects().length ||
        document.querySelector("dialog[open],[aria-modal=true]") ||
        document.fullscreenElement
      )
        return;
      const action = actions.find((a) => a.key === event.key);
      if (!action || !resolve(action)) return;
      event.preventDefault();
      run(action);
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  });
  if (!owner) return null;
  return (
    <div ref={controls} className="shortcutPad">
      <div className="padChips">
        <button
          type="button"
          className="secondary"
          aria-expanded={open}
          onClick={() => configure(!open)}
        >
          {t("Shortcut pad")}
        </button>
        {actions.map((action) => {
          const result = resolve(action);
          return (
            <button
              type="button"
              key={action.key}
              aria-keyshortcuts={action.key}
              disabled={!result || disabled}
              onClick={() => run(action)}
            >
              <kbd>{action.key}</kbd> {result?.label ?? t("Unavailable")}
            </button>
          );
        })}
      </div>
      {feedback && (
        <span className="srOnly" role="status">
          {feedback}
        </span>
      )}
      {failed && <p role="alert">{t("Shortcuts could not be saved in this browser.")}</p>}
      {open && (
        <div className="padForm">
          {desk && <DeskStatus desk={desk} />}
          <small>
            {t(
              desk
                ? "Use number keys outside form controls or tap a shortcut. Saved for this account and team."
                : "Use number keys outside form controls or tap a shortcut. Saved for this account and team in this browser.",
            )}
          </small>
          <label>
            {t("Key")}
            <select value={key} onChange={(event) => assign(event.target.value)}>
              <option value="">—</option>
              {digits.map((d) => (
                <option key={d} value={d} disabled={actions.some((item) => item.key === d)}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Field")}
            <select
              value={selected}
              onChange={(event) => {
                select(event.target.value);
                change("");
              }}
            >
              <option value="">—</option>
              {fields.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {field?.field ? (
            <TeamFieldControl
              field={field.field}
              label={t("Shortcut value")}
              value={raw}
              onChange={change}
            />
          ) : (
            <label>
              {t("Shortcut value")}
              <input
                type="text"
                maxLength={120}
                value={raw}
                onChange={(event) => change(event.target.value)}
              />
            </label>
          )}
          <button
            type="button"
            disabled={invalid || locked}
            onClick={() => {
              save([...actions, { key, field: selected, value: String(parsed) }]);
              assign("");
              change("");
            }}
          >
            {t("Add shortcut")}
          </button>
          {actions.map((item) => (
            <button
              type="button"
              className="secondary"
              key={item.key}
              disabled={locked}
              onClick={() => save(actions.filter((a) => a !== item))}
            >
              {t("Remove")} · {item.key}
            </button>
          ))}
          <button
            type="button"
            className="secondary"
            disabled={!actions.length || locked}
            onClick={() => save([])}
          >
            {t("Reset shortcuts")}
          </button>
        </div>
      )}
    </div>
  );
}
