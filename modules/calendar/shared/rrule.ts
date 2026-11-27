import { addDaysW, isDate, msWall, utcToZoned, wallMs } from "./time";

/*
 * Repeat rules: the RFC 5545 RRULE subset calendars actually use.
 * FREQ (DAILY/WEEKLY/MONTHLY/YEARLY), INTERVAL, COUNT, UNTIL, BYDAY (with
 * ordinals like 2TU or -1FR), BYMONTHDAY, BYMONTH. Expansion runs on wall
 * times (see time.ts), so 09:00 stays 09:00 across DST; converting each
 * occurrence to an instant is the caller's job.
 */

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORD = ["", "first", "second", "third", "fourth", "fifth"];

export interface Rule {
  freq: Freq;
  interval: number;
  count?: number;
  /** Wall string (in the event's zone) or a UTC instant ending in Z. */
  until?: string;
  byday?: { n?: number; wd: number }[];
  bymonthday?: number[];
  bymonth?: number[];
}

/** Parses "FREQ=WEEKLY;BYDAY=MO,TH" (with or without "RRULE:"). Throws on rules it can't honour. */
export function parseRule(src: string): Rule {
  const parts = Object.fromEntries(
    src
      .replace(/^RRULE:/i, "")
      .split(";")
      .filter(Boolean)
      .map((p) => {
        const [k, v = ""] = p.split("=");
        return [k.trim().toUpperCase(), v.trim().toUpperCase()];
      }),
  );
  const freq = parts.FREQ as Freq;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) throw new Error(`Unsupported repeat: ${parts.FREQ ?? "none"}`);
  const rule: Rule = { freq, interval: Math.max(1, Math.min(1000, Number(parts.INTERVAL) || 1)) };
  if (parts.COUNT) rule.count = Math.max(1, Math.min(10_000, Number(parts.COUNT) || 1));
  if (parts.UNTIL) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(parts.UNTIL);
    if (m) rule.until = m[4] ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}${m[7] ? "Z" : ""}` : `${m[1]}-${m[2]}-${m[3]}`;
  }
  if (parts.BYDAY) {
    rule.byday = parts.BYDAY.split(",").flatMap((d: string) => {
      const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d);
      return m ? [{ ...(m[1] ? { n: Number(m[1]) } : {}), wd: DAY_CODES.indexOf(m[2]) }] : [];
    });
  }
  if (parts.BYMONTHDAY) rule.bymonthday = parts.BYMONTHDAY.split(",").map(Number).filter((n: number) => n && Math.abs(n) <= 31);
  if (parts.BYMONTH) rule.bymonth = parts.BYMONTH.split(",").map(Number).filter((n: number) => n >= 1 && n <= 12);
  return rule;
}

export function formatRule(r: Rule): string {
  const out = [`FREQ=${r.freq}`];
  if (r.interval > 1) out.push(`INTERVAL=${r.interval}`);
  if (r.byday?.length) out.push(`BYDAY=${r.byday.map((d) => `${d.n ?? ""}${DAY_CODES[d.wd]}`).join(",")}`);
  if (r.bymonthday?.length) out.push(`BYMONTHDAY=${r.bymonthday.join(",")}`);
  if (r.bymonth?.length) out.push(`BYMONTH=${r.bymonth.join(",")}`);
  if (r.count) out.push(`COUNT=${r.count}`);
  else if (r.until) out.push(`UNTIL=${r.until.replace(/[-:]/g, "").replace(/T(\d{4})(Z?)$/, "T$100$2")}`);
  return out.join(";");
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Days (1-based) in a month matching BYDAY / BYMONTHDAY, or the start's day. */
function monthDays(y: number, m: number, r: Rule, startDay: number, monthly: boolean): number[] {
  const last = daysInMonth(y, m);
  let days: number[];
  if (r.bymonthday?.length) {
    days = r.bymonthday.map((d) => (d > 0 ? d : last + d + 1)).filter((d) => d >= 1 && d <= last);
  } else if (r.byday?.length && (monthly || r.byday.some((d) => d.n !== undefined) || r.freq === "YEARLY")) {
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
    days = [];
    for (const { n, wd } of r.byday) {
      const all: number[] = [];
      for (let d = 1 + ((wd - first + 7) % 7); d <= last; d += 7) all.push(d);
      if (n === undefined) days.push(...all);
      else {
        const pick = n > 0 ? all[n - 1] : all[all.length + n];
        if (pick) days.push(pick);
      }
    }
  } else days = startDay <= last ? [startDay] : [];
  return [...new Set(days)].sort((a, b) => a - b);
}

export interface ExpandOptions {
  /** Inclusive window, wall strings in the event's zone. */
  from: string;
  to: string;
  /** Excluded occurrence starts (wall strings). */
  exdates?: Iterable<string>;
  /** The event's zone, to read a UTC UNTIL. */
  tz?: string | null;
  /** Safety cap on generated candidates. */
  limit?: number;
}

/**
 * Occurrence starts of a repeating event that fall in [from, to], in order.
 * `start` is the series' first occurrence (wall or date); COUNT counts from it
 * whether or not the window shows it.
 */
export function expand(start: string, rule: Rule, opts: ExpandOptions): string[] {
  const dateOnly = isDate(start);
  const t0 = wallMs(start);
  const time = dateOnly ? 0 : t0 % 86_400_000;
  const startDate = new Date(t0);
  const sy = startDate.getUTCFullYear();
  const sm = startDate.getUTCMonth();
  const sd = startDate.getUTCDate();
  const from = wallMs(opts.from);
  const to = wallMs(opts.to);
  const ex = new Set([...(opts.exdates ?? [])].map((x) => wallMs(x)));
  let until = Infinity;
  if (rule.until) {
    if (rule.until.endsWith("Z")) {
      const instant = Date.parse(rule.until.replace(/Z$/, ":00Z"));
      until = opts.tz ? wallMs(utcToZoned(instant, opts.tz)) : instant;
    } else until = wallMs(rule.until.length === 10 ? `${rule.until}T23:59` : rule.until);
  }
  const limit = opts.limit ?? 20_000;
  const out: string[] = [];
  let produced = 0;
  let steps = 0;

  // Candidates for period k, in order.
  const period = (k: number): number[] => {
    const at = (y: number, m: number, d: number) => Date.UTC(y, m, d) + time;
    switch (rule.freq) {
      case "DAILY": {
        const t = t0 + k * rule.interval * 86_400_000;
        const d = new Date(t);
        if (rule.bymonth && !rule.bymonth.includes(d.getUTCMonth() + 1)) return [];
        if (rule.byday?.length && !rule.byday.some((b) => b.wd === d.getUTCDay())) return [];
        if (rule.bymonthday?.length && !rule.bymonthday.includes(d.getUTCDate())) return [];
        return [t];
      }
      case "WEEKLY": {
        // Weeks start on Monday (WKST=MO).
        const monday = Date.UTC(sy, sm, sd) - ((startDate.getUTCDay() + 6) % 7) * 86_400_000 + k * rule.interval * 7 * 86_400_000;
        const wds = rule.byday?.length ? rule.byday.map((b) => b.wd) : [startDate.getUTCDay()];
        return [...new Set(wds)]
          .map((wd) => monday + ((wd + 6) % 7) * 86_400_000 + time)
          .filter((t) => !rule.bymonth || rule.bymonth.includes(new Date(t).getUTCMonth() + 1))
          .sort((a, b) => a - b);
      }
      case "MONTHLY": {
        const mi = sm + k * rule.interval;
        const y = sy + Math.floor(mi / 12);
        const m = ((mi % 12) + 12) % 12;
        if (rule.bymonth && !rule.bymonth.includes(m + 1)) return [];
        return monthDays(y, m, rule, sd, true).map((d) => at(y, m, d));
      }
      case "YEARLY": {
        const y = sy + k * rule.interval;
        const months = rule.bymonth?.length ? rule.bymonth.map((x) => x - 1) : [sm];
        return months.sort((a, b) => a - b).flatMap((m) => monthDays(y, m, rule, sd, !!(rule.bymonthday || rule.byday)).map((d) => at(y, m, d)));
      }
    }
  };

  for (let k = 0; steps < limit; k++) {
    const cands = period(k);
    for (const t of cands) {
      steps++;
      if (t < t0) continue;
      if (t > until || t > to) return out;
      if (rule.count !== undefined && produced >= rule.count) return out;
      produced++;
      if (t >= from && !ex.has(t)) out.push(msWall(t, dateOnly));
    }
    // A period that can't produce anything (e.g. 31st in short months) still advances.
    if (rule.freq === "DAILY" || rule.freq === "WEEKLY") {
      if (t0 + k * rule.interval * 86_400_000 * (rule.freq === "WEEKLY" ? 7 : 1) > to) return out;
    } else if (k > 12 * 400) return out;
  }
  return out;
}

/** Number of occurrences before `before` (for splitting a COUNT series). */
export function countBefore(start: string, rule: Rule, before: string, tz?: string | null): number {
  const bare = { ...rule };
  delete bare.count;
  const all = expand(start, bare, { from: start, to: addDaysW(before, 0), tz });
  return all.filter((s) => wallMs(s) < wallMs(before)).length;
}

/* ------------------------------- describing ------------------------------ */

/** "Every day", "Every 2 weeks on Mon, Thu", "Monthly on the third Tuesday". */
export function describeRule(src: string, start: string): string {
  let r: Rule;
  try {
    r = parseRule(src);
  } catch {
    return "Repeats";
  }
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[r.freq];
  let s = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  const weekdays = r.byday?.filter((d) => d.n === undefined).map((d) => d.wd) ?? [];
  if (r.freq === "WEEKLY" && weekdays.length) {
    const set = weekdays.slice().sort().join();
    s = set === "1,2,3,4,5" && r.interval === 1 ? "Every weekday" : `${s} on ${weekdays.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((w) => DAY_NAMES[w]).join(", ")}`;
  } else if (r.freq === "MONTHLY" && r.byday?.[0]?.n !== undefined) {
    const { n, wd } = r.byday[0];
    s += ` on the ${n === -1 ? "last" : ORD[n!] ?? `${n}th`} ${DAY_NAMES[wd]}`;
  } else if (r.freq === "MONTHLY") s += ` on day ${r.bymonthday?.[0] ?? Number(start.slice(8, 10))}`;
  if (r.count) s += `, ${r.count} times`;
  else if (r.until) s += `, until ${r.until.slice(0, 10)}`;
  return s;
}

/** Which week of its month a date falls in (1–5), and whether it's the last. */
export function weekOfMonth(date: string): { n: number; last: boolean; wd: number } {
  const d = new Date(wallMs(date));
  const day = d.getUTCDate();
  return { n: Math.ceil(day / 7), last: day + 7 > daysInMonth(d.getUTCFullYear(), d.getUTCMonth()), wd: d.getUTCDay() };
}

export { DAY_CODES, DAY_NAMES, ORD };
