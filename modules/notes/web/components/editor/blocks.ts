import type { ChainedCommands, Editor, JSONContent, Range } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { EIconName } from "./icons";

/*
 * Every block the editor can insert, in one place: the "/" menu, the
 * block handle's "+" and "Turn into", and the toolbar's Insert menu all read
 * this list, so a block added here shows up everywhere.
 */

/** Things that need the page around the editor (stores, dialogs, AI). */
export interface BlockHost {
  insertSubpage: () => void;
  insertPageLink: () => void;
  insertDatabase: () => void;
  aiWrite: () => void;
  aiAvailable: () => boolean;
}

export type TurnInto = "text" | "h1" | "h2" | "h3" | "bullet" | "numbered" | "todo" | "toggle" | "quote" | "callout" | "code";

export interface BlockDef {
  id: string;
  title: string;
  hint: string;
  icon: EIconName;
  group: "Basic blocks" | "Media" | "Advanced" | "Pages" | "AI";
  keywords: string;
  /** Markdown shortcut or key hint shown on the right. */
  kbd?: string;
  /** When set, this block can also be a "Turn into" target. */
  turn?: TurnInto;
  hidden?: (host: BlockHost) => boolean;
  /** Schema node this block needs (left out of menus when it isn't loaded). */
  needs?: string;
  /** Inserts the block at the selection (the "/" text is already gone). */
  run: (editor: Editor, host: BlockHost) => void;
}

/**
 * Inserts block content at the cursor and leaves the caret in a paragraph
 * after it (adding one when the block was the last thing in its parent), so
 * typing can always carry on below an image, embed or divider.
 */
export function insertBlock(editor: Editor, content: JSONContent | JSONContent[]) {
  editor
    .chain()
    .focus()
    .insertContent(content)
    .command(({ tr }) => {
      const { $to } = tr.selection;
      if ($to.parent.isTextblock) return true;
      const pos = tr.selection.to;
      const $pos = tr.doc.resolve(pos);
      const next = $pos.nodeAfter;
      if (next?.isTextblock) {
        tr.setSelection(TextSelection.create(tr.doc, pos + 1));
        return true;
      }
      if (!$pos.parent.type.contentMatch.matchType(tr.doc.type.schema.nodes.paragraph) && !$pos.parent.canReplaceWith($pos.index(), $pos.index(), tr.doc.type.schema.nodes.paragraph)) return true;
      tr.insert(pos, tr.doc.type.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, pos + 1));
      return true;
    })
    .scrollIntoView()
    .run();
}

/** Applies a "Turn into" to the current selection (or `range`). */
export function turnInto(editor: Editor, to: TurnInto, range?: { from: number; to: number }) {
  let c: ChainedCommands = editor.chain().focus();
  if (range) c = c.setTextSelection(range);
  switch (to) {
    case "text":
      c = c.clearNodes();
      break;
    case "h1":
    case "h2":
    case "h3":
      c = c.clearNodes().setNode("heading", { level: Number(to[1]) });
      break;
    case "bullet":
      c = c.clearNodes().toggleBulletList();
      break;
    case "numbered":
      c = c.clearNodes().toggleOrderedList();
      break;
    case "todo":
      c = c.clearNodes().toggleTaskList();
      break;
    case "quote":
      c = c.clearNodes().wrapIn("blockquote");
      break;
    case "callout":
      c = c.clearNodes().wrapIn("callout");
      break;
    case "toggle":
      c = c.clearNodes().wrapIn("toggle");
      break;
    case "code":
      c = c.clearNodes().setNode("codeBlock");
      break;
  }
  c.run();
}

/** Which "Turn into" target describes the block the selection is in. */
export function currentTurn(editor: Editor): TurnInto {
  if (editor.isActive("codeBlock")) return "code";
  if (editor.isActive("heading", { level: 1 })) return "h1";
  if (editor.isActive("heading", { level: 2 })) return "h2";
  if (editor.isActive("heading", { level: 3 })) return "h3";
  if (editor.isActive("taskList")) return "todo";
  if (editor.isActive("orderedList")) return "numbered";
  if (editor.isActive("bulletList")) return "bullet";
  if (editor.isActive("callout")) return "callout";
  if (editor.isActive("blockquote")) return "quote";
  if (editor.isActive("toggle")) return "toggle";
  return "text";
}

const setNode = (fn: (e: Editor) => boolean) => (e: Editor) => void fn(e);

export const BLOCKS: BlockDef[] = [
  // ---- basic
  { id: "text", title: "Text", hint: "Plain paragraph", icon: "text", group: "Basic blocks", keywords: "paragraph plain p", turn: "text", run: (e) => turnInto(e, "text") },
  { id: "h1", title: "Heading 1", hint: "Big section heading", icon: "h1", group: "Basic blocks", keywords: "h1 title header", kbd: "#", turn: "h1", run: (e) => turnInto(e, "h1") },
  { id: "h2", title: "Heading 2", hint: "Medium section heading", icon: "h2", group: "Basic blocks", keywords: "h2 subtitle header", kbd: "##", turn: "h2", run: (e) => turnInto(e, "h2") },
  { id: "h3", title: "Heading 3", hint: "Small section heading", icon: "h3", group: "Basic blocks", keywords: "h3 header", kbd: "###", turn: "h3", run: (e) => turnInto(e, "h3") },
  { id: "bullet", title: "Bulleted list", hint: "A simple list", icon: "bullets", group: "Basic blocks", keywords: "ul unordered bullet list", kbd: "-", turn: "bullet", run: setNode((e) => e.chain().focus().toggleBulletList().run()) },
  { id: "numbered", title: "Numbered list", hint: "A list with numbers", icon: "numbers", group: "Basic blocks", keywords: "ol ordered numbered list", kbd: "1.", turn: "numbered", run: setNode((e) => e.chain().focus().toggleOrderedList().run()) },
  { id: "todo", title: "To-do list", hint: "Track tasks with checkboxes", icon: "todo", group: "Basic blocks", keywords: "todo task checkbox check list", kbd: "[]", turn: "todo", run: setNode((e) => e.chain().focus().toggleTaskList().run()) },
  {
    id: "toggle", title: "Toggle", hint: "Show and hide content inside", icon: "toggle", group: "Basic blocks", keywords: "toggle collapse collapsible details accordion", kbd: ">>", turn: "toggle",
    run: (e) => {
      const empty = e.state.selection.$from.parent.content.size === 0;
      if (!empty) return turnInto(e, "toggle");
      insertBlock(e, { type: "toggle", content: [{ type: "paragraph" }, { type: "paragraph" }] });
      // Caret into the toggle's title.
      const { $from } = e.state.selection;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === "toggle") {
          e.commands.setTextSelection($from.before(d) + 2);
          return;
        }
      }
    },
  },
  { id: "quote", title: "Quote", hint: "Capture a quotation", icon: "quote", group: "Basic blocks", keywords: "blockquote quote citation", kbd: ">", turn: "quote", run: (e) => turnInto(e, "quote") },
  {
    id: "callout", needs: "callout", title: "Callout", hint: "Make writing stand out", icon: "callout", group: "Basic blocks", keywords: "callout info note tip warning alert box admonition", turn: "callout",
    run: (e) => turnInto(e, "callout"),
  },
  { id: "divider", title: "Divider", hint: "Separate sections", icon: "divider", group: "Basic blocks", keywords: "hr rule separator line divider", kbd: "---", run: setNode((e) => e.chain().focus().setHorizontalRule().run()) },
  { id: "code", title: "Code", hint: "Code with highlighting", icon: "code", group: "Basic blocks", keywords: "code snippet pre program", kbd: "```", turn: "code", run: setNode((e) => e.chain().focus().setCodeBlock().run()) },

  // ---- media
  { id: "image", title: "Image", hint: "Upload or link an image", icon: "image", group: "Media", keywords: "image picture photo img upload", run: (e) => insertBlock(e, { type: "resizableImage", attrs: { src: null } }) },
  { id: "video", needs: "videoEmbed", title: "Video", hint: "YouTube, Vimeo or a video file", icon: "video", group: "Media", keywords: "video youtube vimeo embed movie mp4", run: (e) => insertBlock(e, { type: "videoEmbed", attrs: { src: null } }) },
  { id: "file", needs: "fileBlock", title: "File", hint: "Upload a file to download later", icon: "paperclip", group: "Media", keywords: "file attachment upload pdf document", run: (e) => insertBlock(e, { type: "fileBlock", attrs: { src: null } }) },

  // ---- advanced
  { id: "table", title: "Table", hint: "Rows and columns", icon: "table", group: "Advanced", keywords: "table grid rows columns spreadsheet", run: setNode((e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()) },
  {
    id: "columns2", title: "2 columns", hint: "Side-by-side layout", icon: "columns", group: "Advanced", keywords: "columns layout side by side grid two",
    run: (e) => insertBlock(e, { type: "columns", attrs: { borders: false }, content: [{ type: "column", content: [{ type: "paragraph" }] }, { type: "column", content: [{ type: "paragraph" }] }] }),
  },
  {
    id: "columns3", title: "3 columns", hint: "Three-column layout", icon: "columns", group: "Advanced", keywords: "columns layout grid three",
    run: (e) => insertBlock(e, { type: "columns", attrs: { borders: false }, content: [0, 1, 2].map(() => ({ type: "column", content: [{ type: "paragraph" }] })) }),
  },
  {
    id: "tabs", title: "Tabs", hint: "Tabbed sections", icon: "tabs", group: "Advanced", keywords: "tabs tabbed sections",
    run: (e) =>
      insertBlock(e, {
        type: "tabs",
        attrs: { active: 0 },
        content: [
          { type: "tab", attrs: { label: "Tab 1" }, content: [{ type: "paragraph" }] },
          { type: "tab", attrs: { label: "Tab 2" }, content: [{ type: "paragraph" }] },
        ],
      }),
  },
  { id: "toc", needs: "tableOfContents", title: "Table of contents", hint: "Links to this page's headings", icon: "toc", group: "Advanced", keywords: "toc table of contents outline headings index", run: (e) => insertBlock(e, { type: "tableOfContents" }) },
  { id: "math", needs: "mathBlock", title: "Equation", hint: "Block of LaTeX maths", icon: "math", group: "Advanced", keywords: "math equation latex katex formula tex", kbd: "$$", run: (e) => insertBlock(e, { type: "mathBlock", attrs: { latex: "" } }) },
  { id: "math-inline", needs: "mathInline", title: "Inline equation", hint: "LaTeX inside a line", icon: "math", group: "Advanced", keywords: "math inline equation latex formula", kbd: "$x$", run: (e) => void e.chain().focus().insertContent({ type: "mathInline", attrs: { latex: "" } }).run() },

  // ---- pages
  { id: "subpage", title: "Page", hint: "New page inside this one", icon: "page-plus", group: "Pages", keywords: "page subpage child new", run: (_e, h) => h.insertSubpage() },
  { id: "link", title: "Link to a page or app", hint: "A page, project, artist, bookmark…", icon: "link", group: "Pages", keywords: "link mention page reference app bookmark outfit artist project item", kbd: "[[", run: (_e, h) => h.insertPageLink() },
  { id: "list", title: "List", hint: "Embed one of your lists", icon: "list", group: "Pages", keywords: "list table database db embed tasks", run: (_e, h) => h.insertDatabase() },

  // ---- AI
  { id: "ai", title: "Write with AI", hint: "Ask your AI to write here", icon: "sparkle", group: "AI", keywords: "ai write generate draft gpt claude assistant", hidden: (h) => !h.aiAvailable(), run: (_e, h) => h.aiWrite() },
];

export const TURN_TARGETS = BLOCKS.filter((b) => b.turn);

/** The blocks this editor can offer right now. */
export function availableBlocks(editor: Editor, host: BlockHost, list: BlockDef[] = BLOCKS): BlockDef[] {
  const nodes = editor.schema.nodes;
  return list.filter((b) => (!b.needs || !!nodes[b.needs]) && !b.hidden?.(host));
}

/** Runs a block from the "/" menu: removes the typed command first. */
export function runFromSlash(editor: Editor, range: Range, block: BlockDef, host: BlockHost) {
  editor.chain().focus().deleteRange(range).run();
  block.run(editor, host);
}
