import { parseRule, formatRule } from "./rrule";
import { addDaysW, isDate, msWall, normalizeZone, utcToZoned, wallMs, zonedToUtc } from "./time";

/*
 * iCalendar (.ics) in and out: VEVENTs only. Times come back as wall
 * strings plus a zone: TZID → that zone, a trailing Z → "UTC", neither →
 * floating (null). Unknown properties and components are skipped.
 */

export interface IcsEvent {
  uid: string;
  title: string;
  start: string;
  /** Exclusive end (all-day: the day after the last day). */
  end: string;
  allDay: boolean;
  tz: string | null;
  rrule: string | null;
  exdates: string[];
  /** Set on an edited occurrence of a series (same UID). */
  recurrenceId: string | null;
  cancelled: boolean;
  location: string;
  description: string;
}

export const MAX_ICS_BYTES = 5 * 1024 * 1024;
const MAX_EVENTS = 20_000;

const unescape = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
const escape = (v: string) => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseLine(line: string): Prop | null {
  let i = 0;
  let quoted = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ":" && !quoted) break;
  }
  if (i >= line.length) return null;
  const [name, ...params] = line.slice(0, i).split(";");
  return {
    name: name.toUpperCase(),
    params: Object.fromEntries(params.map((p) => { const [k, v = ""] = p.split("="); return [k.toUpperCase(), v.replace(/^"|"$/g, "")]; })),
    value: line.slice(i + 1),
  };
}

/** A DTSTART-like value → wall string and zone. */
function readTime(p: Prop): { wall: string; tz: string | null; date: boolean } | null {
  const v = p.value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  if (!m[4] || p.params.VALUE === "DATE") return { wall: `${m[1]}-${m[2]}-${m[3]}`, tz: null, date: true };
  const wall = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  if (m[7]) return { wall, tz: "UTC", date: false };
  const tz = normalizeZone(p.params.TZID);
  return { wall, tz: p.params.TZID ? (tz ?? "UTC") : null, date: false };
}

/** Re-expresses a time in another zone (EXDATE / RECURRENCE-ID written in UTC for a zoned event). */
function inZone(t: { wall: string; tz: string | null; date: boolean }, tz: string | null): string {
  if (t.date || t.tz === tz || !t.tz || !tz) return t.wall;
  return utcToZoned(zonedToUtc(t.wall, t.tz), tz);
}

/** ISO 8601 duration (P1DT2H30M, PT45M, P1W) → minutes. */
function durationMinutes(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const mins = (Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0) + Math.round(Number(m[6] ?? 0) / 60);
  return m[1] === "-" ? -mins : mins;
}

export function parseIcs(text: string): IcsEvent[] {
  if (text.length > MAX_ICS_BYTES) throw new Error("That calendar is too big (over 5 MB).");
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That isn't an iCalendar (.ics) file.");
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: IcsEvent[] = [];
  let cur: Prop[] | null = null;
  let depth = 0;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line) continue;
    const up = line.toUpperCase();
    if (up === "BEGIN:VEVENT") {
      cur = [];
      depth = 0;
      continue;
    }
    if (!cur) continue;
    if (up.startsWith("BEGIN:")) {
      depth++; // VALARM etc.
      continue;
    }
    if (up.startsWith("END:")) {
      if (depth > 0) {
        depth--;
        continue;
      }
      if (up === "END:VEVENT") {
        const ev = toEvent(cur);
        if (ev) out.push(ev);
        if (out.length >= MAX_EVENTS) break;
        cur = null;
      }
      continue;
    }
    if (depth === 0) {
      const p = parseLine(line);
      if (p) cur.push(p);
    }
  }
  return out;
}

function toEvent(props: Prop[]): IcsEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  const ds = get("DTSTART");
  const start = ds ? readTime(ds) : null;
  if (!start) return null;
  const tz = start.date ? null : start.tz;
  let end: string;
  const de = get("DTEND");
  const dur = get("DURATION");
  const endT = de ? readTime(de) : null;
  if (endT) end = start.date ? endT.wall.slice(0, 10) : inZone(endT, tz);
  else if (dur && durationMinutes(dur.value) !== null) end = start.date ? addDaysW(start.wall, Math.max(1, Math.round(durationMinutes(dur.value)! / 1440))) : msWall(wallMs(start.wall) + durationMinutes(dur.value)! * 60_000);
  else end = start.date ? addDaysW(start.wall, 1) : start.wall;
  if (wallMs(end) < wallMs(start.wall)) end = start.wall;

  let rrule: string | null = null;
  const rr = get("RRULE");
  if (rr) {
    try {
      rrule = formatRule(parseRule(rr.value));
    } catch {
      rrule = null; // a rule we can't honour: show the first occurrence only
    }
  }
  const exdates = props
    .filter((p) => p.name === "EXDATE")
    .flatMap((p) => p.value.split(",").map((v) => readTime({ ...p, value: v })))
    .filter((t): t is NonNullable<typeof t> => !!t)
    .map((t) => (start.date ? t.wall.slice(0, 10) : inZone(t.date ? { ...t, wall: `${t.wall}T${start.wall.slice(11)}`, date: false, tz } : t, tz)));
  const rid = get("RECURRENCE-ID");
  const ridT = rid ? readTime(rid) : null;
  return {
    uid: (get("UID")?.value ?? "").slice(0, 255) || `nouid-${start.wall}-${Math.random().toString(36).slice(2, 8)}`,
    title: unescape(get("SUMMARY")?.value ?? "").slice(0, 500) || "Untitled",
    start: start.wall,
    end,
    allDay: start.date,
    tz,
    rrule,
    exdates,
    recurrenceId: ridT ? (start.date ? ridT.wall.slice(0, 10) : inZone(ridT, tz)) : null,
    cancelled: (get("STATUS")?.value ?? "").toUpperCase() === "CANCELLED",
    location: unescape(get("LOCATION")?.value ?? "").slice(0, 300),
    description: unescape(get("DESCRIPTION")?.value ?? "").slice(0, 20_000),
  };
}

/* --------------------------------- export -------------------------------- */

export interface ExportEvent {
  uid: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  tz: string | null;
  rrule: string | null;
  exdates: string[];
  recurrenceId: string | null;
  location: string;
  description: string;
  updatedAt: string;
}

const fold = (line: string) => {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = " " + rest.slice(74);
  }
  out.push(rest);
  return out.join("\r\n");
};

function stamp(wall: string, allDay: boolean, tz: string | null, name: string): string {
  const v = wall.replace(/[-:]/g, "");
  if (allDay) return `${name};VALUE=DATE:${v.slice(0, 8)}`;
  if (tz === "UTC") return `${name}:${v}00Z`;
  if (tz) return `${name};TZID=${tz}:${v}00`;
  return `${name}:${v}00`;
}

/** A VCALENDAR document for a set of events (zones by IANA name, no VTIMEZONE blocks). */
export function toIcs(name: string, events: ExportEvent[]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Cortex//Calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escape(name)}`];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${e.updatedAt.replace(/[-:]/g, "").replace(/\.\d+/, "").slice(0, 15)}Z`);
    lines.push(stamp(e.start, e.allDay, e.tz, "DTSTART"), stamp(e.end, e.allDay, e.tz, "DTEND"));
    if (e.rrule) {
      let rule = e.rrule;
      // A zoned series' UNTIL must be UTC.
      const until = /UNTIL=(\d{8}T\d{6})(?!Z)/.exec(rule);
      if (until && e.tz && !isDate(e.start)) {
        const w = until[1];
        const wall = `${w.slice(0, 4)}-${w.slice(4, 6)}-${w.slice(6, 8)}T${w.slice(9, 11)}:${w.slice(11, 13)}`;
        const utc = new Date(zonedToUtc(wall, e.tz)).toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
        rule = rule.replace(until[0], `UNTIL=${utc}`);
      }
      lines.push(`RRULE:${rule}`);
    }
    for (const x of e.exdates) lines.push(stamp(x, e.allDay, e.tz, "EXDATE"));
    if (e.recurrenceId) lines.push(stamp(e.recurrenceId, e.allDay, e.tz, "RECURRENCE-ID"));
    lines.push(`SUMMARY:${escape(e.title)}`);
    if (e.location) lines.push(`LOCATION:${escape(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${escape(e.description)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
