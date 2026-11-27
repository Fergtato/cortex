/*
 * Simple lists: the shapes the server stores as rows and sends to the web
 * app. A future REST API exposes exactly these, so keep them flat, stable and
 * free of UI state. Dates are floating local dates ("YYYY-MM-DD") and times
 * ("HH:MM"): a to-do "due Friday" means Friday wherever you are.
 */

export type SimpleLayout = "checklist" | "plain";

export type RepeatUnit = "day" | "week" | "month" | "year";

/** "Every `every` `unit`s"; weekly repeats may pin weekdays (0 = Sunday). */
export interface Repeat {
  every: number;
  unit: RepeatUnit;
  weekdays?: number[];
}

/** 0 none, 1 low, 2 medium, 3 high. */
export type Priority = 0 | 1 | 2 | 3;

export const PRIORITY_NAMES: Record<Priority, string> = { 0: "None", 1: "Low", 2: "Medium", 3: "High" };

export interface ListItem {
  id: string;
  listId: string;
  /** null = above the first section. */
  sectionId: string | null;
  /** Set on subtasks (one level only). */
  parentId: string | null;
  title: string;
  description: string;
  done: boolean;
  doneAt: string | null;
  dueDate: string | null;
  dueTime: string | null;
  repeat: Repeat | null;
  priority: Priority;
  location: string;
  /** Label ids. */
  labels: string[];
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface Section {
  id: string;
  listId: string;
  name: string;
  icon: string | null;
  iconColor: string | null;
  position: number;
  collapsed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type SmartView = "today" | "upcoming" | "priority" | "completed";

export const SMART_VIEWS: { id: SmartView; label: string; icon: string }[] = [
  { id: "today", label: "Today", icon: "calendar" },
  { id: "upcoming", label: "Upcoming", icon: "clock" },
  { id: "priority", label: "Priority", icon: "flag" },
  { id: "completed", label: "Completed", icon: "check" },
];

/** Smart-view counts shown in the sidebar. */
export interface ListCounts {
  today: number;
  overdue: number;
  upcoming: number;
  priority: number;
  /** Open items per list id. */
  lists: Record<string, number>;
  /** Open items per label id. */
  labels: Record<string, number>;
}

/* ------------------------------- dates ------------------------------- */

const pad = (n: number) => String(n).padStart(2, "0");

/** A Date's local calendar day as "YYYY-MM-DD". */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parses "YYYY-MM-DD" as a local date (noon, so DST never shifts the day). */
export function fromIsoDay(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(s: string, n: number): string {
  const d = fromIsoDay(s);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

/** Adds months, clamping to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(s: string, n: number): string {
  const d = fromIsoDay(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return isoDay(d);
}

/**
 * The next due date after `from` for a repeating item. Repeats count from the
 * due date (not the day you ticked it), but never land in the past: a daily
 * item ticked three days late comes back tomorrow, not three times.
 */
export function nextDue(from: string, repeat: Repeat, today: string): string {
  const step = (s: string): string => {
    switch (repeat.unit) {
      case "day":
        return addDays(s, repeat.every);
      case "week": {
        const days = [...new Set(repeat.weekdays ?? [])].filter((w) => w >= 0 && w <= 6).sort();
        if (!days.length) return addDays(s, 7 * repeat.every);
        // Next pinned weekday in this week; else the first one `every` weeks on.
        const wd = fromIsoDay(s).getDay();
        const later = days.find((w) => w > wd);
        if (later !== undefined) return addDays(s, later - wd);
        return addDays(s, 7 * (repeat.every - 1) + (7 - wd + days[0]));
      }
      case "month":
        return addMonths(s, repeat.every);
      case "year":
        return addMonths(s, 12 * repeat.every);
    }
  };
  let next = step(from);
  for (let i = 0; next <= today && i < 5000; i++) next = step(next);
  return next;
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Every day", "Every 2 weeks", "Every Mon, Thu". */
export function describeRepeat(r: Repeat): string {
  if (r.unit === "week" && r.weekdays?.length) {
    const names = [...r.weekdays].sort().map((w) => WEEKDAY_NAMES[w].slice(0, 3)).join(", ");
    return r.every === 1 ? `Every ${names}` : `Every ${r.every} weeks on ${names}`;
  }
  if (r.every === 1) return `Every ${r.unit}`;
  return `Every ${r.every} ${r.unit}s`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today", "Tomorrow", "Yesterday", "Fri", "12 Mar", "12 Mar 2027". */
export function describeDay(s: string, today: string): string {
  if (s === today) return "Today";
  if (s === addDays(today, 1)) return "Tomorrow";
  if (s === addDays(today, -1)) return "Yesterday";
  const d = fromIsoDay(s);
  if (s > today && s < addDays(today, 7)) return WEEKDAY_NAMES[d.getDay()].slice(0, 3);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return s.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${d.getFullYear()}`;
}

/** "Friday 12 March" for group headings. */
export function longDay(s: string): string {
  const d = fromIsoDay(s);
  return `${WEEKDAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export { WEEKDAY_NAMES, MONTHS };
