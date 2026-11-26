import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { EditorState } from "@tiptap/pm/state";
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
import { useDialog } from "@cortex/core";
import { Toolbar } from "./Toolbar";
import { SubpageLink } from "./SubpageLink";
import { DatabaseEmbed } from "./DatabaseEmbed";
import { ResizableImage } from "./ResizableImage";
import { Toggle } from "./editor/Toggle";
import { Columns, Column } from "./editor/Columns";
import { Tabs, Tab } from "./editor/Tabs";
import { TableControls } from "./editor/TableControls";
import { SlashCommands, type SlashActions } from "./editor/SlashCommands";
import { AiBubble, AiPanel, type AiRequestState } from "./editor/AiAssist";
import { pickImage } from "../lib/image";

interface Props {
  page: Page;
  /** Current child pages, used to keep inline link titles in sync. */
  subpages: Page[];
  onChangeContent: (html: string) => void;
  /** Creates a child page and returns its id + title for inline insertion. */
  onCreateSubpage: () => { id: string; title: string };
  onCreatedNavigate: () => void;
  onOpenPage: (id: string) => void;
}

export function Editor({
  page,
  subpages,
  onChangeContent,
  onCreateSubpage,
  onCreatedNavigate,
  onOpenPage,
}: Props) {
  const store = useStoreContext();
  const dialog = useDialog();
  const contentRef = useRef<HTMLDivElement>(null);

  // Keep the latest callbacks in refs so the editor's handlers (captured once at
  // creation) always call the current versions without recreating the editor.
  const onChangeRef = useRef(onChangeContent);
  onChangeRef.current = onChangeContent;

  // Slash-menu actions: the extension is created once with the editor, so it
  // reads the current callbacks through this ref (assigned below each render).
  const slashActionsRef = useRef<SlashActions>({
    insertSubpage: () => {},
    insertPageLink: () => {},
    insertDatabase: () => {},
    insertImage: () => {},
    aiWrite: () => {},
  });
  const [aiReq, setAiReq] = useState<AiRequestState | null>(null);
  // An open AI panel belongs to the page it was opened on.
  useEffect(() => setAiReq(null), [page.id]);

  // The editor is created ONCE and reused for every page. Switching pages swaps
  // its content (below) rather than tearing down and rebuilding the instance —
  // rebuilding per navigation is racy under StrictMode and can leave the editor
  // in a non-editable state.
  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      SubpageLink,
      DatabaseEmbed,
      ResizableImage,
      Link.configure({
        openOnClick: true,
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
      Toggle,
      Columns,
      Column,
      Tabs,
      Tab,
      SlashCommands.configure({ actions: () => slashActionsRef.current }),
      Placeholder.configure({ placeholder: "Write something, or type / for blocks" }),
    ],
    content: page.content,
    onUpdate: ({ editor }) => onChangeRef.current(editor.getHTML()),
  });

  // Load the page's content when navigating to a different page. `false` keeps
  // this out of the undo history and prevents it from firing a spurious save.
  useEffect(() => {
    // Under StrictMode's dev double-mount, tiptap may hand this effect an
    // instance whose view it has already destroyed (it re-renders with a
    // fresh one, re-running this effect) — touching it would throw.
    if (!editor || editor.isDestroyed) return;
    const incoming = page.content || "";
    if (editor.getHTML() !== incoming) {
      editor.commands.setContent(incoming, false);
    }
    // Start each page with a fresh undo history, so undo can never reach back
    // into the previous page's content (setContent alone is undoable).
    const { state } = editor;
    editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: state.selection })
    );
    // updateState bypasses tiptap's dispatch, so nudge listeners (toolbar
    // undo/redo enabled state) with a no-op transaction.
    queueMicrotask(() => {
      if (!editor.isDestroyed) {
        editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  async function insertPageLink() {
    if (!editor) return;
    const pages = Object.values(store.pages).filter((p) => p.id !== page.id);
    if (pages.length === 0) return;
    const choice = await dialog.choose(
      "Link to page:",
      pages.map((p) => ({
        label: `▸ ${p.title || "Untitled"}`,
        value: p.id,
      }))
    );
    if (!choice) return;
    const target = store.pages[choice];
    if (!target) return;
    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: "subpageLink",
          attrs: { pageId: choice, title: target.title || "Untitled" },
        },
        { type: "text", text: " " },
      ])
      .run();
  }

  function insertDatabase() {
    if (!editor) return;
    // Insert an empty embed; the node view prompts for which database to show.
    editor.chain().focus().insertContent({ type: "databaseEmbed", attrs: { dbId: null } }).run();
  }

  async function insertImage() {
    if (!editor) return;
    const src = await pickImage();
    if (!src) return;
    editor.chain().focus().insertContent({ type: "resizableImage", attrs: { src } }).run();
  }

  slashActionsRef.current = {
    insertSubpage,
    insertPageLink,
    insertDatabase,
    insertImage,
    aiWrite: () => {
      if (!editor) return;
      const at = editor.state.selection.from;
      setAiReq({ mode: "write", from: at, to: at });
    },
  };

  if (!editor) return null;

  // Clicking the empty area below the text lands on the contenteditable root,
  // where ProseMirror can't resolve a caret position, so the editor never
  // focuses. Catch *those* clicks and move the cursor to the end. Crucially,
  // ignore clicks inside node views (e.g. a database embed's inputs) — those
  // must keep their own focus, or the editor would steal it back instantly.
  function focusEmptyArea(e: ReactMouseEvent<HTMLDivElement>) {
    if (!editor || editor.isFocused) return;
    const pmEl = e.currentTarget.querySelector<HTMLElement>(".ProseMirror");
    if (e.target !== e.currentTarget && e.target !== pmEl) return;
    pmEl?.focus();
    editor.commands.focus("end");
  }

  return (
    <div className="editor">
      <Toolbar
        editor={editor}
        onInsertSubpage={insertSubpage}
        onInsertPageLink={insertPageLink}
        onInsertDatabase={insertDatabase}
        onInsertImage={insertImage}
      />
      <div className="editor-content" ref={contentRef} onClick={focusEmptyArea}>
        <EditorContent editor={editor} />
        <TableControls editor={editor} containerRef={contentRef} />
        {/* Tippy moves the bubble's element to <body>. Its own wrapper keeps that
            element out of this list of siblings, or React would try to insert
            TableControls before a node that has left (insertBefore crash). */}
        <div className="notes-ai-bubble-host">
          <AiBubble
            editor={editor}
            hidden={!!aiReq}
            onAsk={() => {
              const { from, to } = editor.state.selection;
              setAiReq({ mode: "rewrite", from, to });
            }}
          />
        </div>
        {aiReq && <AiPanel key={`${aiReq.mode}${aiReq.from}`} editor={editor} request={aiReq} title={page.title} containerRef={contentRef} onClose={() => setAiReq(null)} />}
      </div>
    </div>
  );
}
