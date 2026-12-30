import { api } from "@cortex/core";
import type { Label, ListItem, Section } from "../../shared/types";
import { isSimple, type AnyList, type SimpleList } from "../types";
import { exportToMarkdown } from "./exportDB";

/* A simple list as a file. Its rows live on the server, so they're read fresh. */

const PRIORITY = ["", "low", "medium", "high"];

async function load(list: SimpleList) {
  const q = `list=${encodeURIComponent(list.id)}`;
  const [items, sections, labels] = await Promise.all([
    api<{ items: ListItem[] }>(`/lists/items?${q}`).then((r) => r.items),
    api<{ sections: Section[] }>(`/lists/sections?${q}`).then((r) => r.sections),
    api<{ labels: Label[] }>("/lists/labels").then((r) => r.labels),
  ]);
  const names = new Map(labels.map((l) => [l.id, l.name]));
  const by = (a: { position: number }, b: { position: number }) => a.position - b.position;
  const groups = [{ id: null as string | null, name: "" }, ...sections.sort(by)].map((s) => ({
    name: s.name,
    items: items.filter((i) => !i.parentId && i.sectionId === s.id).sort(by).map((i) => ({ item: i, subs: items.filter((x) => x.parentId === i.id).sort(by) })),
  }));
  return { groups, labelsOf: (i: ListItem) => i.labels.map((l) => names.get(l) ?? "").filter(Boolean) };
}

export async function simpleMarkdown(list: SimpleList, level = 1): Promise<string> {
  const { groups, labelsOf } = await load(list);
  const line = (i: ListItem, indent = "") => {
    const extra = [i.dueDate && `due ${i.dueDate}${i.dueTime ? ` ${i.dueTime}` : ""}`, PRIORITY[i.priority] && `${PRIORITY[i.priority]} priority`, i.location && `at ${i.location}`, ...labelsOf(i).map((l) => `#${l}`)].filter(Boolean).join(", ");
    const notes = i.description?.trim() ? `\n${i.description.trim().split("\n").map((l) => `${indent}  ${l}`).join("\n")}` : "";
    return `${indent}- [${i.done ? "x" : " "}] ${i.title}${extra ? ` (${extra})` : ""}${notes}`;
  };
  const out = [`${"#".repeat(level)} ${list.name || "Untitled list"}`];
  for (const g of groups) {
    if (!g.items.length && !g.name) continue;
    if (g.name) out.push(`${"#".repeat(level + 1)} ${g.name}`);
    if (g.items.length) out.push(g.items.flatMap(({ item, subs }) => [line(item), ...subs.map((x) => line(x, "  "))]).join("\n"));
  }
  return `${out.join("\n\n")}\n`;
}

/** A cell for a spreadsheet: quoted, and never run as a formula. */
export const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function simpleCsv(list: SimpleList): Promise<string> {
  const { groups, labelsOf } = await load(list);
  const rows: unknown[][] = [["Section", "Title", "Part of", "Done", "Due", "Time", "Priority", "Labels", "Place", "Notes"]];
  const add = (section: string, i: ListItem, parent = "") => rows.push([section, i.title, parent, i.done ? "yes" : "no", i.dueDate, i.dueTime, PRIORITY[i.priority], labelsOf(i).join(", "), i.location, i.description]);
  for (const g of groups) for (const { item, subs } of g.items) [add(g.name, item), ...subs.map((x) => add(g.name, x, item.title))];
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export async function simpleJson(list: SimpleList): Promise<string> {
  const { groups, labelsOf } = await load(list);
  const out = (i: ListItem) => ({ title: i.title, done: i.done, dueDate: i.dueDate, dueTime: i.dueTime, repeat: i.repeat, priority: i.priority, labels: labelsOf(i), location: i.location, notes: i.description });
  return JSON.stringify({ name: list.name, sections: groups.filter((g) => g.name || g.items.length).map((g) => ({ name: g.name || null, items: g.items.map(({ item, subs }) => ({ ...out(item), subtasks: subs.map(out) })) })) }, null, 2);
}

export const listMarkdown = async (list: AnyList, level?: number) => (isSimple(list) ? simpleMarkdown(list, level) : `${"#".repeat(level ?? 1)} ${list.name || "Untitled list"}\n\n${exportToMarkdown(list)}`);
