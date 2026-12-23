import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/* Finance through API tokens: amounts in and out, accounts, categories, IOUs, budgets, summary. */

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string;
let other: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { finance: "write" }, allow_delete: 1 }).token;
  other = insertToken(s.dataDir, B, { scopes: { finance: "write" }, allow_delete: 1 }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
const trashTitles = async () => ((await req(s.base, "GET", "/api/trash", { cookie })).json.items as any[]).map((t) => t.title);

test("accounts, transactions and categories with money in and out", async () => {
  const acc = await call("POST", "/finance/accounts", { name: "Current", type: "current", currency: "GBP", amount: "100.00" });
  assert.equal(acc.status, 200, acc.text);
  assert.deepEqual(acc.json.openingBalance, { minor: 10000, currency: "GBP", display: acc.json.openingBalance.display });
  const yen = await call("POST", "/finance/accounts", { name: "Wallet", type: "cash", currency: "JPY", minor: 5000 });
  const food = await call("POST", "/finance/categories", { name: "Groceries", kind: "expense", group: "Food" });
  assert.equal(food.status, 200, food.text);

  const tx = await call("POST", "/finance/transactions", { accountId: acc.json.id, payee: "Corner shop", amount: "-12.50", categoryId: food.json.id });
  assert.equal(tx.status, 200, tx.text);
  assert.equal(tx.json.amount.minor, -1250);
  assert.equal(tx.json.category.name, "Groceries");
  const jp = await call("POST", "/finance/transactions", { accountId: yen.json.id, payee: "Konbini", amount: "-450" });
  assert.equal(jp.json.amount.minor, -450, "JPY has no minor digits");
  assert.equal((await call("POST", "/finance/transactions", { accountId: acc.json.id, payee: "x" })).status, 400);
  assert.equal((await call("POST", "/finance/transactions", { accountId: acc.json.id, payee: "x", amount: "lots" })).status, 400);
  assert.equal((await call("POST", "/finance/transactions", { accountId: "nope", payee: "x", minor: 1 })).status, 404);

  const ov = await call("GET", "/finance");
  assert.equal(ov.status, 200, ov.text);
  assert.equal(ov.json.baseCurrency, "GBP");
  assert.equal(ov.json.accounts.find((a: any) => a.id === acc.json.id).balance.minor, 8750);

  const list = await call("GET", `/finance/transactions?accountId=${acc.json.id}&q=corner`);
  assert.equal(list.json.total, 1);
  const upd = await call("PATCH", `/finance/transactions/${tx.json.id}`, { amount: "-13.00", notes: "Milk" });
  assert.equal(upd.json.amount.minor, -1300);
  assert.equal(upd.json.notes, "Milk");
  assert.equal((await call("POST", "/finance/transactions/categorise", { ids: [jp.json.id], categoryId: food.json.id })).status, 200);
  assert.equal((await call("GET", `/finance/transactions?categoryId=${food.json.id}`)).json.total, 2);

  const sum = await call("GET", "/finance/summary");
  assert.equal(sum.status, 200, sum.text);
  assert.ok(sum.json.byCategory.some((r: any) => r.category.name === "Groceries"));

  assert.equal((await call("PATCH", `/finance/accounts/${acc.json.id}`, { name: "Main" })).json.name, "Main");
  assert.equal((await call("PATCH", "/finance/accounts/nope", { name: "x" })).status, 404);

  // Deleting a category trashes it with its links, so Undo can put them back.
  assert.equal((await call("DELETE", `/finance/categories/${food.json.id}`)).status, 200);
  assert.ok((await trashTitles()).includes("Groceries"));
  assert.equal((await call("GET", `/finance/transactions?categoryId=none`)).json.total, 2);
  assert.equal((await call("DELETE", `/finance/transactions/${jp.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/finance/accounts/${yen.json.id}`)).status, 200);
  assert.ok((await trashTitles()).includes("Wallet"));
});

test("IOUs, budgets and recurring", async () => {
  const iou = await call("POST", "/finance/ious", { person: "Sam", direction: "owed_to_me", currency: "GBP", amount: "20" });
  assert.equal(iou.status, 200, iou.text);
  assert.equal(iou.json.amount.minor, 2000);
  assert.equal(iou.json.open, true);
  assert.equal((await call("PATCH", `/finance/ious/${iou.json.id}`, { note: "Tickets" })).json.note, "Tickets");
  assert.equal((await call("POST", `/finance/ious/${iou.json.id}/settle`, {})).json.open, false);
  assert.equal((await call("GET", "/finance/ious?open=true")).json.items.length, 0);
  assert.equal((await call("POST", `/finance/ious/${iou.json.id}/reopen`)).json.open, true);
  assert.equal((await call("DELETE", `/finance/ious/${iou.json.id}`)).status, 200);

  const cat = await call("POST", "/finance/categories", { name: "Eating out", kind: "expense" });
  assert.equal((await call("PUT", "/finance/budgets", { budgets: [{ categoryId: cat.json.id, amount: "150" }] })).status, 200);
  const b = await call("GET", "/finance/budgets");
  assert.equal(b.json.items[0].amount.minor, 15000);
  assert.equal(b.json.items[0].month, "*");
  assert.equal((await call("PUT", "/finance/budgets", { budgets: [{ categoryId: cat.json.id, minor: null }] })).status, 200);
  assert.equal((await call("GET", "/finance/budgets")).json.items.length, 0);
  assert.ok((await trashTitles()).includes("Budget"));
  assert.equal((await call("GET", "/finance/recurring")).status, 200);
});

test("isolation", async () => {
  const acc = await call("POST", "/finance/accounts", { name: "Private", type: "savings", currency: "EUR" });
  const tx = await call("POST", "/finance/transactions", { accountId: acc.json.id, payee: "Rent", minor: -100000 });
  assert.equal((await call("GET", "/finance", undefined, other)).json.accounts.length, 0);
  assert.equal((await call("POST", "/finance/transactions", { accountId: acc.json.id, payee: "x", minor: 1 }, other)).status, 404);
  assert.equal((await call("PATCH", `/finance/transactions/${tx.json.id}`, { payee: "x" }, other)).status, 404);
  assert.equal((await call("DELETE", `/finance/transactions/${tx.json.id}`, undefined, other)).status, 404);
  assert.equal((await call("DELETE", `/finance/accounts/${acc.json.id}`, undefined, other)).status, 404);
  assert.equal((await call("GET", "/finance/transactions", undefined, other)).json.total, 0);
});
