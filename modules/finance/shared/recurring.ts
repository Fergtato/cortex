/*
 * Spotting recurring payments (subscriptions, bills, standing orders) in
 * transactions. Pure, so it runs on the server and in tests. Money out from
 * the same payee (references and numbers stripped) in the same currency,
 * at a steady weekly / fortnightly / monthly / quarterly / yearly rhythm,
 * counts. Amounts may drift (bills) but not wildly; a change between the last
 * charges is reported as a price change.
 */

export type Cadence = "weekly" | "fortnightly" | "monthly" | "quarterly" | "yearly";

export const CADENCES: { id: Cadence; days: number; tol: number; label: string }[] = [
  { id: "weekly", days: 7, tol: 2, label: "Weekly" },
  { id: "fortnightly", days: 14, tol: 3, label: "Every 2 weeks" },
  { id: "monthly", days: 30.44, tol: 5, label: "Monthly" },
  { id: "quarterly", days: 91.3, tol: 12, label: "Every 3 months" },
  { id: "yearly", days: 365.25, tol: 25, label: "Yearly" },
];

export type RecurringStatus = "detected" | "confirmed" | "dismissed";

export interface RecurringPayment {
  /** Normalised payee + currency; what confirm/dismiss is stored against. */
  key: string;
  name: string;
  currency: string;
  accountId: string;
  categoryId: string | null;
  cadence: Cadence;
  /** Latest charge (negative minor units). */
  amount: number;
  /** Cost per month and per year at the latest amount (negative). */
  monthly: number;
  yearly: number;
  count: number;
  first: string;
  last: string;
  /** Next expected charge. */
  next: string;
  /** Still charging (the last charge isn't overdue by more than half a cycle). */
  active: boolean;
  /** The most recent change in amount within the last year. */
  priceChange: { from: number; to: number; date: string } | null;
  status: RecurringStatus;
  /** Recent charges, newest first. */
  history: { date: string; amount: number }[];
}

export interface TxLite {
  date: string;
  amount: number;
  payee: string;
  currency: string;
  accountId: string;
  categoryId: string | null;
}

/** "AMAZON PRIME*2K4L1 LONDON" → "amazon prime"; "Netflix.com 1234" → "netflix com". */
export function normalisePayee(p: string): string {
  return p
    .toLowerCase()
    .replace(/[*#].*$/, "")
    .replace(/\b(ref|reference|card|pos|payment to|to|from)\b[: ]/g, " ")
    .replace(/\d+/g, " ")
    .replace(/[^\p{L}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "NETFLIX.COM 8812" → "NETFLIX.COM"; "Amazon Prime*2K4L1" → "Amazon Prime". */
export function displayName(p: string): string {
  const s = p.replace(/[*#].*$/, "").replace(/(\s+[\d-]{3,})+\s*$/, "").replace(/\s+/g, " ").trim();
  return s || p.trim();
}

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export function addCycle(date: string, c: Cadence, times = 1): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (c === "weekly" || c === "fortnightly") return iso(d.getTime() + (c === "weekly" ? 7 : 14) * times * DAY);
  const months = (c === "monthly" ? 1 : c === "quarterly" ? 3 : 12) * times;
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return iso(t.getTime());
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function detectRecurring(txs: TxLite[], today: string, statuses: Map<string, RecurringStatus> = new Map()): RecurringPayment[] {
  const groups = new Map<string, TxLite[]>();
  for (const t of txs) {
    if (t.amount >= 0 || !t.payee.trim()) continue;
    const n = normalisePayee(t.payee);
    if (n.length < 2) continue;
    const key = `${n}|${t.currency}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(t);
  }
  const out: RecurringPayment[] = [];
  for (const [key, list] of groups) {
    // One charge per day (a refund-and-recharge or a split shouldn't break the rhythm).
    const byDay = new Map<string, TxLite>();
    for (const t of list.sort((a, b) => a.date.localeCompare(b.date))) if (!byDay.has(t.date)) byDay.set(t.date, t);
    const charges = [...byDay.values()];
    if (charges.length < 2) continue;
    const gaps = charges.slice(1).map((t, i) => (ms(t.date) - ms(charges[i].date)) / DAY);
    const m = median(gaps);
    const cad = CADENCES.find((c) => Math.abs(m - c.days) <= c.tol);
    if (!cad) continue;
    // Short cycles need three charges to be believable; long ones two.
    if (charges.length < (cad.days < 60 ? 3 : 2)) continue;
    const steady = gaps.filter((g) => Math.abs(g - cad.days) <= cad.tol).length / gaps.length;
    if (steady < 0.75) continue;
    const recent = charges.slice(-4).map((t) => Math.abs(t.amount));
    if (Math.max(...recent) / Math.min(...recent) > 1.6) continue;
    const latest = charges[charges.length - 1];
    const next = addCycle(latest.date, cad.id);
    const active = ms(today) - ms(latest.date) <= (cad.days * 1.5 + cad.tol) * DAY;
    let priceChange: RecurringPayment["priceChange"] = null;
    for (let i = charges.length - 1; i > 0; i--) {
      if (ms(today) - ms(charges[i].date) > 366 * DAY) break;
      const a = charges[i - 1].amount, b = charges[i].amount;
      if (Math.abs(b - a) > Math.abs(a) * 0.005) {
        priceChange = { from: a, to: b, date: charges[i].date };
        break;
      }
    }
    out.push({
      key,
      name: displayName(latest.payee),
      currency: latest.currency,
      accountId: latest.accountId,
      categoryId: latest.categoryId,
      cadence: cad.id,
      amount: latest.amount,
      monthly: Math.round((latest.amount * 30.44) / cad.days),
      yearly: Math.round((latest.amount * 365.25) / cad.days),
      count: charges.length,
      first: charges[0].date,
      last: latest.date,
      next,
      active,
      priceChange,
      status: statuses.get(key) ?? "detected",
      history: charges.slice(-12).reverse().map((t) => ({ date: t.date, amount: t.amount })),
    });
  }
  return out.sort((a, b) => a.monthly - b.monthly);
}

/** Expected charges between two dates (inclusive), for Calendar and widgets. */
export function chargesBetween(r: RecurringPayment, from: string, to: string): string[] {
  const out: string[] = [];
  let d = r.next;
  for (let i = 0; i < 400 && d <= to; i++, d = addCycle(r.next, r.cadence, i)) if (d >= from) out.push(d);
  return out;
}
