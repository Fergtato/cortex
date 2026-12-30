import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import { iconSvg, type EIconName } from "./icons";
import { menuBox, visibleArea } from "./menuBox";

/*
 * The popup behind "/" and "[[" / "@": plain DOM on <body> (outside
 * .notes-root, so `.nx-menu` styles itself fully).
 *
 * The list is built once per result update. Hovering only moves the
 * `is-active` class: rebuilding on hover replaced the row under the pointer
 * every frame, so a click's mousedown landed on a detached node and never
 * picked anything. Clicks are handled once, on the menu, by row index.
 */

export interface MenuRow {
  key: string;
  title: string;
  hint?: string;
  icon: EIconName;
  /** Right-aligned shortcut or markdown hint ("#", "Ctrl+B"). */
  kbd?: string;
  group?: string;
}

export interface MenuOptions<T> {
  className?: string;
  label: string;
  row: (item: T) => MenuRow;
  empty: (query: string) => string;
  /** With allowSpaces: give up (and let keys through) once a query with a
   *  space matches nothing, so "/ and then" stays ordinary text. */
  closeOnSpaceMiss?: boolean;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function suggestMenu<T>(opts: MenuOptions<T>) {
  return () => {
    let el: HTMLDivElement | null = null;
    let list: HTMLDivElement | null = null;
    let current: SuggestionProps<T> | null = null;
    let selected = 0;
    let dismissed = false;

    const rows = () => (list ? Array.from(list.querySelectorAll<HTMLElement>("[data-index]")) : []);

    const highlight = (scroll: boolean) => {
      for (const r of rows()) {
        const on = Number(r.dataset.index) === selected;
        r.classList.toggle("is-active", on);
        r.setAttribute("aria-selected", on ? "true" : "false");
        if (on && scroll) r.scrollIntoView({ block: "nearest" });
      }
    };

    const build = () => {
      if (!el || !list || !current) return;
      const items = current.items;
      if (!items.length) {
        list.innerHTML = `<div class="nx-menu__empty">${esc(opts.empty(current.query))}</div>`;
        return;
      }
      let html = "";
      let group: string | undefined;
      items.forEach((item, i) => {
        const r = opts.row(item);
        if (r.group && r.group !== group) {
          group = r.group;
          html += `<div class="nx-menu__group" role="presentation">${esc(r.group)}</div>`;
        }
        html +=
          `<div class="nx-menu__item" role="option" data-index="${i}" id="nx-opt-${i}">` +
          `<span class="nx-menu__icon">${iconSvg(r.icon, 16)}</span>` +
          `<span class="nx-menu__text"><span class="nx-menu__title">${esc(r.title)}</span>` +
          (r.hint ? `<span class="nx-menu__hint">${esc(r.hint)}</span>` : "") +
          `</span>` +
          (r.kbd ? `<kbd class="nx-menu__kbd">${esc(r.kbd)}</kbd>` : "") +
          `</div>`;
      });
      list.innerHTML = html;
      highlight(true);
    };

    const position = () => {
      if (!el || !current) return;
      const rect = current.clientRect?.();
      if (!rect) return;
      el.style.maxHeight = "";
      const box = menuBox(rect, { width: el.offsetWidth, height: el.offsetHeight }, visibleArea());
      el.style.maxHeight = `${box.maxHeight}px`;
      el.style.left = `${box.left}px`;
      el.style.top = `${box.top}px`;
      el.dataset.side = box.side;
    };

    const choose = (i: number) => {
      const item = current?.items[i];
      if (item && current) current.command(item);
    };

    const mount = () => {
      el = document.createElement("div");
      el.className = `nx-menu${opts.className ? ` ${opts.className}` : ""}`;
      el.setAttribute("role", "listbox");
      el.setAttribute("aria-label", opts.label);
      list = document.createElement("div");
      list.className = "nx-menu__list";
      el.appendChild(list);
      // Keep the editor focused (and the suggestion alive) while clicking.
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
        if (row && e.button === 0) choose(Number(row.dataset.index));
      });
      el.addEventListener("mousemove", (e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
        if (!row) return;
        const i = Number(row.dataset.index);
        if (i !== selected) {
          selected = i;
          highlight(false);
        }
      });
      document.body.appendChild(el);
      // The keyboard opening, or iOS scrolling the page under it, moves both the line and the room around it.
      window.visualViewport?.addEventListener("resize", position);
      window.visualViewport?.addEventListener("scroll", position);
    };

    const unmount = () => {
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      el?.remove();
      el = null;
      list = null;
    };

    return {
      onStart: (props: SuggestionProps<T>) => {
        current = props;
        selected = 0;
        dismissed = false;
        mount();
        build();
        position();
      },
      onUpdate: (props: SuggestionProps<T>) => {
        current = props;
        if (dismissed) return;
        if (opts.closeOnSpaceMiss && !props.items.length && /\s/.test(props.query)) {
          dismissed = true;
          unmount();
          return;
        }
        if (!el) mount();
        if (selected >= props.items.length) selected = 0;
        build();
        position();
      },
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (!current || dismissed || !el) return false;
        const n = current.items.length;
        if (event.key === "Escape") {
          dismissed = true;
          unmount();
          return true;
        }
        if (!n) return false;
        if (event.key === "ArrowDown" || (event.key === "n" && event.ctrlKey)) {
          selected = (selected + 1) % n;
          highlight(true);
          return true;
        }
        if (event.key === "ArrowUp" || (event.key === "p" && event.ctrlKey)) {
          selected = (selected - 1 + n) % n;
          highlight(true);
          return true;
        }
        if (event.key === "Home" || event.key === "PageUp") {
          selected = 0;
          highlight(true);
          return true;
        }
        if (event.key === "End" || event.key === "PageDown") {
          selected = n - 1;
          highlight(true);
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          choose(selected);
          return true;
        }
        return false;
      },
      onExit: () => {
        unmount();
        current = null;
        dismissed = false;
      },
    };
  };
}

/**
 * Fuzzy score: every query letter must appear in order. Word starts and
 * runs of consecutive letters score higher; -1 when it doesn't match.
 */
export function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 600 - at - t.length / 10;
  let score = 0;
  let ti = 0;
  let run = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    const wordStart = found === 0 || /[\s\-_/]/.test(t[found - 1]);
    run = found === ti ? run + 1 : 0;
    score += 10 + (wordStart ? 15 : 0) + run * 5 - Math.min(found - ti, 8);
    ti = found + 1;
  }
  return score;
}
