import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { EditorState, Selection } from "@tiptap/pm/state";
import { Fragment } from "@tiptap/pm/model";
import { createDocument } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import TextStyle from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import type { Page } from "../types";
import { useStoreContext } from "../context";
import { findPlaces, useApps, useSettings, api, useAiStatus, type SearchHit } from "@cortex/core";
import { Toolbar } from "./Toolbar";
import { SubpageLink } from "./SubpageLink";
import { DatabaseEmbed } from "./DatabaseEmbed";
import { ResizableImage } from "./ResizableImage";
import { Toggle } from "./editor/Toggle";
import { Columns, Column } from "./editor/Columns";
import { Tabs, Tab } from "./editor/Tabs";
import { TableControls } from "./editor/TableControls";
import { Structure } from "./editor/Structure";
import { BlockHandle } from "./editor/BlockHandle";
import { CodeBlock } from "./editor/CodeBlock";
import { Callout } from "./editor/Callout";
import { FileBlock, VideoEmbed } from "./editor/Media";
import { MathBlock, MathInline, TableOfContents, Underline } from "./editor/Extras";
import { SlashCommands } from "./editor/SlashCommands";
import type { BlockHost } from "./editor/blocks";
import { PageMentionNode, PageMentions, type MentionHost, type MentionTarget } from "./editor/PageMention";
import { AiPanel, type AiRequestState } from "./editor/AiAssist";
import { FormatBubble } from "./editor/Format";
import { LinkPopover, type LinkEditRequest } from "./editor/LinkPopover";
import { FindPanel } from "./editor/FindReplace";
import { Behaviors, type BehaviorHost } from "./editor/Behaviors";
import { linkTo } from "./editor/ownLinks";

interface Props {
  page: Page;
  /** Current child pages, used to keep inline link titles in sync. */
  subpages: Page[];
  onChangeContent: (html: string) => void;
  /** Creates a child page and returns its id + title for inline insertion. */
  onCreateSubpage: () => { id: string; title: string };
  onCreatedNavigate: () => void;
  onOpenPage: (id: string) => void;
  /** Word count of the open page, after loads and edits (debounced). */
  onStats?: (s: { words: number; chars: number }) => void;
}

export function Editor({
  page,
  subpages,
  onChangeContent,
  onCreateSubpage,
  onCreatedNavigate,
  onOpenPage,
  onStats,
}: Props) {
  const store = useStoreContext();
  const contentRef = useRef<HTMLDivElement>(null);

  // Keep the latest callbacks in refs so the editor's handlers (captured once at
  // creation) always call the current versions without recreating the editor.
  const onChangeRef = useRef(onChangeContent);
  onChangeRef.current = onChangeContent;

  // Slash-menu actions: the extension is created once with the editor, so it
  // reads the current callbacks through this ref (assigned below each render).
  const slashActionsRef = useRef<BlockHost>({
    insertSubpage: () => {},
    insertPageLink: () => {},
    insertDatabase: () => {},
    aiWrite: () => {},
    aiAvailable: () => false,
  });
  const apps = useApps();
  const { settings } = useSettings();
  // [[ / @ links: the extension reads pages and search through this ref.
  const mentionRef = useRef<MentionHost>({ pages: () => [], createPage: () => "", search: async () => [] });
  mentionRef.current = {
    pages: (q) => {
      const ql = q.toLowerCase();
      const all = Object.values(store.pages).filter((p) => p.id !== page.id && !p.template);
      const scored = all
        .map((p) => {
          const t = (p.title || "Untitled").toLowerCase();
          const score = !ql ? p.updatedAt : t.startsWith(ql) ? 3e15 + p.updatedAt : t.includes(ql) ? 2e15 + p.updatedAt : -1;
          return { p, score };
        })
        .filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score);
      return scored.map(({ p }): MentionTarget => {
        const parent = p.parentId ? store.pages[p.parentId] : undefined;
        return { kind: "page", key: p.id, pageId: p.id, title: p.title || "Untitled", hint: parent ? `in ${parent.title || "Untitled"}` : "Page" };
      });
    },
    // A page made from a link lives inside the page being written.
    createPage: (title) => store.createPage(page.id, title),
    newPageHint: () => `New page in ${page.title || "Untitled"}`,
    search: async (q) => {
      const names = new Map(apps.map((a) => [a.id, a.name]));
      const target = (h: SearchHit): MentionTarget => ({ kind: "app", key: `${h.source}:${h.id}`, title: h.title, hint: [names.get(h.source) ?? h.source, h.snippet].filter(Boolean).join(" · ").slice(0, 60), href: h.href, source: h.source, icon: h.icon });
      const places = findPlaces(apps, q)
        .filter((p) => p.app.id !== "notes")
        .map((p): MentionTarget => ({ kind: "app", key: `place:${p.to}`, title: p.title, hint: p.title === p.app.name ? "App" : p.app.name, href: p.to, source: p.app.id, icon: p.app.icon }));
      const mine = await api<{ hits: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`);
      const own = mine.hits.filter((h) => h.source !== "notes" && names.has(h.source)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      // Little of their own by that name: films, artists and books nobody has saved yet, unless that's turned off.
      const more =
        places.length + own.length < 3 && q.length >= 3 && settings.searchCatalogues !== false
          ? await Promise.race([
              api<{ hits: SearchHit[] }>(`/search/catalogue?q=${encodeURIComponent(q)}&apps=${apps.map((a) => a.id).join(",")}`).catch(() => ({ hits: [] })),
              // The menu shows nothing until this answers: don't let a slow site hold it up.
              new Promise<{ hits: SearchHit[] }>((r) => setTimeout(() => r({ hits: [] }), 1200)),
            ])
          : { hits: [] };
      return [...places.slice(0, 3), ...own.slice(0, 8), ...more.hits.slice(0, 5)].map((x) => ("kind" in x ? x : target(x)));
    },
  };
  const [aiReq, setAiReq] = useState<AiRequestState | null>(null);
  const [linkReq, setLinkReq] = useState<LinkEditRequest | null>(null);
  const [find, setFind] = useState<{ replace: boolean; n: number } | null>(null);
  const showToolbar = useToolbarPref();
  const behaviorRef = useRef<BehaviorHost>({ ownLink: () => null, editLink: () => {}, openFind: () => {} });
  behaviorRef.current = {
    editLink: (r) => setLinkReq(r),
    ownLink: (path) => linkTo(path, apps),
    openFind: (replace) => setFind((f) => ({ replace: replace || !!f?.replace, n: (f?.n ?? 0) + 1 })),
  };
  const aiAvailable = !!useAiStatus().data?.available;
  // An open AI panel belongs to the page it was opened on.
  useEffect(() => {
    setAiReq(null);
    setLinkReq(null);
    setFind(null);
  }, [page.id]);

  // The editor is created ONCE and reused for every page. Switching pages swaps
  // its content (below) rather than tearing down and rebuilding the instance —
  // rebuilding per navigation is racy under StrictMode and can leave the editor
  // in a non-editable state.
  // The last HTML this editor reported, and the page it shows (see below).
  const lastEmitted = useRef<string | null>(null);
  const shownPage = useRef(page.id);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false, dropcursor: { color: "var(--focus)", width: 2, class: "nx-dropcursor" } }),
      CodeBlock,
      Underline,
      Callout,
      VideoEmbed,
      FileBlock,
      TableOfContents,
      MathBlock,
      MathInline,
      TaskList,
      TaskItem.configure({ nested: true }),
      SubpageLink,
      DatabaseEmbed,
      ResizableImage,
      // Not inclusive: typing at the end of a link writes plain text (Link
      // makes autolinks inclusive by default, so links grew as you typed).
      Link.extend({ inclusive: false }).configure({
        // A click puts the caret in the link (its card offers Open);
        // Ctrl/⌘-click opens it (Behaviors).
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      Table.configure({ resizable: false, HTMLAttributes: { class: "content-table" } }),
      TableRow,
      TableHeader,
      TableCell,
      Structure,
      Behaviors.configure({ host: () => behaviorRef.current }),
      Toggle,
      Columns,
      Column,
      Tabs,
      Tab,
      SlashCommands.configure({ host: () => slashActionsRef.current }),
      PageMentionNode,
      PageMentions.configure({ host: () => mentionRef.current }),
      Placeholder.configure({
        // The empty page explains itself; afterwards only the caret's line hints.
        placeholder: ({ editor: e, node }) => {
          if (e.isEmpty) return "Write something, type / for blocks or [[ to link a page";
          if (node.type.name === "heading") return `Heading ${node.attrs.level as number}`;
          return "Type / for blocks";
        },
      }),
    ],
    content: page.content,
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      lastEmitted.current = html;
      onChangeRef.current(html);
    },
  });

  // Content changed from outside the editor (Capture appending to this page)
  // while it's open: take it in, so the next keystroke doesn't save over it.
  // Page switches are handled by the effect below.
  useEffect(() => {
    if (shownPage.current !== page.id) {
      shownPage.current = page.id;
      lastEmitted.current = null;
      return;
    }
    if (!editor || editor.isDestroyed || page.content === lastEmitted.current) return;
    let incoming = createDocument(page.content || "", editor.schema);
    if (incoming.lastChild?.type.name !== "paragraph") incoming = incoming.copy(incoming.content.append(Fragment.from(editor.schema.nodes.paragraph.create())));
    if (editor.state.doc.eq(incoming)) {
      lastEmitted.current = page.content;
      return;
    }
    const at = editor.state.selection.from;
    editor.commands.setContent(page.content || "", false);
    lastEmitted.current = editor.getHTML();
    editor.commands.setTextSelection(Math.min(at, editor.state.doc.content.size - 1));
  }, [editor, page.id, page.content]);

  // Load the page's content when navigating to a different page. `false` keeps
  // this out of the undo history and prevents it from firing a spurious save.
  // It runs in a microtask: node views render synchronously when content is
  // set, which React refuses inside its own commit phase (flushSync warning).
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      // Under StrictMode's dev double-mount, tiptap may hand this effect an
      // instance whose view it has already destroyed (it re-renders with a
      // fresh one, re-running this effect) — touching it would throw.
      if (cancelled || !editor || editor.isDestroyed) return;
      // Compare documents, not HTML: the editor's copy has the trailing
      // empty paragraph (Structure.ts) that the stored HTML may not.
      let incoming = createDocument(page.content || "", editor.schema);
      if (incoming.lastChild?.type.name !== "paragraph") incoming = incoming.copy(incoming.content.append(Fragment.from(editor.schema.nodes.paragraph.create())));
      if (!editor.state.doc.eq(incoming)) editor.commands.setContent(page.content || "", false);
      // Start each page with a fresh undo history, so undo can never reach back
      // into the previous page's content (setContent alone is undoable).
      const { state } = editor;
      editor.view.updateState(EditorState.create({ doc: state.doc, plugins: state.plugins, selection: Selection.atStart(state.doc) }));
      // updateState bypasses tiptap's dispatch, so nudge listeners (toolbar
      // undo/redo enabled state) with a no-op transaction.
      editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, page.id]);

  // Word count: counted from the document's text, a moment after typing stops.
  const statsRef = useRef(onStats);
  statsRef.current = onStats;
  useEffect(() => {
    if (!editor) return;
    let timer = 0;
    const count = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (editor.isDestroyed) return;
        const text = editor.state.doc.textBetween(0, editor.state.doc.content.size, " ", " ");
        const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
        statsRef.current?.({ words, chars: text.replace(/\s/g, "").length });
      }, 250);
    };
    // Page loads set content without an update event, so watch transactions.
    const onTr = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) count();
    };
    count();
    editor.on("transaction", onTr);
    return () => {
      window.clearTimeout(timer);
      editor.off("transaction", onTr);
    };
  }, [editor, page.id]);

  // Keep inline subpage-link titles in sync with the live page titles.
  const titleSig = subpages.map((s) => `${s.id}:${s.title}`).join("|");
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const titles = new Map(subpages.map((s) => [s.id, s.title || "Untitled"]));
    let tr = editor.state.tr;
    let changed = false;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "subpageLink") {
        const current = titles.get(node.attrs.pageId);
        if (current !== undefined && current !== node.attrs.title) {
          tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, title: current });
          changed = true;
        }
      }
    });
    if (changed) {
      tr.setMeta("addToHistory", false);
      editor.view.dispatch(tr);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, page.id, titleSig]);

  function insertSubpage() {
    if (!editor) return;
    const { id, title } = onCreateSubpage();
    editor
      .chain()
      .focus()
      .insertContent([
        { type: "subpageLink", attrs: { pageId: id, title } },
        { type: "text", text: " " },
      ])
      .run();
    onCreatedNavigate();
    onOpenPage(id);
  }

  /** Opens the [[ picker at the cursor. */
  function insertPageLink() {
    if (!editor) return;
    const { from } = editor.state.selection;
    const before = from > 1 ? editor.state.doc.textBetween(from - 1, from, "\n", "\n") : "";
    editor.chain().focus().insertContent(before && !/\s/.test(before) ? " [[" : "[[").run();
  }

  function insertDatabase() {
    if (!editor) return;
    // Insert an empty embed; the node view prompts for which database to show.
    editor.chain().focus().insertContent({ type: "databaseEmbed", attrs: { dbId: null } }).run();
  }

  slashActionsRef.current = {
    insertSubpage,
    insertPageLink,
    insertDatabase,
    aiAvailable: () => aiAvailable,
    aiWrite: () => {
      if (!editor) return;
      const at = editor.state.selection.from;
      setAiReq({ mode: "write", from: at, to: at });
    },
  };

  if (!editor) return null;

  // Clicks in the space around the text (the padding under the last block,
  // or beside a block) land outside ProseMirror's text. Below the last block,
  // put the caret in an empty last paragraph, adding one if the page ends in
  // text, so there is always somewhere to keep writing. Clicks inside node
  // views (a list embed's inputs) keep their own focus.
  function clickEmptyArea(e: ReactMouseEvent<HTMLDivElement>) {
    if (!editor || e.button !== 0) return;
    const pmEl = editor.view.dom as HTMLElement;
    if (e.target !== e.currentTarget && e.target !== pmEl) return;
    const lastEl = pmEl.lastElementChild as HTMLElement | null;
    const below = !lastEl || e.clientY > lastEl.getBoundingClientRect().bottom;
    if (!below) {
      // Beside a block: the nearest text position on that line.
      const hit = editor.view.posAtCoords({ left: Math.min(Math.max(e.clientX, pmEl.getBoundingClientRect().left + 2), pmEl.getBoundingClientRect().right - 2), top: e.clientY });
      if (hit) editor.chain().focus().setTextSelection(hit.pos).run();
      return;
    }
    const doc = editor.state.doc;
    const last = doc.lastChild;
    if (last?.type.name === "paragraph" && last.childCount === 0) {
      editor.chain().focus().setTextSelection(doc.content.size - 1).run();
    } else {
      editor.chain().focus().insertContentAt(doc.content.size, { type: "paragraph" }).setTextSelection(editor.state.doc.content.size + 1).run();
    }
  }

  return (
    <div className="editor">
      {showToolbar && <Toolbar editor={editor} host={slashActionsRef.current} onLink={setLinkReq} onFind={() => setFind((f) => (f ? null : { replace: false, n: 1 }))} findOpen={!!find} />}
      {find && (
        <div className="nx-find-anchor">
          <FindPanel key={find.n} editor={editor} replaceFirst={find.replace} onClose={() => setFind(null)} />
        </div>
      )}
      <div className="editor-content" ref={contentRef} onMouseDown={(e) => {
          // Keep the caret where clickEmptyArea puts it.
          if (e.target === e.currentTarget) e.preventDefault();
        }}
        onClick={clickEmptyArea}>
        <EditorContent editor={editor} />
        <TableControls editor={editor} containerRef={contentRef} />
        <BlockHandle editor={editor} containerRef={contentRef} />
        {/* Tippy moves the bubble's element to <body>. Its own wrapper keeps that
            element out of this list of siblings, or React would try to insert
            TableControls before a node that has left (insertBefore crash). */}
        <div className="notes-ai-bubble-host">
          <FormatBubble
            editor={editor}
            hidden={!!aiReq || !!linkReq || !!find}
            onLink={setLinkReq}
            onAsk={() => {
              const { from, to } = editor.state.selection;
              setAiReq({ mode: "rewrite", from, to });
            }}
          />
        </div>
        <LinkPopover editor={editor} request={linkReq} onRequestDone={() => setLinkReq(null)} onEdit={setLinkReq} />
        {aiReq && <AiPanel key={`${aiReq.mode}${aiReq.from}`} editor={editor} request={aiReq} title={page.title} containerRef={contentRef} onClose={() => setAiReq(null)} />}
      </div>
    </div>
  );
}

/** The formatting toolbar is optional, remembered per device. */
export const TOOLBAR_KEY = "cortex.notes.toolbar";
export function readToolbarPref(): boolean {
  try {
    return localStorage.getItem(TOOLBAR_KEY) !== "off";
  } catch {
    return true;
  }
}
export function setToolbarPref(on: boolean) {
  try {
    localStorage.setItem(TOOLBAR_KEY, on ? "on" : "off");
  } catch {
    /* private mode: session only */
  }
  window.dispatchEvent(new Event("cortex:notes-toolbar"));
}
export function useToolbarPref(): boolean {
  const [on, setOn] = useState(readToolbarPref);
  useEffect(() => {
    const sync = () => setOn(readToolbarPref());
    window.addEventListener("cortex:notes-toolbar", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("cortex:notes-toolbar", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return on;
}
