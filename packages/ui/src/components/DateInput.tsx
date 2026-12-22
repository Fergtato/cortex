import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "../cx";
import { dateLocale, datePlaceholder, formatNumericDate, isoDate, parseTypedDate, weekStartDay } from "../dates";
import { Icon } from "./Icon";
import { Popover } from "./overlay";

/*
 * A date field that follows Cortex's date order instead of the browser's
 * language (a native <input type="date"> shows mm/dd/yyyy on an en-US
 * system). Type the date ("22/12", "22.12.26", "2026-12-22") or pick it
 * from the calendar. Values are local YYYY-MM-DD strings; "" is empty.
 * `className` styles the box (cx-input, or a module's own input class).
 */

export interface DateInputProps {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  /** Can't be emptied: clearing the text puts the old date back, and the calendar has no Clear. */
  required?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  placeholder?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const parts = (iso: string) => iso.split("-").map(Number) as [number, number, number];
/** Adds days to a YYYY-MM-DD in UTC (no DST surprises). */
const addDays = (iso: string, n: number) => {
  const [y, m, d] = parts(iso);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};
const addMonths = (iso: string, n: number) => {
  const [y, m, d] = parts(iso);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const ny = first.getUTCFullYear();
  const nm = first.getUTCMonth() + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return isoDate(ny, nm, Math.min(d, last))!;
};
const inRange = (iso: string, min?: string, max?: string) => (!min || iso >= min) && (!max || iso <= max);
const clamp = (iso: string, min?: string, max?: string) => (min && iso < min ? min : max && iso > max ? max : iso);

export function DateInput({ value, onChange, min, max, disabled, required, className, id, placeholder, ...aria }: DateInputProps) {
  const box = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => (value ? formatNumericDate(value) : ""));
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [bad, setBad] = useState(false);

  // Follow outside changes while the person isn't typing.
  useEffect(() => {
    if (!editing) setText(value ? formatNumericDate(value) : "");
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const t = text.trim();
    if (!t) {
      setBad(false);
      if (required) setText(value ? formatNumericDate(value) : "");
      else if (value) onChange("");
      return;
    }
    const iso = parseTypedDate(t);
    if (!iso || !inRange(iso, min, max)) {
      setBad(true);
      setText(value ? formatNumericDate(value) : "");
      window.setTimeout(() => setBad(false), 1600);
      return;
    }
    setBad(false);
    setText(formatNumericDate(iso));
    if (iso !== value) onChange(iso);
  };

  const pick = (iso: string) => {
    setOpen(false);
    setEditing(false);
    setText(formatNumericDate(iso));
    if (iso !== value) onChange(iso);
  };

  return (
    <span ref={box} className={cx("cx-date", className, bad && "is-invalid", disabled && "is-disabled")}>
      <input
        ref={field}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={placeholder ?? datePlaceholder()}
        aria-invalid={bad || undefined}
        title={bad ? "Not a date in range" : undefined}
        {...aria}
        value={text}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          setEditing(true);
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "ArrowDown" && e.altKey) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      />
      <button type="button" className="cx-date__btn" tabIndex={-1} disabled={disabled} aria-label="Choose a date" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="calendar" size={14} />
      </button>
      {open && <DateCalendar anchor={box} input={field} value={value} min={min} max={max} clearable={!required} onPick={pick} onClear={() => pick("")} onClose={() => setOpen(false)} />}
    </span>
  );
}

function DateCalendar({ anchor, input, value, min, max, clearable, onPick, onClear, onClose }: { anchor: React.RefObject<HTMLElement>; input: React.RefObject<HTMLInputElement>; value: string; min?: string; max?: string; clearable: boolean; onPick: (iso: string) => void; onClear: () => void; onClose: () => void }) {
  const today = todayIso();
  const [focus, setFocus] = useState(() => clamp(value || today, min, max));
  const grid = useRef<HTMLDivElement>(null);
  const [y, m] = parts(focus);
  const start = weekStartDay();
  const first = `${y}-${pad(m)}-01`;
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() - start + 7) % 7;
  const gridStart = addDays(first, -lead);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const weeks = days.slice(35).every((d) => parts(d)[1] !== m) ? days.slice(0, 35) : days;
  const locale = dateLocale();
  const monthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 7 + start + i)).toLocaleDateString(locale, { weekday: "narrow", timeZone: "UTC" }));

  // Keep keyboard focus on the focused day (after the popover has measured itself).
  useEffect(() => {
    const id = requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [focus]);

  const dow = (iso: string) => (new Date(Date.UTC(...ymd(iso))).getUTCDay() - start + 7) % 7;
  const key = (e: KeyboardEvent) => {
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focus, e.shiftKey ? 12 : 1),
      Home: () => addDays(focus, -dow(focus)),
      End: () => addDays(focus, 6 - dow(focus)),
    };
    const f = step[e.key];
    if (!f) return;
    e.preventDefault();
    setFocus(clamp(f(), min, max));
  };

  return (
    <Popover open anchor={anchor} onClose={onClose} placement="bottom-start" autoFocus={false} className="cx-cal" aria-label="Choose a date">
      <div
        data-own-escape
        onKeyDown={(e) => {
          // Close just the calendar: module dialogs that listen on window would close too.
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
          input.current?.focus({ preventScroll: true });
        }}
      >
        <div className="cx-cal__head">
          <button type="button" className="cx-cal__nav" aria-label="Previous month" onClick={() => setFocus(clamp(addMonths(focus, -1), min, max))}>
            <Icon name="chevron-left" size={14} />
          </button>
          <span className="cx-cal__month" aria-live="polite">
            {monthLabel}
          </span>
          <button type="button" className="cx-cal__nav" aria-label="Next month" onClick={() => setFocus(clamp(addMonths(focus, 1), min, max))}>
            <Icon name="chevron-right" size={14} />
          </button>
        </div>
        <div className="cx-cal__grid" role="grid" ref={grid} onKeyDown={key}>
          {weekdays.map((w, i) => (
            <span key={i} className="cx-cal__wd" aria-hidden>
              {w}
            </span>
          ))}
          {weeks.map((d) => {
            const [, dm, dd] = parts(d);
            const ok = inRange(d, min, max);
            return (
              <button
                key={d}
                type="button"
                role="gridcell"
                data-day={d}
                tabIndex={d === focus ? 0 : -1}
                disabled={!ok}
                aria-selected={d === value}
                aria-label={new Date(Date.UTC(...ymd(d))).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
                className={cx("cx-cal__day", dm !== m && "is-out", d === today && "is-today", d === value && "is-on")}
                onClick={() => onPick(d)}
              >
                {dd}
              </button>
            );
          })}
        </div>
        <div className="cx-cal__foot">
          <button type="button" className="cx-cal__link" disabled={!inRange(today, min, max)} onClick={() => onPick(today)}>
            Today
          </button>
          {clearable && value && (
            <button type="button" className="cx-cal__link" onClick={onClear}>
              Clear
            </button>
          )}
        </div>
      </div>
    </Popover>
  );
}

const ymd = (iso: string): [number, number, number] => {
  const [y, m, d] = parts(iso);
  return [y, m - 1, d];
};

/** A labelled date field, laid out like `Input`. */
export function DateField({ label, hint, invalid, className, ...rest }: DateInputProps & { label?: string; hint?: string; invalid?: boolean }) {
  return (
    <label className={cx("cx-field", invalid && "cx-field--invalid", className)}>
      {label && <span className="cx-label cx-field__label">{label}</span>}
      <DateInput {...rest} className="cx-input" />
      {hint && <span className="cx-field__hint">{hint}</span>}
    </label>
  );
}
