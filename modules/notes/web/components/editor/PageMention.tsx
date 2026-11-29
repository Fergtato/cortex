import { useEffect, type MouseEvent as ReactMouseEvent } from "react";
import { Extension, Node, mergeAttributes, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { useRouter } from "@cortex/core";
import { Icon as UiIcon, ICON_NAMES, type IconName } from "@cortex/ui";
import { useNav, useStoreContext } from "../../context";
import { Icon, isIconName } from "../Icon";

/*
 * Page links. Type [[ or @ and pick a page (or make one), or anything that
 * global search finds in another app. A page link keeps only the page's id,
 * so renames and moves never break it; the chip always shows the page's
 * current title and icon. Links to other apps keep the address and the name
 * they had when linked. "Linked from" (LinkedFrom.tsx) finds pages pointing
 * at a page by its `data-page-id`.
 */

/* ------------------------------------------------------------------ node */

function MentionView({ node, editor, getPos }: NodeViewProps) {
  const store = useStoreContext();
  const nav = useNav();
  const { navigate } = useRouter();
  const pageId: string | null = node.attrs.pageId;
  const page = pageId ? store.pages[pageId] : undefined;
  const missing = !!pageId && store.loaded && !page;
  const title = pageId ? page?.title || (missing ? "Deleted page" : node.attrs.label || "Untitled") : node.attrs.label || "Link";

  // Keep the stored name current (search and exports read it), outside undo.
  useEffect(() => {
    if (!page || !editor.isEditable) return;
    const want = page.title || "Untitled";
    if (want === node.attrs.label || typeof getPos !== "function") return;
    const pos = getPos();
    if (pos === undefined) return;
    queueMicrotask(() => {
      if (editor.isDestroyed) return;
      const n = editor.state.doc.nodeAt(pos);
      if (n?.type.name !== "pageMention" || n.attrs.pageId !== pageId) return;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, label: want }).setMeta("addToHistory", false));
    });
  }, [page, node.attrs.label, editor, getPos, pageId]);

  const open = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (pageId) {
      if (page) nav.openPage(pageId);
    } else if (node.attrs.href) navigate(node.attrs.href);
  };

  const appIcon = node.attrs.icon && (ICON_NAMES as readonly string[]).includes(node.attrs.icon) ? (node.attrs.icon as IconName) : "link";
  return (
    <NodeViewWrapper
      as="span"
      className={`page-mention${missing ? " is-missing" : ""}`}
      contentEditable={false}
      title={missing ? "This page was deleted" : node.attrs.source && !pageId ? `Open in ${node.attrs.source}` : `Open ${title}`}
      onMouseDown={(e: ReactMouseEvent) => e.stopPropagation()}
      onClick={open}
      data-page-id={pageId ?? undefined}
    >
      {pageId ? (
        page?.icon && isIconName(page.icon) ? (
          <Icon name={page.icon} size={13} className="page-mention__icon" />
        ) : (
          <UiIcon name="note" size={13} className="page-mention__icon" />
        )
      ) : (
        <UiIcon name={appIcon} size={13} className="page-mention__icon" />
      )}
      <span className="page-mention__title">{title}</span>
    </NodeViewWrapper>
  );
}

export const PageMentionNode = Node.create({
  name: "pageMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      pageId: { default: null, parseHTML: (el) => el.getAttribute("data-page-id"), renderHTML: (a) => (a.pageId ? { "data-page-id": a.pageId } : {}) },
      href: { default: null, parseHTML: (el) => el.getAttribute("data-href"), renderHTML: (a) => (a.href ? { "data-href": a.href } : {}) },
      label: { default: "", parseHTML: (el) => el.textContent ?? "", renderHTML: () => ({}) },
      source: { default: null, parseHTML: (el) => el.getAttribute("data-source"), renderHTML: (a) => (a.source ? { "data-source": a.source } : {}) },
      icon: { default: null, parseHTML: (el) => el.getAttribute("data-icon"), renderHTML: (a) => (a.icon ? { "data-icon": a.icon } : {}) },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-mention]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes({ "data-mention": "" }, HTMLAttributes), node.attrs.label || "Untitled"];
  },

  renderText({ node }) {
    return node.attrs.label || "";
  },

  addNodeView() {
    return ReactNodeViewRenderer(MentionView);
  },
});

/* ------------------------------------------------------------ the picker */

export interface MentionTarget {
  kind: "page" | "new" | "app";
  key: string;
  title: string;
  hint: string;
  pageId?: string;
  href?: string;
  source?: string;
  icon?: string;
}

export interface MentionHost {
  /** Pages matching the words, best first (the current page left out). */
  pages: (q: string) => MentionTarget[];
  /** Makes a page with this title; returns its id. */
  createPage: (title: string) => string;
  /** Other apps' matches from global search. */
  search: (q: string) => Promise<MentionTarget[]>;
}

function insert(editor: Editor, range: Range, t: MentionTarget, host: MentionHost) {
  const attrs =
    t.kind === "app"
      ? { pageId: null, href: t.href, label: t.title, source: t.source, icon: t.icon }
      : { pageId: t.kind === "new" ? host.createPage(t.title) : t.pageId, label: t.title };
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent([{ type: "pageMention", attrs }, { type: "text", text: " " }])
    .run();
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function render() {
  let el: HTMLDivElement | null = null;
  let selected = 0;
  let current: SuggestionProps<MentionTarget> | null = null;
  const paint = () => {
    if (!el || !current) return;
    el.innerHTML = "";
    if (!current.items.length) {
      const empty = document.createElement("div");
      empty.className = "slash-empty";
      empty.textContent = current.query ? "No matches" : "Type to find a page";
      el.appendChild(empty);
      return;
    }
    current.items.forEach((item, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `slash-item${i === selected ? " selected" : ""}`;
      const glyph = item.kind === "new" ? "+" : item.kind === "page" ? "↗" : "◇";
      btn.innerHTML = `<span class="slash-icon">${glyph}</span><span class="slash-title">${esc(item.title)}</span><span class="slash-hint">${esc(item.hint)}</span>`;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        current!.command(item);
      });
      btn.addEventListener("mouseenter", () => {
        selected = i;
        paint();
      });
      el!.appendChild(btn);
    });
  };
  const position = () => {
    if (!el || !current) return;
    const rect = current.clientRect?.();
    if (!rect) return;
    const h = el.offsetHeight;
    const below = rect.bottom + 4;
    el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 320))}px`;
    el.style.top = `${below + h > window.innerHeight && rect.top - h - 4 > 0 ? rect.top - h - 4 : below}px`;
  };
  return {
    onStart: (props: SuggestionProps<MentionTarget>) => {
      current = props;
      selected = 0;
      el = document.createElement("div");
      el.className = "slash-menu mention-menu";
      el.setAttribute("role", "listbox");
      el.setAttribute("aria-label", "Link to");
      document.body.appendChild(el);
      paint();
      position();
    },
    onUpdate: (props: SuggestionProps<MentionTarget>) => {
      current = props;
      if (selected >= props.items.length) selected = 0;
      paint();
      position();
    },
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (!current) return false;
      const n = Math.max(current.items.length, 1);
      if (event.key === "Escape") {
        el?.remove();
        el = null;
        return true;
      }
      if (event.key === "ArrowDown") return (selected = (selected + 1) % n), paint(), true;
      if (event.key === "ArrowUp") return (selected = (selected - 1 + n) % n), paint(), true;
      if (event.key === "Enter" || event.key === "Tab") {
        const item = current.items[selected];
        if (!item) return false;
        current.command(item);
        return true;
      }
      return false;
    },
    onExit: () => {
      el?.remove();
      el = null;
      current = null;
    },
  };
}

/** Remote results arrive late: only the latest query's answer is used. */
function itemsFor(host: () => MentionHost) {
  let seq = 0;
  return async ({ query }: { query: string }): Promise<MentionTarget[]> => {
    const q = query.replace(/\]+$/, "").trim();
    const h = host();
    const pages = h.pages(q).slice(0, 6);
    const exact = pages.some((p) => p.title.toLowerCase() === q.toLowerCase());
    const out = [...pages, ...(q && !exact ? [{ kind: "new" as const, key: "new", title: q, hint: "New page" }] : [])];
    if (q.length < 2) return out;
    const mine = ++seq;
    await new Promise((r) => setTimeout(r, 160));
    if (mine !== seq) return out;
    const remote = await h.search(q).catch(() => []);
    return mine === seq ? [...out, ...remote.slice(0, 6)] : out;
  };
}

export const PageMentions = Extension.create<{ host: () => MentionHost }>({
  name: "pageMentions",
  addOptions() {
    return { host: () => ({ pages: () => [], createPage: () => "", search: async () => [] }) };
  },
  addProseMirrorPlugins() {
    const host = this.options.host;
    const command = ({ editor, range, props }: { editor: Editor; range: Range; props: MentionTarget }) => insert(editor, range, props, host());
    return [
      // [[Page name]] (spaces allowed; a typed "]]" is ignored).
      Suggestion<MentionTarget>({ editor: this.editor, pluginKey: new PluginKey("mentionBrackets"), char: "[[", allowSpaces: true, items: itemsFor(host), command, render }),
      // @name (one word, like most apps).
      Suggestion<MentionTarget>({ editor: this.editor, pluginKey: new PluginKey("mentionAt"), char: "@", allowSpaces: false, items: itemsFor(host), command, render }),
    ];
  },
});
