import { quickAdd, type Priority, type Repeat } from "../shared/quickadd";

export interface QuickItem {
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  repeat: Repeat | null;
  priority: Priority;
  /** Ids of existing labels. */
  labels: string[];
}

/**
 * Quick-add words in a line handed over by another app (`lists.addItems`
 * with `quickAdd`): dates, times, repeats, priority and #labels, the same
 * rules as typing into a list. A #word that isn't one of the person's
 * labels stays in the title as typed (another app shouldn't make labels).
 * `dueDefault` is the due date when the words name none (Today's quick add).
 */
export function quickItem(line: string, today: string, labels: { id: string; name: string }[], dueDefault?: string): QuickItem {
  const byName = new Map(labels.map((l) => [l.name.toLowerCase(), l.id]));
  let p = quickAdd(line, today);
  const unknown = p.tokens.filter((t) => t.kind === "label" && !byName.has(t.text.replace(/^#/, "").toLowerCase()));
  if (unknown.length) p = quickAdd(line, today, new Set(unknown.map((t) => t.key)));
  return {
    title: p.title || line.trim(),
    dueDate: p.dueDate ?? dueDefault ?? null,
    dueTime: p.dueTime,
    repeat: p.repeat,
    priority: p.priority,
    labels: [...new Set(p.labels.map((n) => byName.get(n.toLowerCase())).filter((x): x is string => !!x))],
  };
}
