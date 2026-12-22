import { useMemo } from "react";
import {
  boolConf,
  numConf,
  oneOf,
  SettingSegmented,
  SettingSelect,
  SettingToggle,
  strConf,
  useFitCount,
  useFitRows,
  useRouter,
  useWidgetChrome,
  useWidgetSize,
  useWidgetTitle,
  WidgetEmpty,
  WidgetHeader,
  WidgetSkeleton,
  WidgetSparkline,
  WidgetStat,
  type WidgetProps,
} from "@cortex/core";
import { dateLocale, BarChart, Button } from "@cortex/ui";
import "./finance.css";
import "./widgets.css";
import { convertMinor, currentMonth, formatMoney, monthLabel, shiftMonth } from "../shared/money";
import { chargesBetween } from "../shared/recurring";
import { ACCOUNT_TYPE_LABELS, type Rates, type Summary } from "../shared/types";
import { Amount } from "./components";
import { useFinancePrefs, useFinanceState, useRates, useSummary, useTransactions } from "./data";
import { useRecurring } from "./recurring";
import { pctDelta, useMonthFigures } from "./views";

/*
 * Finance widgets for Home dashboards. They read through the same query hooks
 * as the Finance pages, so a change anywhere updates every widget. Each one
 * fits its box: figures scale, lists show as many rows as fit.
 */

function useFigures(months = 6) {
  const { prefs } = useFinancePrefs();
  const month = currentMonth();
  const state = useFinanceState();
  const summary = useSummary(month, months);
  const rates = useRates(state.data, prefs.baseCurrency);
  const f = useMonthFigures(state.data, summary.data, prefs.baseCurrency, month, rates.data);
  return { f, state: state.data, summary: summary.data, rates: rates.data, base: prefs.baseCurrency, month };
}

/** Per-month income and spending in the base currency, oldest first. */
function monthly(summary: Summary, base: string, rates: Rates | undefined, month: string, months: number) {
  const conv = (minor: number, cur: string) => (cur === base ? minor : rates ? (convertMinor(minor, cur, base, rates.rates) ?? 0) : 0);
  return Array.from({ length: months }, (_, i) => shiftMonth(month, i - months + 1)).map((m) => {
    const rows = summary.trend.filter((x) => x.month === m);
    const income = rows.reduce((s, t) => s + conv(t.income, t.currency), 0);
    const spending = -rows.reduce((s, t) => s + conv(t.expense, t.currency), 0);
    return { month: m, income, spending, net: income - spending };
  });
}

/** Compact money once the box is narrow: "£12.3K". */
function useMoney(base: string) {
  const { width } = useWidgetSize();
  return (minor: number, cur = base) => formatMoney(minor, cur, width && width < 210 ? { compact: true } : { whole: Math.abs(minor) >= 1_000_000 });
}

function NoAccounts() {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  return (
    <WidgetEmpty
      icon="wallet"
      title="No accounts yet"
      hint="Add an account in Finance to see your money here."
      action={
        !preview && (
          <Button size="sm" onClick={() => navigate("/finance")}>
            Open Finance
          </Button>
        )
      }
    />
  );
}

function AccountSelect({ widget, dash, all }: WidgetProps & { all: string }) {
  const state = useFinanceState();
  return (
    <SettingSelect
      label="Account"
      value={strConf(widget.config, "accountId")}
      onChange={(v) => dash.patchWidget(widget.id, { accountId: v })}
      options={[{ value: "", label: all }, ...(state.data?.accounts ?? []).filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name, group: ACCOUNT_TYPE_LABELS[a.type] ?? "Accounts" }))]}
    />
  );
}

/* ------------------------------------------------------------- Balance */

export function BalanceWidget({ widget }: WidgetProps) {
  const { f, state, summary, base } = useFigures();
  const accountId = strConf(widget.config, "accountId");
  const acct = accountId ? state?.accounts.find((a) => a.id === accountId) : undefined;
  const label = useWidgetTitle(strConf(widget.config, "label") || (acct ? acct.name : "Net worth"));
  const money = useMoney(base);
  const showOther = boolConf(widget.config, "converted", true);
  if (!state || !summary || !f) return <WidgetSkeleton rows={2} />;
  if (!state.accounts.length) return <NoAccounts />;
  if (accountId && !acct) return <WidgetEmpty icon="wallet" title="Account not found" hint="It may have been deleted. Pick another in settings." />;
  const value = acct ? (summary.balances.find((b) => b.accountId === acct.id)?.balance ?? acct.openingBalance) : f.netWorth;
  const cur = acct?.currency ?? base;
  const others = showOther && !acct ? f.alsoIn(f.netWorth).map((v) => `≈ ${formatMoney(v.value, v.currency, { compact: true })}`) : [];
  const live = state.accounts.filter((a) => !a.archived).length;
  const foot = acct ? `${ACCOUNT_TYPE_LABELS[acct.type] ?? "Account"} · ${acct.currency}` : [`${live} account${live === 1 ? "" : "s"}`, ...others].join(" · ");
  return <WidgetStat label={label} value={money(value, cur)} foot={foot} />;
}

export function BalanceConfig(props: WidgetProps) {
  const { widget, dash } = props;
  return (
    <>
      <AccountSelect {...props} all="Net worth (all accounts)" />
      {!strConf(widget.config, "accountId") && <SettingToggle label="Show other currencies" checked={boolConf(widget.config, "converted", true)} onChange={(v) => dash.patchWidget(widget.id, { converted: v })} />}
    </>
  );
}

/* ------------------------------------------------------------ Spending */

const METRICS = ["spending", "income", "net"] as const;
const PERIODS = ["this", "last"] as const;
const METRIC_LABEL = { spending: "Spending", income: "Income", net: "Saved" } as const;

export function SpendingWidget({ widget }: WidgetProps) {
  const { f, summary, rates, base, month } = useFigures();
  const metric = oneOf(widget.config, "metric", METRICS);
  const period = oneOf(widget.config, "period", PERIODS);
  const showBudget = boolConf(widget.config, "budget", true);
  const showSpark = boolConf(widget.config, "chart", false);
  const m = period === "last" ? shiftMonth(month, -1) : month;
  const label = useWidgetTitle(`${METRIC_LABEL[metric]} · ${monthLabel(m).split(" ")[0]}`);
  const money = useMoney(base);
  const { height } = useWidgetSize();
  const rows = useMemo(() => (summary ? monthly(summary, base, rates, month, 6) : []), [summary, base, rates, month]);
  if (!f || !summary) return <WidgetSkeleton rows={2} />;
  const idx = period === "last" ? 4 : 5;
  const now = rows[idx]?.[metric] ?? 0;
  const prev = rows[idx - 1]?.[metric] ?? 0;
  const delta = pctDelta(now, prev) ?? null;
  const good = delta ? (metric === "spending" ? delta.startsWith("-") : !delta.startsWith("-")) : undefined;
  const budget = showBudget && metric === "spending" && period === "this" && f.budgetTotal > 0;
  const left = f.budgetTotal - f.budgetSpent;
  return (
    <WidgetStat label={label} value={money(now)} delta={delta} good={good} foot={budget ? `${formatMoney(Math.abs(left), base, { compact: true })} ${left >= 0 ? "left" : "over"}` : delta ? "vs last month" : undefined}>
      {budget && height > 120 && (
        <div className="fw-budgetbar" role="meter" aria-valuemin={0} aria-valuemax={f.budgetTotal} aria-valuenow={f.budgetSpent} aria-label="Budget used">
          <span className={f.budgetSpent > f.budgetTotal ? "is-over" : undefined} style={{ width: `${Math.min(100, (f.budgetSpent / f.budgetTotal) * 100)}%` }} />
        </div>
      )}
      {showSpark && height > 150 && <WidgetSparkline values={rows.slice(0, idx + 1).map((r) => r[metric])} />}
    </WidgetStat>
  );
}

export function SpendingConfig({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const metric = oneOf(widget.config, "metric", METRICS);
  return (
    <>
      <SettingSegmented label="Show" value={metric} onChange={(v) => set({ metric: v })} options={METRICS.map((v) => ({ value: v, label: METRIC_LABEL[v] }))} />
      <SettingSegmented label="Month" value={oneOf(widget.config, "period", PERIODS)} onChange={(v) => set({ period: v })} options={[{ value: "this", label: "This month" }, { value: "last", label: "Last month" }]} />
      {metric === "spending" && <SettingToggle label="Budget left" hint="When you have budgets for this month." checked={boolConf(widget.config, "budget", true)} onChange={(v) => set({ budget: v })} />}
      <SettingToggle label="Six-month line" checked={boolConf(widget.config, "chart", false)} onChange={(v) => set({ chart: v })} />
    </>
  );
}

/* ----------------------------------------------------------- Net worth */

export function NetWorthWidget({ widget }: WidgetProps) {
  const months = numConf(widget.config, "months", 12, 3, 24);
  const { f, state, summary, rates, base, month } = useFigures(months);
  const label = useWidgetTitle("Net worth");
  const money = useMoney(base);
  const history = useMemo(() => {
    if (!f || !summary) return [];
    // Walk back from today's figure, undoing each month's income and spending.
    const rows = monthly(summary, base, rates, month, months);
    const out: number[] = [];
    let v = f.netWorth;
    for (let i = rows.length - 1; i >= 0; i--) {
      out.unshift(v);
      v -= rows[i]!.net;
    }
    out.unshift(v);
    return out;
  }, [f, summary, base, rates, month, months]);
  if (!state || !f || !summary) return <WidgetSkeleton rows={2} />;
  if (!state.accounts.length) return <NoAccounts />;
  const start = history[0] ?? 0;
  const change = f.netWorth - start;
  const pct = start ? Math.round((change / Math.abs(start)) * 100) : null;
  const delta = change ? `${change > 0 ? "+" : "−"}${formatMoney(Math.abs(change), base, { compact: true })}${pct !== null ? ` (${pct > 0 ? "+" : ""}${pct}%)` : ""}` : null;
  return (
    <WidgetStat label={label} value={money(f.netWorth)} delta={delta} good={change ? change > 0 : undefined} foot={`${months} months`}>
      <WidgetSparkline values={history} />
    </WidgetStat>
  );
}

export function NetWorthConfig({ widget, dash }: WidgetProps) {
  return <SettingSegmented label="Period" value={String(numConf(widget.config, "months", 12, 3, 24))} onChange={(v) => dash.patchWidget(widget.id, { months: Number(v) })} options={[{ value: "6", label: "6 months" }, { value: "12", label: "1 year" }, { value: "24", label: "2 years" }]} />;
}

/* ------------------------------------------------------------- Budgets */

export function BudgetsWidget({ widget }: WidgetProps) {
  const { f, base } = useFigures();
  const sort = oneOf(widget.config, "sort", ["used", "name", "left"] as const);
  const limit = numConf(widget.config, "limit", 0, 0, 30);
  const fit = useFitRows(44, 36, f?.budgeted.length ?? 0, { fallback: 4 });
  const money = useMoney(base);
  const { width } = useWidgetSize();
  if (!f) return <WidgetSkeleton />;
  if (!f.budgeted.length) return <WidgetEmpty icon="flag" title="No budgets yet" hint="Set monthly budgets on your categories in Finance." />;
  const all = f.budgeted
    .map(({ c, budget }) => ({ c, budget: budget!, spent: f.spendRows.find((r) => r.id === c.id)?.amount ?? 0 }))
    .sort((a, b) => (sort === "name" ? a.c.name.localeCompare(b.c.name) : sort === "left" ? a.budget - a.spent - (b.budget - b.spent) : b.spent / b.budget - a.spent / a.budget));
  const rows = all.slice(0, Math.min(fit, limit || Infinity));
  const over = all.filter((r) => r.spent > r.budget).length;
  return (
    <>
      <WidgetHeader title="Budgets" to="/finance/budgets" meta={over ? `${over} over` : `${money(Math.max(0, f.budgetTotal - f.budgetSpent))} left`} />
      <div className="wg-rows">
        {rows.map((r) => {
          const pct = Math.min(100, (r.spent / r.budget) * 100);
          return (
            <div key={r.c.id} className="fw-meter">
              <div className="fw-meter__top">
                <span className="wg-row__main">{r.c.name}</span>
                <span className="wg-row__sub">
                  {width && width < 280 ? (
                    `${Math.round((r.spent / r.budget) * 100)}%`
                  ) : (
                    <>
                      {money(r.spent)} <span className="fw-faint">/ {money(r.budget)}</span>
                    </>
                  )}
                </span>
              </div>
              <div className="fw-budgetbar fw-budgetbar--thin">
                <span className={r.spent > r.budget ? "is-over" : pct > 85 ? "is-near" : undefined} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
        {all.length > rows.length && <span className="wg-more">+{all.length - rows.length} more</span>}
      </div>
    </>
  );
}

export function BudgetsConfig({ widget, dash }: WidgetProps) {
  return (
    <>
      <SettingSegmented label="Order" value={oneOf(widget.config, "sort", ["used", "name", "left"] as const)} onChange={(v) => dash.patchWidget(widget.id, { sort: v })} options={[{ value: "used", label: "Most used" }, { value: "left", label: "Least left" }, { value: "name", label: "Name" }]} />
      <SettingSelect label="Show" value={String(numConf(widget.config, "limit", 0, 0, 30))} onChange={(v) => dash.patchWidget(widget.id, { limit: Number(v) })} options={[{ value: "0", label: "As many as fit" }, ...[3, 5, 8, 12].map((n) => ({ value: String(n), label: `Up to ${n}` }))]} />
    </>
  );
}

/* ---------------------------------------------------------- Categories */

export function CategoriesWidget({ widget }: WidgetProps) {
  const { f, base, month } = useFigures();
  const fit = useFitRows(36, 36, f?.spendRows.length ?? 0, { fallback: 5 });
  const money = useMoney(base);
  const showPct = boolConf(widget.config, "percent", false);
  if (!f) return <WidgetSkeleton />;
  if (!f.spendRows.length) return <WidgetEmpty icon="arrow-down" title="Nothing spent yet" hint={`No spending in ${monthLabel(month, "long")}.`} />;
  const max = f.spendRows[0]!.amount || 1;
  const rows = f.spendRows.slice(0, fit);
  return (
    <>
      <WidgetHeader title={`Where it went · ${monthLabel(month).split(" ")[0]}`} to="/finance" meta={money(f.spending)} />
      <div className="wg-rows">
        {rows.map((r) => (
          <div key={r.id} className="fw-cat">
            <div className="fw-cat__top">
              <span className="wg-row__main">{r.name}</span>
              <span className="wg-row__sub">{showPct && f.spending ? `${Math.round((r.amount / f.spending) * 100)}%` : money(r.amount)}</span>
            </div>
            <div className="fw-cat__bar" style={{ width: `${(r.amount / max) * 100}%` }} />
          </div>
        ))}
        {f.spendRows.length > rows.length && <span className="wg-more">+{f.spendRows.length - rows.length} more</span>}
      </div>
    </>
  );
}

export function CategoriesConfig({ widget, dash }: WidgetProps) {
  return <SettingSegmented label="Figures" value={boolConf(widget.config, "percent", false) ? "pct" : "amount"} onChange={(v) => dash.patchWidget(widget.id, { percent: v === "pct" })} options={[{ value: "amount", label: "Amounts" }, { value: "pct", label: "Share" }]} />;
}

/* -------------------------------------------------------------- Recent */

const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });

export function RecentWidget({ widget }: WidgetProps) {
  const fit = useFitCount(32, 36, { fallback: 6 });
  const limit = numConf(widget.config, "limit", 0, 0, 30);
  const showDate = boolConf(widget.config, "dates", true);
  const flow = oneOf(widget.config, "flow", ["all", "out", "in"] as const);
  const accountId = strConf(widget.config, "accountId");
  const state = useFinanceState();
  // Ask for a few extra so filtering money in or out still fills the box.
  const tx = useTransactions({ limit: Math.min(50, Math.max(fit, limit) * (flow === "all" ? 1 : 3)), account: accountId || undefined });
  const accounts = useMemo(() => new Map(state.data?.accounts.map((a) => [a.id, a])), [state.data]);
  const { width } = useWidgetSize();
  if (!tx.data || !state.data) return <WidgetSkeleton />;
  if (!state.data.accounts.length) return <NoAccounts />;
  const items = tx.data.items.filter((t) => flow === "all" || (flow === "out" ? t.amount < 0 : t.amount > 0)).slice(0, Math.min(fit, limit || Infinity));
  const acct = accountId ? accounts.get(accountId) : undefined;
  return (
    <>
      <WidgetHeader title={acct ? acct.name : "Recent transactions"} to="/finance/transactions" />
      {items.length === 0 ? (
        <WidgetEmpty icon="list" title="No transactions" hint="New transactions show up here." />
      ) : (
        <div className="wg-rows">
          {items.map((t) => (
            <div key={t.id} className="wg-row">
              {showDate && width > 260 && <span className="wg-row__sub fw-date">{fmtDate(t.date)}</span>}
              <span className="wg-row__main">{t.payee || "Untitled"}</span>
              <Amount value={t.amount} currency={accounts.get(t.accountId)?.currency ?? "GBP"} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function RecentConfig(props: WidgetProps) {
  const { widget, dash } = props;
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  return (
    <>
      <AccountSelect {...props} all="All accounts" />
      <SettingSegmented label="Show" value={oneOf(widget.config, "flow", ["all", "out", "in"] as const)} onChange={(v) => set({ flow: v })} options={[{ value: "all", label: "All" }, { value: "out", label: "Money out" }, { value: "in", label: "Money in" }]} />
      <SettingSelect label="Rows" value={String(numConf(widget.config, "limit", 0, 0, 30))} onChange={(v) => set({ limit: Number(v) })} options={[{ value: "0", label: "As many as fit" }, ...[3, 5, 8, 12].map((n) => ({ value: String(n), label: `Up to ${n}` }))]} />
      <SettingToggle label="Dates" hint="Shown when the widget is wide enough." checked={boolConf(widget.config, "dates", true)} onChange={(v) => set({ dates: v })} />
    </>
  );
}

/* ------------------------------------------------------------ Upcoming */

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function dueLabel(date: string, today: string): string {
  const days = Math.round((new Date(`${date}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return new Date(`${date}T00:00:00`).toLocaleDateString(dateLocale(), { weekday: "short" });
  return fmtDate(date);
}

export function UpcomingWidget({ widget }: WidgetProps) {
  const days = numConf(widget.config, "days", 14, 1, 90);
  const showTotal = boolConf(widget.config, "total", true);
  const q = useRecurring();
  const state = useFinanceState();
  const { prefs } = useFinancePrefs();
  const rates = useRates(state.data, prefs.baseCurrency);
  const today = localToday();
  const due = useMemo(() => {
    const end = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    return (q.data ?? [])
      .filter((r) => r.active && r.status !== "dismissed")
      .flatMap((r) => chargesBetween(r, today, end).map((date) => ({ r, date })))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [q.data, days, today]);
  const fit = useFitRows(32, 36, due.length, { fallback: 6 });
  if (q.isPending) return <WidgetSkeleton />;
  const base = prefs.baseCurrency;
  const total = due.reduce((s, d) => s + (d.r.currency === base ? -d.r.amount : rates.data ? (convertMinor(-d.r.amount, d.r.currency, base, rates.data.rates) ?? 0) : 0), 0);
  const rows = due.slice(0, fit);
  return (
    <>
      <WidgetHeader title={`Next ${days === 7 ? "week" : days === 30 ? "30 days" : `${days} days`}`} to="/finance/recurring" meta={showTotal && due.length ? formatMoney(total, base) : undefined} />
      {rows.length === 0 ? (
        <WidgetEmpty icon="repeat" title="Nothing due" hint="Regular payments Finance spots in your transactions show up here." />
      ) : (
        <div className="wg-rows">
          {rows.map(({ r, date }) => (
            <div key={`${r.key}${date}`} className="wg-row">
              <span className="wg-row__sub fw-date">{dueLabel(date, today)}</span>
              <span className="wg-row__main">{r.name}</span>
              <span className="fin-amount">{formatMoney(-r.amount, r.currency)}</span>
            </div>
          ))}
          {due.length > rows.length && <span className="wg-more">+{due.length - rows.length} more</span>}
        </div>
      )}
    </>
  );
}

export function UpcomingConfig({ widget, dash }: WidgetProps) {
  return (
    <>
      <SettingSegmented label="Look ahead" value={String(numConf(widget.config, "days", 14, 1, 90))} onChange={(v) => dash.patchWidget(widget.id, { days: Number(v) })} options={[{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }]} />
      <SettingToggle label="Total" checked={boolConf(widget.config, "total", true)} onChange={(v) => dash.patchWidget(widget.id, { total: v })} />
    </>
  );
}

/* --------------------------------------------------------------- Trend */

export function TrendWidget({ widget }: WidgetProps) {
  const months = numConf(widget.config, "months", 6, 3, 12);
  const metric = oneOf(widget.config, "metric", ["spending", "income", "net"] as const);
  const { summary, rates, base, month } = useFigures(months);
  const { height } = useWidgetSize();
  const shown = useWidgetTitle("x") !== null;
  const rows = useMemo(() => (summary ? monthly(summary, base, rates, month, months) : []), [summary, base, rates, month, months]);
  if (!summary) return <WidgetSkeleton />;
  const avg = rows.length ? rows.reduce((s, r) => s + r[metric], 0) / rows.length : 0;
  const chartH = Math.max(80, (height || 220) - (shown ? 36 : 0) - 12);
  return (
    <>
      <WidgetHeader title={`${METRIC_LABEL[metric]} by month`} to="/finance" meta={`avg ${formatMoney(avg, base, { compact: true })}`} />
      <div className="fw-chart">
        <BarChart
          label={`${METRIC_LABEL[metric]} by month`}
          height={chartH}
          bars={rows.map((t) => ({ key: t.month, label: monthLabel(t.month).split(" ")[0]!.slice(0, months > 8 ? 1 : 3), value: Math.max(0, t[metric]), highlight: t.month === month }))}
          format={(v) => formatMoney(v, base)}
          formatTick={(v) => formatMoney(v, base, { compact: true })}
        />
      </div>
    </>
  );
}

export function TrendConfig({ widget, dash }: WidgetProps) {
  return (
    <>
      <SettingSegmented label="Show" value={oneOf(widget.config, "metric", METRICS)} onChange={(v) => dash.patchWidget(widget.id, { metric: v })} options={METRICS.map((v) => ({ value: v, label: METRIC_LABEL[v] }))} />
      <SettingSegmented label="Months" value={String(numConf(widget.config, "months", 6, 3, 12))} onChange={(v) => dash.patchWidget(widget.id, { months: Number(v) })} options={["3", "6", "12"]} />
    </>
  );
}
