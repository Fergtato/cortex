import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { useFinanceState } from "./data";

/*
 * Finance: accounts, transactions, budgets, categories and rules, CSV import.
 * Server half in ../server (typed tables, SQL summaries). Views and widgets
 * are lazy so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.FinanceSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.FinancePage })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

const widgetChunk = () => import("./widgets");
type W = typeof import("./widgets");
const L = (name: keyof W) => lazy(() => widgetChunk().then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

const widgets: WidgetDef[] = [
  { type: "finance.balance", label: "Balance", description: "Net worth or one account's balance as a single figure.", keywords: ["money", "account", "total"], icon: "wallet", defaultSize: { w: 3, h: 2 }, minSize: { w: 2, h: 1 }, preview: "live", defaultConfig: { accountId: "", label: "" }, Component: L("BalanceWidget"), ConfigForm: L("BalanceConfig") },
  { type: "finance.networth", label: "Net worth", description: "Everything you have, with a line of how it changed.", keywords: ["money", "savings", "trend", "sparkline"], icon: "wallet", defaultSize: { w: 4, h: 2 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: { months: 12 }, Component: L("NetWorthWidget"), ConfigForm: L("NetWorthConfig") },
  { type: "finance.spending", label: "Spending", description: "This or last month's spending, income or savings against the month before.", keywords: ["money", "income", "saved", "month"], icon: "arrow-down", defaultSize: { w: 3, h: 2 }, minSize: { w: 2, h: 1 }, preview: "live", defaultConfig: {}, Component: L("SpendingWidget"), ConfigForm: L("SpendingConfig") },
  { type: "finance.budgets", label: "Budgets", description: "How much of each monthly budget is used.", keywords: ["money", "limits", "categories"], icon: "flag", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: {}, Component: L("BudgetsWidget"), ConfigForm: L("BudgetsConfig") },
  { type: "finance.categories", label: "Where it went", description: "This month's spending by category.", keywords: ["money", "categories", "breakdown"], icon: "arrow-down", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: {}, Component: L("CategoriesWidget"), ConfigForm: L("CategoriesConfig") },
  { type: "finance.recent", label: "Recent transactions", description: "The latest money in and out, from all accounts or one.", keywords: ["money", "payments", "activity"], icon: "list", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "list", defaultConfig: { accountId: "" }, Component: L("RecentWidget"), ConfigForm: L("RecentConfig") },
  { type: "finance.upcoming", label: "Upcoming payments", description: "Regular payments due soon, with the total.", keywords: ["money", "bills", "subscriptions", "recurring"], icon: "repeat", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: { days: 14 }, Component: L("UpcomingWidget"), ConfigForm: L("UpcomingConfig") },
  { type: "finance.trend", label: "Monthly chart", description: "Spending, income or savings for each of the last months.", keywords: ["money", "bar chart", "history"], icon: "arrow-up-right", defaultSize: { w: 6, h: 3 }, minSize: { w: 3, h: 2 }, preview: "live", defaultConfig: { months: 6 }, Component: L("TrendWidget"), ConfigForm: L("TrendConfig") },
];

interface FinanceBackup {
  accounts?: unknown[];
  categories?: unknown[];
  transactions?: unknown[];
  budgets?: unknown[];
  rules?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const state = useFinanceState();
    const qc = useQueryClient();
    return {
      ready: state.isSuccess,
      summary: state.data ? `${state.data.accounts.length} accounts · ${state.data.categories.length} categories` : "",
      exportData: () => api<FinanceBackup>("/finance/backup"),
      importData: async (data, mode) => {
        await api("/finance/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: ["finance"] });
      },
    };
  },
  describe: (data) => {
    const d = data as FinanceBackup;
    return `${d?.accounts?.length ?? 0} accounts · ${d?.transactions?.length ?? 0} transactions`;
  },
};

export const financeModule: CortexModule = {
  id: "finance",
  places: [
    { to: "/finance/transactions", label: "Transactions" },
    { to: "/finance/accounts", label: "Accounts" },
    { to: "/finance/budgets", label: "Budgets" },
    { to: "/finance/recurring", label: "Recurring" },
    { to: "/finance/ious", label: "IOUs" },
    { to: "/finance/categories", label: "Categories and rules" },
  ],
  name: "Finance",
  icon: "wallet",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Finance"]} />),
  widgets,
  backup,
};
