/* Floating local days, YYYY-MM-DD (noon, so DST never shifts the day). */
const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function fromIsoDay(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
function addDays(s: string, n: number): string {
  const d = fromIsoDay(s);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}
function addMonths(s: string, n: number): string {
  const d = fromIsoDay(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return isoDay(d);
}

/** "Every `every` `unit`s"; weekly repeats may pin weekdays (0 = Sunday). */
export interface Repeat {
  every: number;
  unit: "day" | "week" | "month" | "year";
  weekdays?: number[];
}
/** 0 none, 1 low, 2 medium, 3 high. */
export type Priority = 0 | 1 | 2 | 3;

/*
 * Quick add: "Milk tomorrow at 5pm #shopping !! @Tesco" becomes a title plus
 * fields. Pure (no DOM, no clock: `today` is passed in) so the server and a
 * future API can use it too. Each recognised piece is a token, so the UI can
 * show it as a chip and the person can reject it (`ignore`), e.g. to keep
 * "Friday" in "Buy Friday magazine".
 *
 * Shared by Lists (items) and Calendar (events, with `events: true`, which
 * also reads time ranges like "1-2pm" and durations like "for 90 min").
 */

export type TokenKind = "date" | "time" | "duration" | "repeat" | "label" | "priority" | "location" | "section";

export interface QuickToken {
  kind: TokenKind;
  /** The text as typed. */
  text: string;
  start: number;
  end: number;
  /** Stable key for `ignore`. */
  key: string;
}

export interface QuickResult {
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  /** End time of a range ("1-2pm"), events only. */
  endTime: string | null;
  /** Minutes from "for 2h", events only. */
  duration: number | null;
  repeat: Repeat | null;
  priority: Priority;
  /** Label names, as typed (without #). */
  labels: string[];
  location: string;
  /** The section named by "/Dairy", spelled as in `opts.sections`. */
  section: string | null;
  tokens: QuickToken[];
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_RE = "(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday)?";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const UNIT_RE = "(day|week|month|year)s?";

const dayIndex = (s: string) => DAYS.indexOf(s.slice(0, 3).toLowerCase());
const monthIndex = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());

/** The next date on weekday `wd`, today included. */
function onOrAfter(today: string, wd: number): string {
  const cur = fromIsoDay(today).getDay();
  return addDays(today, (wd - cur + 7) % 7);
}

/** A day-month (and optional year); without a year a past date means next year. */
function dayMonth(today: string, d: number, m: number, y?: number): string | null {
  if (m < 0 || m > 11 || d < 1 || d > 31) return null;
  const year = y ?? Number(today.slice(0, 4));
  const dt = new Date(year < 100 ? 2000 + year : year, m, d, 12);
  if (dt.getMonth() !== m) return null;
  let s = isoDay(dt);
  if (y === undefined && s < today) s = isoDay(new Date(dt.getFullYear() + 1, m, d, 12));
  return s;
}

function to24(h: number, min: number, ampm?: string): string | null {
  let hh = h;
  if (ampm) {
    const pm = ampm.toLowerCase().startsWith("p");
    if (hh < 1 || hh > 12) return null;
    if (pm && hh < 12) hh += 12;
    if (!pm && hh === 12) hh = 0;
  }
  if (hh > 23 || min > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

interface Rule {
  kind: TokenKind;
  re: RegExp;
  /** Applies the match; returns false to reject it. */
  apply: (m: RegExpExecArray, r: QuickResult, today: string) => boolean;
}

// Word boundaries: a token starts at the start or after a space, and ends at
// the end, a space or light punctuation.
const B = "(?<=^|\\s)";
const E = "(?=$|[\\s,.;:!?)])";

const AMPM = "(am|pm|a\\.m\\.|p\\.m\\.)";
const CLOCK = `(\\d{1,2})(?::(\\d{2}))?\\s*${AMPM}?`;

/** Event-only rules, tried before the single-time rules. */
const EVENT_RULES: Rule[] = [
  {
    // 1-2pm, 1pm-3pm, 13:00-14:30, from 9 to 5, 9am until noon
    kind: "time",
    re: new RegExp(`${B}(?:(?:from|at)\\s+)?${CLOCK}\\s*(?:-|–|to|until|till)\\s*(?:(noon|midday|midnight)|${CLOCK})${E}`, "gi"),
    apply: (m, r) => {
      const [h1, m1, ap1, word, h2, m2, ap2] = [m[1], m[2], m[3], m[4], m[5], m[6], m[7]];
      // A bare number on both sides needs a colon somewhere ("1-2" is too vague).
      if (!ap1 && !ap2 && !word && !m1 && !m2) return false;
      const endAp = ap2 ?? (word ? undefined : ap1);
      const end = word ? (word.toLowerCase() === "midnight" ? "00:00" : "12:00") : to24(Number(h2), Number(m2 ?? 0), endAp);
      if (!end) return false;
      // "1-2pm": the start takes the end's half of the day unless that puts it after the end.
      let start = to24(Number(h1), Number(m1 ?? 0), ap1 ?? endAp);
      if (start && !ap1 && endAp && start > end) start = to24(Number(h1), Number(m1 ?? 0), endAp.toLowerCase().startsWith("p") ? "am" : "pm");
      if (!start) return false;
      r.dueTime = start;
      r.endTime = end;
      return true;
    },
  },
  {
    // for 2h, for 90 min, for 1.5 hours, for an hour
    kind: "duration",
    re: new RegExp(`${B}for\\s+(an?|\\d+(?:\\.\\d+)?)\\s*(h|hr|hrs|hours?|m|min|mins|minutes?)${E}`, "gi"),
    apply: (m, r) => {
      const n = /^an?$/i.test(m[1]) ? 1 : Number(m[1]);
      const mins = Math.round(m[2].toLowerCase().startsWith("h") ? n * 60 : n);
      if (!(mins >= 5 && mins <= 7 * 24 * 60)) return false;
      r.duration = mins;
      return true;
    },
  },
];

const RULES: Rule[] = [
  {
    kind: "repeat",
    re: new RegExp(`${B}(?:every\\s+(other\\s+|\\d+\\s+)?${UNIT_RE}|daily|weekly|monthly|yearly|annually)${E}`, "gi"),
    apply: (m, r, today) => {
      const word = m[0].toLowerCase();
      const map: Record<string, Repeat["unit"]> = { daily: "day", weekly: "week", monthly: "month", yearly: "year", annually: "year" };
      const unit = map[word] ?? (m[2].toLowerCase() as Repeat["unit"]);
      const lead = (m[1] ?? "").trim().toLowerCase();
      const every = lead === "other" ? 2 : lead ? Number(lead) : 1;
      if (!(every >= 1 && every <= 365)) return false;
      r.repeat = { every, unit };
      r.dueDate ??= today;
      return true;
    },
  },
  {
    kind: "repeat",
    re: new RegExp(`${B}every\\s+(${DAY_RE}(?:\\s*(?:,|and|&)\\s*${DAY_RE})*)${E}`, "gi"),
    apply: (m, r, today) => {
      const days = [...m[1].matchAll(new RegExp(DAY_RE, "gi"))].map((x) => dayIndex(x[1])).filter((d) => d >= 0);
      if (!days.length) return false;
      r.repeat = { every: 1, unit: "week", weekdays: [...new Set(days)].sort() };
      r.dueDate = days.map((d) => onOrAfter(today, d)).sort()[0];
      return true;
    },
  },
  {
    kind: "date",
    re: new RegExp(`${B}(today|tonight|tomorrow|tmrw|tmr)${E}`, "gi"),
    apply: (m, r, today) => {
      const w = m[1].toLowerCase();
      r.dueDate = w === "today" || w === "tonight" ? today : addDays(today, 1);
      return true;
    },
  },
  {
    kind: "date",
    re: new RegExp(`${B}in\\s+(\\d{1,3}|a|an|one|two|three)\\s+${UNIT_RE}${E}`, "gi"),
    apply: (m, r, today) => {
      const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3 };
      const n = words[m[1].toLowerCase()] ?? Number(m[1]);
      const unit = m[2].toLowerCase();
      r.dueDate =
        unit === "day" ? addDays(today, n) : unit === "week" ? addDays(today, 7 * n) : unit === "month" ? addMonths(today, n) : addMonths(today, 12 * n);
      return true;
    },
  },
  {
    kind: "date",
    re: new RegExp(`${B}next\\s+(week|month|year|${DAY_RE})${E}`, "gi"),
    apply: (m, r, today) => {
      const w = m[1].toLowerCase();
      if (w === "week") r.dueDate = onOrAfter(addDays(today, 1), 1);
      else if (w === "month") r.dueDate = addMonths(today, 1);
      else if (w === "year") r.dueDate = addMonths(today, 12);
      else {
        // The weekday in next week (weeks start on Monday).
        const d = dayIndex(w);
        if (d < 0) return false;
        const monday = onOrAfter(addDays(today, 1), 1);
        r.dueDate = d === 0 ? addDays(monday, 6) : onOrAfter(monday, d);
      }
      return true;
    },
  },
  {
    kind: "date",
    // Full names alone ("friday"); short ones only after "on" ("on fri"), so
    // "sun cream" or "sat nav" stay words.
    re: new RegExp(`${B}(?:(sunday|monday|tuesday|wednesday|thursday|friday|saturday)|on\\s+${DAY_RE})${E}`, "gi"),
    apply: (m, r, today) => {
      const d = dayIndex(m[1] ?? m[2]);
      if (d < 0) return false;
      r.dueDate = onOrAfter(today, d);
      return true;
    },
  },
  {
    // 5 jan, 5th january 2027
    kind: "date",
    re: new RegExp(`${B}(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}(?:\\s+(\\d{4}))?${E}`, "gi"),
    apply: (m, r, today) => {
      const s = dayMonth(today, Number(m[1]), monthIndex(m[2]), m[3] ? Number(m[3]) : undefined);
      if (!s) return false;
      r.dueDate = s;
      return true;
    },
  },
  {
    // jan 5, january 5th 2027
    kind: "date",
    re: new RegExp(`${B}(?:on\\s+)?${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?${E}`, "gi"),
    apply: (m, r, today) => {
      const s = dayMonth(today, Number(m[2]), monthIndex(m[1]), m[3] ? Number(m[3]) : undefined);
      if (!s) return false;
      r.dueDate = s;
      return true;
    },
  },
  {
    // 2027-01-05
    kind: "date",
    re: new RegExp(`${B}(\\d{4})-(\\d{2})-(\\d{2})${E}`, "g"),
    apply: (m, r, today) => {
      const s = dayMonth(today, Number(m[3]), Number(m[2]) - 1, Number(m[1]));
      if (!s) return false;
      r.dueDate = s;
      return true;
    },
  },
  {
    // 5/1, 5/1/27 (day first)
    kind: "date",
    re: new RegExp(`${B}(\\d{1,2})/(\\d{1,2})(?:/(\\d{2}|\\d{4}))?${E}`, "g"),
    apply: (m, r, today) => {
      const s = dayMonth(today, Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : undefined);
      if (!s) return false;
      r.dueDate = s;
      return true;
    },
  },
  {
    // at 5pm, 5:30pm, at 17:00, 17:00, noon
    kind: "time",
    re: new RegExp(`${B}(?:at\\s+)?(?:(noon|midday|midnight)|(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)|(\\d{1,2}):(\\d{2}))${E}`, "gi"),
    apply: (m, r) => {
      let t: string | null = null;
      if (m[1]) t = m[1].toLowerCase() === "midnight" ? "00:00" : "12:00";
      else if (m[2]) t = to24(Number(m[2]), Number(m[3] ?? 0), m[4]);
      else if (m[5]) t = to24(Number(m[5]), Number(m[6]));
      if (!t) return false;
      r.dueTime = t;
      return true;
    },
  },
  {
    kind: "time",
    re: new RegExp(`${B}at\\s+(\\d{1,2})${E}`, "gi"),
    apply: (m, r) => {
      const h = Number(m[1]);
      // "at 5" reads as the afternoon; "at 9" as the morning.
      const t = h >= 1 && h <= 7 ? to24(h, 0, "pm") : to24(h, 0);
      if (!t) return false;
      r.dueTime = t;
      return true;
    },
  },
  {
    kind: "priority",
    re: new RegExp(`${B}(!{1,3}|p[1-3]|!(?:high|medium|med|low))${E}`, "gi"),
    apply: (m, r) => {
      const w = m[1].toLowerCase();
      const map: Record<string, Priority> = { "!": 1, "!!": 2, "!!!": 3, p1: 3, p2: 2, p3: 1, "!high": 3, "!medium": 2, "!med": 2, "!low": 1 };
      const p = map[w];
      if (p === undefined) return false;
      r.priority = p;
      return true;
    },
  },
  {
    kind: "label",
    re: /(?<=^|\s)#([\p{L}\p{N}_-]{1,40})(?=$|[\s,.;:!?)])/gu,
    apply: (m, r) => {
      if (!r.labels.some((l) => l.toLowerCase() === m[1].toLowerCase())) r.labels.push(m[1]);
      return true;
    },
  },
  {
    kind: "location",
    re: /(?<=^|\s)@(?:"([^"]{1,120})"|([\p{L}\p{N}_'&-]{1,60}))(?=$|[\s,.;:!?)])/gu,
    apply: (m, r) => {
      r.location = (m[1] ?? m[2]).trim();
      return Boolean(r.location);
    },
  },
];

export interface QuickOptions {
  /** Also read time ranges and durations (Calendar). */
  events?: boolean;
  /** Names "/…" can match (a list's sections). Any other "/" stays text. */
  sections?: readonly string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "/Dairy": known names only, the longest first, before dates so a section called "Today" works. */
function sectionRule(names: readonly string[]): Rule[] {
  const known = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!known.length) return [];
  return [
    {
      kind: "section",
      re: new RegExp(`${B}/(${known.map(escapeRe).join("|")})${E}`, "gi"),
      apply: (m, r) => {
        r.section = known.find((n) => n.toLowerCase() === m[1].toLowerCase()) ?? null;
        return r.section !== null;
      },
    },
  ];
}

/** Sections to offer while "/…" is being typed at the caret, and the text a choice replaces. */
export function sectionHint(text: string, caret: number, sections: readonly string[]): { names: string[]; start: number; end: number } | null {
  const m = /(?:^|\s)(\/(?:[^\s/][^/]*)?)$/.exec(text.slice(0, caret));
  if (!m) return null;
  const q = m[1].slice(1).toLowerCase();
  const named = sections.filter((n) => n.trim());
  const names = [...named.filter((n) => n.toLowerCase().startsWith(q)), ...named.filter((n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q))];
  return names.length ? { names, start: caret - m[1].length, end: caret } : null;
}

export function quickAdd(text: string, today: string, ignore: ReadonlySet<string> = new Set(), opts: QuickOptions = {}): QuickResult {
  const r: QuickResult = { title: "", dueDate: null, dueTime: null, endTime: null, duration: null, repeat: null, priority: 0, labels: [], location: "", section: null, tokens: [] };
  const taken: [number, number][] = [];
  const free = (a: number, b: number) => taken.every(([x, y]) => b <= x || a >= y);

  for (const rule of [...sectionRule(opts.sections ?? []), ...(opts.events ? EVENT_RULES : []), ...RULES]) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text))) {
      const start = m.index;
      const end = start + m[0].length;
      if (m[0].length === 0) {
        rule.re.lastIndex++;
        continue;
      }
      const key = `${rule.kind}:${m[0].toLowerCase().replace(/\s+/g, " ")}`;
      if (ignore.has(key) || !free(start, end)) continue;
      // Only one date, time, repeat, priority and location; labels repeat.
      if (rule.kind !== "label" && r.tokens.some((t) => t.kind === rule.kind || (rule.kind === "date" && t.kind === "repeat" && r.repeat?.weekdays))) continue;
      const before = JSON.stringify(r);
      if (!rule.apply(m, r, today)) {
        Object.assign(r, JSON.parse(before));
        continue;
      }
      taken.push([start, end]);
      r.tokens.push({ kind: rule.kind, text: m[0], start, end, key });
    }
  }
  // A time with no date means today.
  if (r.dueTime && !r.dueDate) r.dueDate = today;

  r.tokens.sort((a, b) => a.start - b.start);
  let title = "";
  let at = 0;
  for (const t of r.tokens) {
    title += text.slice(at, t.start);
    at = t.end;
  }
  title += text.slice(at);
  r.title = title.replace(/\s+/g, " ").trim();
  return r;
}
