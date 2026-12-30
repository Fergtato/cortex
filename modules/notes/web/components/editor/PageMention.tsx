import { useEffect, type MouseEvent as ReactMouseEvent } from "react";
import { Extension, Node, mergeAttributes, type Editor, type Range } from "@tiptap/core";
import { PluginKey, type EditorState } from "@tiptap/pm/state";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import Suggestion from "@tiptap/suggestion";
import { suggestMenu } from "./suggestMenu";
import { useRouter } from "@cortex/core";
import { Icon as UiIcon, ICON_NAMES, type IconName } from "hexium";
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
  /** Makes a page with this title inside the open page; returns its id. */
  createPage: (title: string) => string;
  /** Where "New page" puts it, for the hint ("in Project"). */
  newPageHint?: () => string;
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

const render = suggestMenu<MentionTarget>({
  className: "nx-menu--mention",
  label: "Link to",
  row: (t) => ({ key: t.key, title: t.title, hint: t.hint, icon: t.kind === "new" ? "page-plus" : t.kind === "page" ? "page" : "external", group: t.kind === "app" ? "Other apps" : t.kind === "new" ? undefined : "Pages" }),
  empty: (q) => (q ? "Looking…" : "Type to find a page, or anything in your apps"),
});

/** Remote results arrive late: only the latest query's answer is used. */
function itemsFor(host: () => MentionHost) {
  let seq = 0;
  return async ({ query }: { query: string }): Promise<MentionTarget[]> => {
    const q = query.replace(/\]+$/, "").trim();
    const h = host();
    const pages = h.pages(q).slice(0, 6);
    const exact = pages.some((p) => p.title.toLowerCase() === q.toLowerCase());
    const out = [...pages, ...(q && !exact ? [{ kind: "new" as const, key: "new", title: q, hint: h.newPageHint?.() ?? "New page" }] : [])];
    if (q.length < 2) return out;
    const mine = ++seq;
    await new Promise((r) => setTimeout(r, 160));
    if (mine !== seq) return out;
    const remote = await h.search(q).catch(() => []);
    return mine === seq ? [...out, ...remote.slice(0, 12)] : out;
  };
}

const notInCode = ({ state, range }: { state: EditorState; range: Range }) => !state.doc.resolve(range.from).parent.type.spec.code;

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
      Suggestion<MentionTarget>({ editor: this.editor, pluginKey: new PluginKey("mentionBrackets"), char: "[[", allowSpaces: true, allow: notInCode, items: itemsFor(host), command, render }),
      // @name (one word, like most apps).
      Suggestion<MentionTarget>({ editor: this.editor, pluginKey: new PluginKey("mentionAt"), char: "@", allowSpaces: false, allow: notInCode, items: itemsFor(host), command, render }),
    ];
  },
});
