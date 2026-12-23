import { z } from "zod";
import { ApiError, defineOp, flag, forUser, page, rowsWhere, trash, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { formatMoney, parseMoney } from "../shared/money";
import type { RecurringPayment } from "../shared/recurring";
import { ACCOUNT_TYPES, type Account, type Category, type FinanceState, type Iou, type Summary, type Transaction } from "../shared/types";

/*
 * Finance for API tokens, through the module's own routes. Money goes out as
 * { minor, currency, display } and comes in as `amount` (a decimal string,
 * "12.50" or "-12.50") or `minor` (integer minor units), in the account's
 * currency. Not offered: setup, CSV import, AI categories, rules and transfer
 * linking.
 */

const T = { accounts: "finance_accounts", categories: "finance_categories", tx: "finance_transactions", budgets: "finance_budgets", rules: "finance_rules", ious: "finance_ious" } as const;
const DATE = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const ID = z.string().min(1).max(64).regex(/^[\w-]+$/, "That id isn't valid");
const CURRENCY = z.string().regex(/^[A-Z]{3}$/);
const AMOUNT = z.string().trim().max(40).regex(/^[-+(]?[\d.,]+\)?$/, "A number like 12.50 or -12.50");
const MINOR = z.number().int().safe();
const MONEY_HELP = "amount is a decimal string (\"12.50\"; negative for money out) or minor is integer minor units (cents).";

const money = (minor: number, currency: string) => ({ minor, currency, display: formatMoney(minor, currency) });

function toMinor(i: { amount?: string; minor?: number }, currency: string, required: true): number;
function toMinor(i: { amount?: string; minor?: number }, currency: string, required?: false): number | undefined;
function toMinor(i: { amount?: string; minor?: number }, currency: string, required = false): number | undefined {
  if (i.minor !== undefined) return i.minor;
  if (i.amount !== undefined) {
    const v = parseMoney(i.amount, currency);
    if (v === null || !Number.isSafeInteger(v)) throw new ApiError("invalid", `"${i.amount}" isn't an amount`);
    return v;
  }
  if (required) throw new ApiError("invalid", "Give amount or minor");
  return undefined;
}

const state = (call: ApiCall) => call.module<FinanceState>("GET", "/state");
const strip = <O extends Record<string, unknown>>(o: O) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<O>;

async function baseCurrency(call: ApiCall): Promise<string> {
  try {
    const row = (await call.ctx.db.selectFrom("user_settings").select("data").where("user_id", "=", call.userId).executeTakeFirst()) as { data: string } | undefined;
    const b = row ? JSON.parse(row.data)?.modules?.finance?.baseCurrency : undefined;
    if (typeof b === "string" && CURRENCY.safeParse(b).success) return b;
  } catch {}
  return "GBP";
}

const accountOf = (s: FinanceState, id: string) => {
  const a = s.accounts.find((x) => x.id === id);
  if (!a) throw new ApiError("not_found", "That account doesn't exist");
  return a;
};
const checkCategory = (s: FinanceState, id: string | null | undefined) => {
  if (id && !s.categories.some((c) => c.id === id)) throw new ApiError("not_found", "That category doesn't exist");
};

async function txRow(call: ApiCall, id: string): Promise<Transaction> {
  const r: any = await forUser(call.ctx.db, call.userId).selectFrom(T.tx).selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new ApiError("not_found", "That transaction doesn't exist");
  return { id: r.id, accountId: r.account_id, date: r.date, amount: Number(r.amount), payee: r.payee, notes: r.notes, categoryId: r.category_id ?? null, transferId: r.transfer_id ?? null, transferAccountId: null, iouId: r.iou_id ?? null, source: r.source };
}

function txOut(t: Transaction, s: FinanceState) {
  const a = s.accounts.find((x) => x.id === t.accountId);
  const cur = a?.currency ?? "GBP";
  return {
    id: t.id,
    date: t.date,
    amount: money(t.amount, cur),
    payee: t.payee,
    notes: t.notes,
    account: { id: t.accountId, name: a?.name ?? "" },
    category: t.categoryId ? { id: t.categoryId, name: s.categories.find((c) => c.id === t.categoryId)?.name ?? "" } : null,
    transfer: t.transferId ? { accountId: t.transferAccountId } : null,
    iouId: t.iouId,
    source: t.source,
    url: `/finance/transactions?account=${t.accountId}`,
  };
}

const accountOut = (a: Account, balance?: number) => ({ id: a.id, name: a.name, type: a.type, currency: a.currency, archived: a.archived, openingBalance: money(a.openingBalance, a.currency), ...(balance !== undefined ? { balance: money(balance, a.currency) } : {}) });
const categoryOut = (c: Category) => ({ id: c.id, name: c.name, kind: c.kind, group: c.group, archived: c.archived });
const iouOut = (o: Iou) => ({ id: o.id, person: o.person, direction: o.direction, amount: money(o.amount, o.currency), date: o.date, note: o.note, settledAt: o.settledAt, open: !o.settledAt, url: "/finance/ious" });

const moneyIn = { amount: AMOUNT.optional(), minor: MINOR.optional() };

export const financeApi: ApiOperation[] = [
  defineOp({
    id: "finance.get_overview",
    app: "finance",
    access: "read",
    method: "GET",
    path: "/finance",
    title: "Finance overview",
    description: "Accounts with their balances, categories and the base currency. Start here for account and category ids.",
    input: z.object({ archived: flag.optional() }),
    async run(i, call) {
      const [s, sum, base] = await Promise.all([state(call), call.module<Summary>("GET", `/summary?months=1&month=${call.today.slice(0, 7)}`), baseCurrency(call)]);
      const bal = new Map(sum.balances.map((b) => [b.accountId, b.balance]));
      return {
        baseCurrency: base,
        accounts: s.accounts.filter((a) => i.archived || !a.archived).map((a) => accountOut(a, bal.get(a.id) ?? a.openingBalance)),
        categories: s.categories.filter((c) => i.archived || !c.archived).map(categoryOut),
      };
    },
  }),

  /* ---- transactions */
  defineOp({
    id: "finance.list_transactions",
    app: "finance",
    access: "read",
    method: "GET",
    path: "/finance/transactions",
    title: "List transactions",
    description: "Transactions, newest first. accountId and categoryId narrow them (categoryId 'none' for uncategorised); from and to are YYYY-MM-DD; q searches payees and notes.",
    input: page.extend({ accountId: ID.optional(), categoryId: z.union([ID, z.literal("none")]).optional(), from: DATE.optional(), to: DATE.optional(), q: z.string().trim().max(100).optional() }),
    async run(i, call) {
      const p = new URLSearchParams();
      if (i.accountId) p.set("account", i.accountId);
      if (i.categoryId) p.set("category", i.categoryId);
      if (i.from) p.set("from", i.from);
      if (i.to) p.set("to", i.to);
      if (i.q) p.set("q", i.q);
      p.set("limit", String(i.limit));
      p.set("offset", String(i.offset));
      const [s, r] = await Promise.all([state(call), call.module<{ items: Transaction[]; total: number }>("GET", `/transactions?${p}`)]);
      return { items: r.items.map((t) => txOut(t, s)), total: r.total, nextOffset: i.offset + r.items.length < r.total ? i.offset + r.items.length : null };
    },
  }),
  defineOp({
    id: "finance.create_transaction",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/transactions",
    title: "Add a transaction",
    description: `Records money in or out of an account. ${MONEY_HELP} date defaults to today. Without a categoryId the person's payee rules pick one.`,
    input: z.object({ accountId: ID, date: DATE.optional(), payee: z.string().trim().max(300), notes: z.string().max(2000).optional(), categoryId: ID.nullable().optional(), ...moneyIn }),
    async run(i, call) {
      const s = await state(call);
      const a = accountOf(s, i.accountId);
      checkCategory(s, i.categoryId);
      const { id } = await call.module<{ id: string }>("POST", "/transactions", strip({ accountId: a.id, date: i.date ?? call.today, amount: toMinor(i, a.currency, true), payee: i.payee, notes: i.notes, categoryId: i.categoryId }));
      return txOut(await txRow(call, id), s);
    },
    summary: (_i, o) => `Added ${o.amount.display} "${o.payee}" to ${o.account.name}`,
  }),
  defineOp({
    id: "finance.update_transaction",
    app: "finance",
    access: "write",
    method: "PATCH",
    path: "/finance/transactions/{id}",
    title: "Update a transaction",
    description: `Changes the fields given. ${MONEY_HELP} The amount is in the (new) account's currency. A transfer's two halves keep the same date and payee.`,
    input: z.object({ id: ID, accountId: ID.optional(), date: DATE.optional(), payee: z.string().trim().max(300).optional(), notes: z.string().max(2000).optional(), categoryId: ID.nullable().optional(), ...moneyIn }),
    async run(i, call) {
      const [s, cur] = await Promise.all([state(call), txRow(call, i.id)]);
      const a = accountOf(s, i.accountId ?? cur.accountId);
      checkCategory(s, i.categoryId);
      await call.module("PATCH", `/transactions/${i.id}`, strip({ accountId: i.accountId, date: i.date, payee: i.payee, notes: i.notes, categoryId: i.categoryId, amount: toMinor(i, a.currency) }));
      return txOut(await txRow(call, i.id), s);
    },
    summary: (_i, o) => `Updated "${o.payee}"`,
  }),
  defineOp({
    id: "finance.delete_transaction",
    app: "finance",
    access: "delete",
    method: "DELETE",
    path: "/finance/transactions/{id}",
    title: "Delete a transaction",
    description: "Moves a transaction to Trash; deleting either half of a transfer deletes both.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const cur = await txRow(call, i.id);
      await call.module("DELETE", `/transactions/${i.id}`);
      return { deleted: true, payee: cur.payee };
    },
    summary: (_i, o) => `Deleted "${o.payee}"`,
  }),
  defineOp({
    id: "finance.categorise",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/transactions/categorise",
    title: "Categorise transactions",
    description: "Sets one category on many transactions (null clears it). Transfers are skipped.",
    input: z.object({ ids: z.array(ID).min(1).max(1000), categoryId: ID.nullable() }),
    async run(i, call) {
      checkCategory(await state(call), i.categoryId);
      await call.module("POST", "/transactions/categorise", i);
      return { updated: i.ids.length };
    },
    summary: (i) => `Categorised ${i.ids.length} transaction${i.ids.length === 1 ? "" : "s"}`,
  }),

  /* ---- accounts */
  defineOp({
    id: "finance.create_account",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/accounts",
    title: "Add an account",
    description: `An account: type is ${ACCOUNT_TYPES.join(", ")}; currency a 3-letter code. The opening balance (${MONEY_HELP.replace("amount is", "amount, ")}) defaults to 0.`,
    input: z.object({ name: z.string().trim().min(1).max(100), type: z.enum(ACCOUNT_TYPES), currency: CURRENCY, ...moneyIn }),
    async run(i, call) {
      const { id } = await call.module<{ id: string }>("POST", "/accounts", { name: i.name, type: i.type, currency: i.currency, openingBalance: toMinor(i, i.currency) ?? 0 });
      return accountOut(accountOf(await state(call), id));
    },
    summary: (_i, o) => `Added account "${o.name}"`,
  }),
  defineOp({
    id: "finance.update_account",
    app: "finance",
    access: "write",
    method: "PATCH",
    path: "/finance/accounts/{id}",
    title: "Update an account",
    description: `Renames an account, changes its type or opening balance, or archives it. ${MONEY_HELP}`,
    input: z.object({ id: ID, name: z.string().trim().min(1).max(100).optional(), type: z.enum(ACCOUNT_TYPES).optional(), archived: z.boolean().optional(), ...moneyIn }),
    async run(i, call) {
      const a = accountOf(await state(call), i.id);
      await call.module("PATCH", `/accounts/${i.id}`, strip({ name: i.name, type: i.type, archived: i.archived, openingBalance: toMinor(i, a.currency) }));
      return accountOut(accountOf(await state(call), i.id));
    },
    summary: (_i, o) => `Updated account "${o.name}"`,
  }),
  defineOp({
    id: "finance.delete_account",
    app: "finance",
    access: "delete",
    method: "DELETE",
    path: "/finance/accounts/{id}",
    title: "Delete an account",
    description: "Moves an account and all its transactions to Trash (the other half of a transfer becomes a plain transaction). Archiving keeps them instead.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const a = accountOf(await state(call), i.id);
      await call.module("DELETE", `/accounts/${i.id}`);
      return { deleted: true, name: a.name };
    },
    summary: (_i, o) => `Deleted account "${o.name}"`,
  }),

  /* ---- categories */
  defineOp({
    id: "finance.create_category",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/categories",
    title: "Add a category",
    description: "A spending (expense) or income category, in a group (\"Bills\", \"Food\").",
    input: z.object({ name: z.string().trim().min(1).max(100), kind: z.enum(["expense", "income"]), group: z.string().trim().max(100).default("Other") }),
    async run(i, call) {
      const { id } = await call.module<{ id: string }>("POST", "/categories", i);
      return categoryOut((await state(call)).categories.find((c) => c.id === id)!);
    },
    summary: (_i, o) => `Added category "${o.name}"`,
  }),
  defineOp({
    id: "finance.update_category",
    app: "finance",
    access: "write",
    method: "PATCH",
    path: "/finance/categories/{id}",
    title: "Update a category",
    description: "Renames, regroups or archives a category.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(100).optional(), kind: z.enum(["expense", "income"]).optional(), group: z.string().trim().max(100).optional(), archived: z.boolean().optional() }),
    async run(i, call) {
      checkCategory(await state(call), i.id);
      const { id, ...patch } = i;
      await call.module("PATCH", `/categories/${id}`, strip(patch));
      return categoryOut((await state(call)).categories.find((c) => c.id === id)!);
    },
    summary: (_i, o) => `Updated category "${o.name}"`,
  }),
  defineOp({
    id: "finance.delete_category",
    app: "finance",
    access: "delete",
    method: "DELETE",
    path: "/finance/categories/{id}",
    title: "Delete a category",
    description: "Moves a category, its budgets and rules to Trash; its transactions become uncategorised until it's restored.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const s = await state(call);
      const c = s.categories.find((x) => x.id === i.id);
      if (!c) throw new ApiError("not_found", "That category doesn't exist");
      const db = call.ctx.db;
      // The app's own route doesn't keep a copy; this does, with the links, so Undo puts them back.
      trash({
        module: "finance",
        kind: "category",
        title: c.name,
        rows: {
          [T.categories]: await rowsWhere(db, call.userId, T.categories, "id", [i.id]),
          [T.budgets]: await rowsWhere(db, call.userId, T.budgets, "category_id", [i.id]),
          [T.rules]: await rowsWhere(db, call.userId, T.rules, "category_id", [i.id]),
          [T.tx]: await rowsWhere(db, call.userId, T.tx, "category_id", [i.id]),
        },
      });
      await call.module("DELETE", `/categories/${i.id}`);
      return { deleted: true, name: c.name };
    },
    summary: (_i, o) => `Deleted category "${o.name}"`,
  }),

  /* ---- IOUs */
  defineOp({
    id: "finance.list_ious",
    app: "finance",
    access: "read",
    method: "GET",
    path: "/finance/ious",
    title: "List IOUs",
    description: "Money owed to you (owed_to_me) or by you (i_owe). open narrows to unsettled ones.",
    input: z.object({ open: flag.optional() }),
    async run(i, call) {
      return { items: (await state(call)).ious.filter((o) => i.open === undefined || !o.settledAt === i.open).map(iouOut) };
    },
  }),
  defineOp({
    id: "finance.create_iou",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/ious",
    title: "Add an IOU",
    description: `Records money lent (owed_to_me) or borrowed (i_owe). ${MONEY_HELP.replace("; negative for money out", "")} With accountId, the money leaving or arriving is recorded in that account too.`,
    input: z.object({ person: z.string().trim().min(1).max(100), direction: z.enum(["owed_to_me", "i_owe"]), currency: CURRENCY, date: DATE.optional(), note: z.string().max(500).optional(), accountId: ID.optional(), ...moneyIn }),
    async run(i, call) {
      const s = await state(call);
      if (i.accountId) accountOf(s, i.accountId);
      const minor = Math.abs(toMinor(i, i.currency, true));
      if (!minor) throw new ApiError("invalid", "The amount must be more than 0");
      const { id } = await call.module<{ id: string }>("POST", "/ious", strip({ person: i.person, direction: i.direction, amount: minor, currency: i.currency, date: i.date ?? call.today, note: i.note, accountId: i.accountId }));
      return iouOut((await state(call)).ious.find((o) => o.id === id)!);
    },
    summary: (_i, o) => `Added IOU with ${o.person} (${o.amount.display})`,
  }),
  defineOp({
    id: "finance.update_iou",
    app: "finance",
    access: "write",
    method: "PATCH",
    path: "/finance/ious/{id}",
    title: "Update an IOU",
    description: `Changes the fields given. ${MONEY_HELP.replace("; negative for money out", "")}`,
    input: z.object({ id: ID, person: z.string().trim().min(1).max(100).optional(), direction: z.enum(["owed_to_me", "i_owe"]).optional(), currency: CURRENCY.optional(), date: DATE.optional(), note: z.string().max(500).optional(), ...moneyIn }),
    async run(i, call) {
      const cur = (await state(call)).ious.find((o) => o.id === i.id);
      if (!cur) throw new ApiError("not_found", "That IOU doesn't exist");
      const m = toMinor(i, i.currency ?? cur.currency);
      if (m !== undefined && !Math.abs(m)) throw new ApiError("invalid", "The amount must be more than 0");
      await call.module("PATCH", `/ious/${i.id}`, strip({ person: i.person, direction: i.direction, currency: i.currency, date: i.date, note: i.note, amount: m === undefined ? undefined : Math.abs(m) }));
      return iouOut((await state(call)).ious.find((o) => o.id === i.id)!);
    },
    summary: (_i, o) => `Updated IOU with ${o.person}`,
  }),
  defineOp({
    id: "finance.settle_iou",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/ious/{id}/settle",
    title: "Settle an IOU",
    description: "Marks an IOU paid back: link the repayment (transactionId), record it in an account (accountId), or neither. date defaults to today.",
    input: z.object({ id: ID, transactionId: ID.optional(), accountId: ID.optional(), date: DATE.optional() }),
    async run(i, call) {
      const s = await state(call);
      if (!s.ious.some((o) => o.id === i.id)) throw new ApiError("not_found", "That IOU doesn't exist");
      if (i.accountId) accountOf(s, i.accountId);
      if (i.transactionId) await txRow(call, i.transactionId);
      await call.module("POST", `/ious/${i.id}/settle`, strip({ transactionId: i.transactionId, accountId: i.accountId, date: i.date ?? call.today }));
      return iouOut((await state(call)).ious.find((o) => o.id === i.id)!);
    },
    summary: (_i, o) => `Settled IOU with ${o.person}`,
  }),
  defineOp({
    id: "finance.reopen_iou",
    app: "finance",
    access: "write",
    method: "POST",
    path: "/finance/ious/{id}/reopen",
    title: "Reopen an IOU",
    description: "Marks a settled IOU as open again.",
    input: z.object({ id: ID }),
    async run(i, call) {
      if (!(await state(call)).ious.some((o) => o.id === i.id)) throw new ApiError("not_found", "That IOU doesn't exist");
      await call.module("POST", `/ious/${i.id}/reopen`, {});
      return iouOut((await state(call)).ious.find((o) => o.id === i.id)!);
    },
    summary: (_i, o) => `Reopened IOU with ${o.person}`,
  }),
  defineOp({
    id: "finance.delete_iou",
    app: "finance",
    access: "delete",
    method: "DELETE",
    path: "/finance/ious/{id}",
    title: "Delete an IOU",
    description: "Moves an IOU to Trash; its linked transactions stay, as ordinary ones.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const cur = (await state(call)).ious.find((o) => o.id === i.id);
      if (!cur) throw new ApiError("not_found", "That IOU doesn't exist");
      await call.module("DELETE", `/ious/${i.id}`);
      return { deleted: true, person: cur.person };
    },
    summary: (_i, o) => `Deleted IOU with ${o.person}`,
  }),

  /* ---- budgets, summary, recurring */
  defineOp({
    id: "finance.get_budgets",
    app: "finance",
    access: "read",
    method: "GET",
    path: "/finance/budgets",
    title: "Read budgets",
    description: "Monthly budgets per category in the base currency: month '*' is the default for every month, YYYY-MM an override.",
    input: z.object({}),
    async run(_i, call) {
      const [s, base] = await Promise.all([state(call), baseCurrency(call)]);
      return { baseCurrency: base, items: s.budgets.map((b) => ({ category: { id: b.categoryId, name: s.categories.find((c) => c.id === b.categoryId)?.name ?? "" }, month: b.month, amount: money(b.amount, base) })) };
    },
  }),
  defineOp({
    id: "finance.set_budgets",
    app: "finance",
    access: "write",
    method: "PUT",
    path: "/finance/budgets",
    title: "Set budgets",
    description: `Sets monthly budgets in the base currency: each entry is a categoryId, a month ('*' for every month or YYYY-MM) and an amount (amount or minor; both left out, or minor null, clears it). A cleared budget goes to Trash.`,
    input: z.object({ budgets: z.array(z.object({ categoryId: ID, month: z.union([MONTH, z.literal("*")]).default("*"), amount: AMOUNT.optional(), minor: MINOR.nonnegative().nullable().optional() })).min(1).max(200) }),
    async run(i, call) {
      const [s, base] = await Promise.all([state(call), baseCurrency(call)]);
      for (const b of i.budgets) checkCategory(s, b.categoryId);
      const cleared: Record<string, unknown>[] = [];
      for (const b of i.budgets) {
        const minor = b.minor === null ? null : toMinor({ amount: b.amount, minor: b.minor ?? undefined }, base) ?? null;
        if (minor !== null && minor < 0) throw new ApiError("invalid", "Budgets can't be negative");
        if (minor === null) cleared.push(...(await rowsWhere(call.ctx.db, call.userId, T.budgets, "category_id", [b.categoryId])).filter((r) => r.month === b.month));
        await call.module("PUT", "/budgets", { categoryId: b.categoryId, month: b.month, amount: minor });
      }
      if (cleared.length) trash({ module: "finance", kind: "budget", title: cleared.length === 1 ? "Budget" : `${cleared.length} budgets`, rows: { [T.budgets]: cleared } });
      return { updated: i.budgets.length };
    },
    summary: (i) => `Set ${i.budgets.length} budget${i.budgets.length === 1 ? "" : "s"}`,
  }),
  defineOp({
    id: "finance.get_summary",
    app: "finance",
    access: "read",
    method: "GET",
    path: "/finance/summary",
    title: "Monthly summary",
    description: "For a month (YYYY-MM, default this month): balances, income and spending per currency, spending per category, and the trend over the previous months (months, default 6).",
    input: z.object({ month: MONTH.optional(), months: z.coerce.number().int().min(1).max(36).default(6) }),
    async run(i, call) {
      const [s, sum] = await Promise.all([state(call), call.module<Summary>("GET", `/summary?month=${i.month ?? call.today.slice(0, 7)}&months=${i.months}`)]);
      const name = (id: string | null) => (id ? (s.categories.find((c) => c.id === id)?.name ?? "") : "Uncategorised");
      return {
        month: sum.month,
        balances: sum.balances.map((b) => {
          const a = s.accounts.find((x) => x.id === b.accountId);
          return { account: { id: b.accountId, name: a?.name ?? "" }, balance: money(b.balance, a?.currency ?? "GBP") };
        }),
        totals: sum.totals.map((t) => ({ currency: t.currency, income: money(t.income, t.currency), expense: money(t.expense, t.currency) })),
        byCategory: sum.byCategory.map((r) => ({ category: { id: r.categoryId, name: name(r.categoryId) }, amount: money(r.amount, r.currency) })),
        trend: sum.trend.map((t) => ({ month: t.month, currency: t.currency, income: money(t.income, t.currency), expense: money(t.expense, t.currency) })),
      };
    },
  }),
  defineOp({
    id: "finance.list_recurring",
    app: "finance",
    access: "read",
    method: "GET",
    path: "/finance/recurring",
    title: "Recurring payments",
    description: "Payments that repeat (subscriptions, bills), with how often, the latest amount, the cost per month and year, and the next expected charge.",
    input: z.object({}),
    async run(_i, call) {
      const r = await call.module<{ recurring: (RecurringPayment & { status?: string | null })[] }>("GET", `/recurring?today=${call.today}`);
      return {
        items: r.recurring.map((p) => ({ ...p, amount: money(p.amount, p.currency), monthly: money(p.monthly, p.currency), yearly: money(p.yearly, p.currency) })),
      };
    },
  }),
];
