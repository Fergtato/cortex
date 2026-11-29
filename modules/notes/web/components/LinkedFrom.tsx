import { useMemo, useState } from "react";
import { Icon as UiIcon } from "@cortex/ui";
import { useStoreContext } from "../context";
import type { Page } from "../types";
import { Icon, isIconName } from "./Icon";

/*
 * "Linked from": pages whose text links to this one ([[links]], @mentions and
 * subpage links all carry data-page-id). Worked out in the browser from the
 * pages Notes already holds, so there's no index to keep in step.
 */

interface Backlink {
  page: Page;
  snippet: string;
}

const BLOCKS = "p, li, h1, h2, h3, h4, blockquote, td, th, summary";

/** The sentence around each link to `id` in a page's HTML. */
function snippetsIn(html: string, id: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: string[] = [];
  for (const el of doc.querySelectorAll(`[data-page-id="${CSS.escape(id)}"]`)) {
    const block = el.closest(BLOCKS) ?? el.parentElement;
    const text = (block?.textContent ?? "").replace(/\s+/g, " ").trim();
    const at = text.indexOf((el.textContent ?? "").trim());
    const from = Math.max(0, at - 70);
    const cut = text.slice(from, from + 160);
    out.push(`${from > 0 ? "…" : ""}${cut}${from + 160 < text.length ? "…" : ""}`);
  }
  return out;
}

export function LinkedFrom({ page, onOpen }: { page: Page; onOpen: (id: string) => void }) {
  const store = useStoreContext();
  const [open, setOpen] = useState(true);
  const needle = `data-page-id="${page.id}"`;
  const links = useMemo<Backlink[]>(() => {
    const out: Backlink[] = [];
    for (const p of Object.values(store.pages)) {
      if (p.id === page.id || !p.content.includes(needle)) continue;
      out.push({ page: p, snippet: snippetsIn(p.content, page.id)[0] ?? "" });
    }
    return out.sort((a, b) => b.page.updatedAt - a.page.updatedAt);
  }, [store.pages, page.id, needle]);

  if (!links.length) return null;
  return (
    <section className="linked-from" aria-label="Linked from">
      <button type="button" className="linked-from__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <UiIcon name={open ? "chevron-down" : "chevron-right"} size={12} />
        <span>Linked from</span>
        <span className="linked-from__count">{links.length}</span>
      </button>
      {open && (
        <ul className="linked-from__list">
          {links.map(({ page: p, snippet }) => (
            <li key={p.id}>
              <button type="button" className="linked-from__item" onClick={() => onOpen(p.id)}>
                <span className="linked-from__title">
                  {p.icon && isIconName(p.icon) ? <Icon name={p.icon} size={14} /> : <UiIcon name="note" size={14} />}
                  {p.title || "Untitled"}
                </span>
                {snippet && <span className="linked-from__snippet">{snippet}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
