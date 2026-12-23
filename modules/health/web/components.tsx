import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dateLocale, Button, Icon, type IconName } from "@cortex/ui";
import { WEEKDAYS_LETTER, WEEKDAYS_SHORT, type Exercise } from "../shared/types";
import { exercisePhoto } from "./data";

/* Small building blocks shared by Health's pages. */

export function Modal({ title, onClose, children, actions, wide, className }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Portalled so a dialog opened from the topbar never inherits its compact styles.
  return createPortal(
    <div className="cx-dialog-scrim hl-scrim" onMouseDown={onClose}>
      <div className={`cx-dialog hl-modal${wide ? " hl-modal--wide" : ""}${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="hl-modal__head">
          <p className="cx-dialog__message">{title}</p>
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </div>
        <div className="hl-modal__body">{children}</div>
        {actions && <div className="cx-dialog__actions hl-modal__actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A labelled form row. */
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`hl-field${className ? ` ${className}` : ""}`}>
      <span className="cx-label">{label}</span>
      {children}
      {hint && <span className="hl-hint">{hint}</span>}
    </label>
  );
}

export function Select({ value, onChange, options, label, className, small }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string; className?: string; small?: boolean }) {
  return (
    <span className={`hl-select${small ? " hl-select--sm" : ""}${className ? ` ${className}` : ""}`}>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevron-down" size={12} />
    </span>
  );
}

/** A number box that accepts empty (null), with optional − / + buttons. */
export function NumberInput({
  value,
  onChange,
  step = 1,
  min = 0,
  max,
  placeholder,
  label,
  stepper,
  className,
  suffix,
  decimals,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  step?: number;
  min?: number;
  max?: number;
  placeholder?: string;
  label: string;
  stepper?: boolean;
  className?: string;
  suffix?: string;
  decimals?: boolean;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value === null ? "" : String(value));
    }
  }, [value]);
  const commit = (s: string) => {
    setText(s);
    const t = s.trim().replace(",", ".");
    if (!t) return (last.current = null), onChange(null);
    const n = Number(t);
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(min, max !== undefined ? Math.min(max, n) : n);
    const v = decimals ? Math.round(clamped * 100) / 100 : Math.round(clamped);
    last.current = v;
    onChange(v);
  };
  const bump = (d: number) => {
    const base = value ?? 0;
    const n = Math.round((base + d) * 100) / 100;
    commit(String(Math.max(min, max !== undefined ? Math.min(max, n) : n)));
  };
  return (
    <span className={`hl-num${stepper ? " hl-num--stepper" : ""}${className ? ` ${className}` : ""}`}>
      {stepper && (
        <button type="button" tabIndex={-1} aria-label={`Less ${label}`} onClick={() => bump(-step)}>
          <Icon name="minus" size={14} />
        </button>
      )}
      <input inputMode={decimals ? "decimal" : "numeric"} value={text} placeholder={placeholder} aria-label={label} onChange={(e) => commit(e.target.value)} onFocus={(e) => e.target.select()} />
      {suffix && <span className="hl-num__suffix">{suffix}</span>}
      {stepper && (
        <button type="button" tabIndex={-1} aria-label={`More ${label}`} onClick={() => bump(step)}>
          <Icon name="plus" size={14} />
        </button>
      )}
    </span>
  );
}

/** Seven toggles, Monday or Sunday first. */
export function WeekdayPicker({ value, onChange, weekStart, label }: { value: number[]; onChange: (v: number[]) => void; weekStart: number; label: string }) {
  const order = Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
  return (
    <div className="hl-weekdays" role="group" aria-label={label}>
      {order.map((d) => {
        const on = value.includes(d);
        return (
          <button key={d} type="button" aria-pressed={on} aria-label={WEEKDAYS_SHORT[d]} title={WEEKDAYS_SHORT[d]} onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d].sort())}>
            {WEEKDAYS_LETTER[d]}
          </button>
        );
      })}
    </div>
  );
}

export function Chip({ on, onClick, children, count }: { on?: boolean; onClick?: () => void; children: ReactNode; count?: number }) {
  return (
    <button type="button" className={`hl-chip${on ? " is-on" : ""}`} aria-pressed={on} onClick={onClick}>
      {children}
      {count !== undefined && <span className="hl-chip__n">{count}</span>}
    </button>
  );
}

export function Empty({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="hl-empty">
      <span className="hl-empty__icon" aria-hidden>
        <Icon name={icon} size={22} />
      </span>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** An exercise photo, or a quiet placeholder when there's none (or it fails). */
export function ExerciseThumb({ exercise, size = "md", className }: { exercise: Exercise | undefined; size?: "sm" | "md" | "lg" | "fill"; className?: string }) {
  const src = exercisePhoto(exercise, 0);
  const [failed, setFailed] = useState(false);
  return (
    <span className={`hl-thumb hl-thumb--${size}${className ? ` ${className}` : ""}`}>
      {src && !failed ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <Icon name="dumbbell" size={size === "sm" ? 14 : 22} />}
    </span>
  );
}

/**
 * Both photos of an exercise (start and end position), crossfading so the
 * movement reads at a glance. Stops under reduced motion.
 */
export function PhotoFade({ exercise, interval = 1400, className }: { exercise: Exercise | undefined; interval?: number; className?: string }) {
  const a = exercisePhoto(exercise, 0);
  const b = exercisePhoto(exercise, 1);
  const [second, setSecond] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSecond(false);
    setFailed(false);
    if (!b || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const h = window.setInterval(() => setSecond((v) => !v), interval);
    return () => window.clearInterval(h);
  }, [a, b, interval]);
  if (!a || failed)
    return (
      <div className={`hl-fade hl-fade--empty${className ? ` ${className}` : ""}`}>
        <Icon name="dumbbell" size={36} />
      </div>
    );
  return (
    <div className={`hl-fade${className ? ` ${className}` : ""}`}>
      <img src={a} alt={exercise ? `${exercise.name}: start position` : ""} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      {b && <img src={b} alt={exercise ? `${exercise.name}: end position` : ""} referrerPolicy="no-referrer" className={second ? "is-on" : ""} />}
    </div>
  );
}

/** A progress ring: `value` from 0 to 1. Children sit in the middle. */
export function Ring({ value, size = 220, stroke = 10, tone = "accent", children, className, label }: { value: number; size?: number; stroke?: number; tone?: "accent" | "ink" | "negative"; children?: ReactNode; className?: string; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={`hl-ring hl-ring--${tone}${className ? ` ${className}` : ""}`} style={{ width: size, height: size }} role={label ? "img" : undefined} aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle className="hl-ring__track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
        <circle className="hl-ring__bar" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" strokeDasharray={c} strokeDashoffset={c * (1 - v)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div className="hl-ring__inner">{children}</div>
    </div>
  );
}

/** Seconds as "1:30" text in a mono time box. */
export function Duration({ sec }: { sec: number }) {
  const s = Math.max(0, Math.round(sec));
  return <>{s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s} s`}</>;
}

/** A row of small stat figures ("38 min · 14 sets · 4,200 kg"). */
export function Figures({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="hl-figures">
      {items.map((i) => (
        <div key={i.label}>
          <dt className="cx-label">{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SectionHead({ title, meta, action }: { title: string; meta?: ReactNode; action?: ReactNode }) {
  return (
    <div className="hl-section-head">
      <h2>{title}</h2>
      {meta && <span className="hl-section-head__meta">{meta}</span>}
      {action && <span className="hl-section-head__action">{action}</span>}
    </div>
  );
}

/** "Today", "Yesterday", "Mon 14 Dec", or with the year when it isn't this year. */
export function dayLabel(d: string, today: string, opts: { weekday?: boolean } = {}): string {
  if (d === today) return "Today";
  const t = new Date(`${today}T12:00:00`);
  const x = new Date(`${d}T12:00:00`);
  const diff = Math.round((x.getTime() - t.getTime()) / 86_400_000);
  if (diff === -1) return "Yesterday";
  if (diff === 1) return "Tomorrow";
  return x.toLocaleDateString(dateLocale(), { weekday: opts.weekday === false ? undefined : "short", day: "numeric", month: "short", year: x.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}

export const formatKcal = (n: number) => Math.round(n).toLocaleString();
