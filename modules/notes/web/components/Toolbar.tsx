import { useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { EIcon } from "./editor/icons";
import { Menu, Popover, type MenuEntry } from "./editor/Popover";
import { availableBlocks, type BlockHost } from "./editor/blocks";
import { ColorButton, FBtn, MARKS, TurnIntoButton, linkRequest } from "./editor/Format";
import type { LinkEditRequest } from "./editor/LinkPopover";

/*
 * The formatting toolbar: one quiet row that sticks to the top of the page
 * while you scroll. Grouped: history · block type · marks, link, colour ·
 * lists · insert · find. Optional (the page's top bar toggles it); the "/"
 * menu, the block handle and the selection bubble cover the same ground.
 */

interface Props {
  editor: Editor;
  host: BlockHost;
  onLink: (r: LinkEditRequest) => void;
  onFind: () => void;
  findOpen: boolean;
}

export function Toolbar({ editor, host, onLink, onFind, findOpen }: Props) {
  const [insertOpen, setInsertOpen] = useState(false);
  const insertRef = useRef<HTMLButtonElement>(null);

  const insertEntries = (): MenuEntry[] => {
    const blocks = availableBlocks(editor, host).filter((b) => !["text", "h1", "h2", "h3", "bullet", "numbered", "todo"].includes(b.id));
    const out: MenuEntry[] = [];
    let group = "";
    for (const b of blocks) {
      if (b.group !== group) {
        group = b.group;
        if (out.length) out.push({ key: `s-${group}`, separator: true });
        out.push({ key: `h-${group}`, heading: group });
      }
      out.push({ key: b.id, label: b.title, icon: b.icon, kbd: b.kbd, onSelect: () => b.run(editor, host) });
    }
    return out;
  };

  return (
    <div className="nx-toolbar" role="toolbar" aria-label="Formatting">
      <div className="nx-toolbar__group">
        <FBtn label="Undo" keys="Mod+Z" icon="undo" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()} />
        <FBtn label="Redo" keys="Mod+Shift+Z" icon="redo" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()} />
      </div>
      <span className="nx-sep" />
      <div className="nx-toolbar__group">
        <TurnIntoButton editor={editor} />
      </div>
      <span className="nx-sep" />
      <div className="nx-toolbar__group">
        {MARKS.map((m) => (
          <FBtn key={m.id} label={m.label} keys={m.keys} icon={m.icon} active={m.active(editor)} onClick={() => m.run(editor)} />
        ))}
        <FBtn label="Link" keys="Mod+K" icon="link" active={editor.isActive("link")} onClick={() => onLink(linkRequest(editor))} />
        <ColorButton editor={editor} />
      </div>
      <span className="nx-sep" />
      <div className="nx-toolbar__group">
        <FBtn label="Bulleted list" icon="bullets" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()} />
        <FBtn label="Numbered list" icon="numbers" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
        <FBtn label="To-do list" icon="todo" active={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()} />
      </div>
      <span className="nx-sep" />
      <div className="nx-toolbar__group">
        <FBtn btnRef={insertRef} label="Insert block" className="nx-fbtn--wide" active={insertOpen} expanded={insertOpen} onClick={() => setInsertOpen(!insertOpen)}>
          <EIcon name="plus" size={16} />
          <span className="nx-fbtn__text">Insert</span>
          <EIcon name="chevron-down" size={12} />
        </FBtn>
      </div>
      <span className="nx-toolbar__spacer" />
      <FBtn label="Find and replace" keys="Mod+F" icon="search" active={findOpen} onClick={onFind} />
      {insertOpen && (
        <Popover anchor={insertRef.current!} onClose={() => setInsertOpen(false)} ignore={[insertRef.current]} label="Insert block">
          <Menu entries={insertEntries()} onClose={() => setInsertOpen(false)} className="nx-mlist--tall" />
        </Popover>
      )}
    </div>
  );
}
