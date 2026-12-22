import { useState } from "react";
import { api, PageFrame, useRouter, type WidgetProps } from "@cortex/core";
import { dateLocale, Badge, Button, Grid, Panel, Stat } from "@cortex/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import "./finance.css";
import { convertMinor, formatMoney } from "../shared/money";
import { CADENCES, chargesBetween, type RecurringPayment, type RecurringStatus } from "../shared/recurring";
import type { FinanceState, Rates } from "../shared/types";
import { useFinancePrefs, useFinanceState, useRates } from "./data";

/*
 * Recurring payments: subscriptions, bills and standing orders spotted in
 * your transactions. Confirm the real ones, dismiss the rest; dismissed ones
 * stay off Calendar and out of the totals. Price changes are flagged.
 */

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const CAD_LABEL = Object.fromEntries(CADENCES.map((c) => [c.id, c.label]));
const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric" });

export function useRecurring() {
  const today = localToday();
  return useQuery({ queryKey: ["finance", "recurring", today], queryFn: () => api<{ recurring: RecurringPayment[] }>(`/finance/recurring?today=${today}`).then((r) => r.recurring), staleTime: 60_000 });
}

function useSetStatus() {
  const qc = useQueryClient();
  return async (key: string, status: Exclude<RecurringStatus, "detected"> | null) => {
    await api("/finance/recurring", { method: "PUT", json: { key, status } });
    await qc.invalidateQueries({ queryKey: ["finance", "recurring"] });
    void qc.invalidateQueries({ queryKey: ["calendar"] });
  };
}

/** A recurring amount in the base currency (null while rates load or are missing). */
function toBase(minor: number, currency: string, base: string, rates: Rates | undefined): number | null {
  if (currency === base) return minor;
  return rates ? convertMinor(minor, currency, base, rates.rates) : null;
}

function Row({ r, onStatus }: { r: RecurringPayment; onStatus: (s: Exclude<RecurringStatus, "detected"> | null) => void }) {
  const { navigate } = useRouter();
  const up = r.priceChange && Math.abs(r.priceChange.to) > Math.abs(r.priceChange.from);
  return (
    <li className="fin-rec">
      <button type="button" className="fin-rec__main" onClick={() => navigate(`/finance/transactions?q=${encodeURIComponent(r.name)}`)} title="Show its transactions">
        <span className="fin-rec__name">
          {r.name}
          {r.status === "detected" && <Badge tone="neutral">Suggested</Badge>}
          {r.priceChange && (
            <Badge tone={up ? "negative" : "positive"}>
              {up ? "Price up" : "Price down"} {formatMoney(-r.priceChange.from, r.currency)} → {formatMoney(-r.priceChange.to, r.currency)}
            </Badge>
          )}
        </span>
        <span className="fin-rec__meta">
          {CAD_LABEL[r.cadence]} · {r.count} payments since {fmtDay(r.first)}
          {r.active ? ` · next ${fmtDay(r.next)}` : ` · last ${fmtDay(r.last)}`}
        </span>
      </button>
      <span className="fin-rec__amount">
        <span className="fin-amount fin-amount--strong">{formatMoney(-r.amount, r.currency)}</span>
        {r.cadence !== "monthly" && <span className="fin-rec__per">{formatMoney(-r.monthly, r.currency)} / month</span>}
      </span>
      <span className="fin-rec__actions">
        {r.status === "detected" && <Button size="sm" variant="ghost" icon="check" aria-label={`Confirm ${r.name}`} title="Confirm" onClick={() => onStatus("confirmed")} />}
        {r.status !== "dismissed" ? (
          <Button size="sm" variant="ghost" icon="x" aria-label={`Dismiss ${r.name}`} title="Not a recurring payment" onClick={() => onStatus("dismissed")} />
        ) : (
          <Button size="sm" variant="ghost" icon="undo" aria-label={`Restore ${r.name}`} title="Restore" onClick={() => onStatus(null)} />
        )}
      </span>
    </li>
  );
}

export function RecurringPage({ state }: { state: FinanceState }) {
  const { prefs } = useFinancePrefs();
  const base = prefs.baseCurrency;
  const rates = useRates(state, base);
  const q = useRecurring();
  const setStatus = useSetStatus();
  const [showOld, setShowOld] = useState(false);
  const all = q.data ?? [];
  const live = all.filter((r) => r.active && r.status !== "dismissed");
  const stopped = all.filter((r) => !r.active && r.status !== "dismissed");
  const dismissed = all.filter((r) => r.status === "dismissed");
  const monthly = live.reduce((s, r) => s + (toBase(-r.monthly, r.currency, base, rates.data) ?? 0), 0);
  const changes = live.filter((r) => r.priceChange);
  const list = (xs: RecurringPayment[]) => (
    <ul className="fin-recs">
      {xs.map((r) => (
        <Row key={r.key} r={r} onStatus={(s) => void setStatus(r.key, s)} />
      ))}
    </ul>
  );

  return (
    <PageFrame
      crumbs={["Finance", "Recurring"]}
      title="Recurring payments"
      subtitle="Subscriptions, bills and standing orders spotted in your transactions. Confirm the real ones and dismiss the rest; expected charges show in Calendar."
    >
      <Grid>
        <Panel span={4} label="Per month" meta={base}>
          <Stat value={formatMoney(monthly, base)} />
        </Panel>
        <Panel span={4} label="Per year" meta={base}>
          <Stat value={formatMoney(Math.round(monthly * 12), base)} />
        </Panel>
        <Panel span={4} label="Price changes" meta="last 12 months">
          <Stat value={String(changes.length)} />
        </Panel>
        <Panel span={12} label="Active" meta={q.isPending ? "Looking…" : `${live.length}`}>
          {q.isError ? (
            <p className="fin-muted">Couldn't load recurring payments.</p>
          ) : live.length ? (
            list(live)
          ) : (
            !q.isPending && <p className="fin-muted">Nothing recurring yet. Payments to the same payee at a steady rhythm (weekly to yearly) show up here once there are a few of them.</p>
          )}
        </Panel>
        {stopped.length > 0 && (
          <Panel span={12} label="Stopped or paused" meta={`${stopped.length}`}>
            {showOld ? (
              list(stopped)
            ) : (
              <Button size="sm" variant="ghost" icon="chevron-down" onClick={() => setShowOld(true)}>
                Show {stopped.length}
              </Button>
            )}
          </Panel>
        )}
        {dismissed.length > 0 && (
          <Panel span={12} label="Dismissed" meta={`${dismissed.length}`}>
            {list(dismissed)}
          </Panel>
        )}
      </Grid>
    </PageFrame>
  );
}

/** Home widget: payments expected in the next two weeks. */
export function UpcomingPaymentsWidget(_: WidgetProps) {
  const { navigate } = useRouter();
  const q = useRecurring();
  const state = useFinanceState();
  const { prefs } = useFinancePrefs();
  const rates = useRates(state.data, prefs.baseCurrency);
  const today = localToday();
  const end = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const due = (q.data ?? [])
    .filter((r) => r.active && r.status !== "dismissed")
    .flatMap((r) => chargesBetween(r, today, end).map((date) => ({ r, date })))
    .sort((a, b) => a.date.localeCompare(b.date));
  const total = due.reduce((s, d) => s + (toBase(-d.r.amount, d.r.currency, prefs.baseCurrency, rates.data) ?? 0), 0);
  if (q.isPending) return null;
  return (
    <div className="fin-upcoming">
      <div className="fin-upcoming__head">
        <span className="cx-label">Next 14 days</span>
        <span className="fin-amount fin-amount--strong">{formatMoney(total, prefs.baseCurrency)}</span>
      </div>
      {due.length === 0 ? (
        <p className="fin-muted">No payments expected.</p>
      ) : (
        <ul className="fin-people">
          {due.slice(0, 8).map(({ r, date }) => (
            <li key={`${r.key}${date}`} onClick={() => navigate("/finance/recurring")} style={{ cursor: "pointer" }}>
              <span>
                {fmtDay(date)} · {r.name}
              </span>
              <span className="fin-amount">{formatMoney(-r.amount, r.currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
