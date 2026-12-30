import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { StoredImg, pickImage, storeImageFile } from "@cortex/core";
import { EIcon, type EIconName } from "./editor/icons";
import { MediaPlaceholder, normalizeUrl } from "./editor/MediaPlaceholder";

export const ASPECTS = ["original", "1:1", "4:3", "16:9"] as const;
type Aspect = (typeof ASPECTS)[number];
type Align = "left" | "center" | "right";

const ASPECT_RATIO: Record<Aspect, string | undefined> = {
  original: undefined,
  "1:1": "1 / 1",
  "4:3": "4 / 3",
  "16:9": "16 / 9",
};

/** Events on these parts belong to the node view, not ProseMirror. */
const OWN = "[data-nx-own]";

function ImageView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const src = node.attrs.src as string | null;
  const width = node.attrs.width as number;
  const aspect = (node.attrs.aspect as Aspect) ?? "original";
  const align = (node.attrs.align as Align) ?? "left";
  const caption = (node.attrs.caption as string) ?? "";
  const [captioning, setCaptioning] = useState(false);
  const ratio = ASPECT_RATIO[aspect];

  if (!src) {
    return (
      <NodeViewWrapper className="nx-media" data-nx-own="" contentEditable={false}>
        <MediaPlaceholder
          icon="image"
          label="Image"
          accept="image/*"
          uploadLabel="Upload image"
          linkPlaceholder="Paste an image link"
          onFile={async (file) => {
            if (!file.type.startsWith("image/")) return "That file isn't an image";
            updateAttributes({ src: await storeImageFile(file) });
          }}
          onLink={(raw) => {
            const u = normalizeUrl(raw);
            if (!u) return "Use an http or https link";
            updateAttributes({ src: u.href });
          }}
          onSearch={async () => {
            const ref = await pickImage({ tab: "search" });
            if (ref) updateAttributes({ src: ref });
          }}
          onRemove={deleteNode}
        />
      </NodeViewWrapper>
    );
  }

  function startResize(e: ReactMouseEvent, side: "left" | "right") {
    e.preventDefault();
    e.stopPropagation();
    const frame = (e.currentTarget as HTMLElement).closest(".nx-img__frame") as HTMLElement | null;
    const max = frame?.parentElement?.clientWidth ?? 2000;
    const startX = e.clientX;
    const startW = frame?.offsetWidth ?? width;
    // Centred images grow on both sides, so the pointer keeps its edge.
    const k = (align === "center" ? 2 : 1) * (side === "left" ? -1 : 1);
    const onMove = (ev: MouseEvent) => updateAttributes({ width: Math.max(80, Math.min(max, Math.round(startW + (ev.clientX - startX) * k))) });
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.classList.remove("nx-resizing");
    };
    document.body.classList.add("nx-resizing");
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  const showCaption = captioning || caption.length > 0;
  return (
    <NodeViewWrapper className={`nx-img nx-img--${align}${selected ? " is-selected" : ""}`} contentEditable={false}>
      <div className="nx-img__frame" style={{ width: `${width}px` }}>
        {ratio ? (
          <div className="nx-img__crop" style={{ aspectRatio: ratio }}>
            <StoredImg src={src} className="nx-img__img nx-img__img--cover" alt={caption} draggable={false} />
          </div>
        ) : (
          <StoredImg src={src} className="nx-img__img" alt={caption} draggable={false} />
        )}
        {editor.isEditable && (
          <>
            <div className="nx-img__bar" data-nx-own="">
              {(["left", "center", "right"] as const).map((a) => (
                <button key={a} type="button" className="nx-img__btn" aria-pressed={align === a} title={`Align ${a}`} onClick={() => updateAttributes({ align: a })}>
                  <EIcon name={`align-${a}` as EIconName} size={14} />
                </button>
              ))}
              <span className="nx-img__sep" />
              {ASPECTS.map((a) => (
                <button key={a} type="button" className="nx-img__btn nx-img__btn--text" aria-pressed={aspect === a} title={a === "original" ? "Original shape" : `Crop to ${a}`} onClick={() => updateAttributes({ aspect: a })}>
                  {a === "original" ? "Orig" : a}
                </button>
              ))}
              <span className="nx-img__sep" />
              <button type="button" className="nx-img__btn" title="Caption" aria-pressed={showCaption} onClick={() => setCaptioning(true)}>
                <EIcon name="caption" size={14} />
              </button>
              <button type="button" className="nx-img__btn" title="Full width" onClick={() => updateAttributes({ width: 2000 })}>
                <EIcon name="wide" size={14} />
              </button>
              <button type="button" className="nx-img__btn nx-img__btn--danger" title="Delete image" onClick={() => deleteNode()}>
                <EIcon name="trash" size={14} />
              </button>
            </div>
            <span className="nx-img__handle nx-img__handle--left" data-nx-own="" onMouseDown={(e) => startResize(e, "left")} />
            <span className="nx-img__handle nx-img__handle--right" data-nx-own="" onMouseDown={(e) => startResize(e, "right")} />
          </>
        )}
      </div>
      {showCaption && (
        <input
          className="nx-img__caption"
          data-nx-own=""
          value={caption}
          placeholder="Write a caption"
          readOnly={!editor.isEditable}
          autoFocus={captioning && !caption}
          onChange={(e) => updateAttributes({ caption: e.target.value })}
          onBlur={() => setCaptioning(false)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              editor.commands.focus();
            }
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

/** Block image: upload or link, drag-to-resize, alignment, crop and caption. */
export const ResizableImage = Node.create({
  name: "resizableImage",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      // Stored as data-src: Tiptap serialises with the live document, and a
      // real `src` would make the browser fetch the raw `cortex-file:` ref on
      // every save. Older content with a plain `src` still parses.
      src: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-src") ?? el.getAttribute("src"),
        renderHTML: (attrs) => (attrs.src ? { "data-src": attrs.src } : {}),
      },
      width: {
        default: 420,
        parseHTML: (el) => {
          const w = parseInt(el.getAttribute("data-width") ?? "", 10);
          return Number.isFinite(w) && w > 0 ? w : 420;
        },
        renderHTML: (attrs) => ({ "data-width": attrs.width }),
      },
      aspect: {
        default: "original",
        parseHTML: (el) => {
          const a = el.getAttribute("data-aspect");
          return (ASPECTS as readonly string[]).includes(a ?? "") ? a : "original";
        },
        renderHTML: (attrs) => ({ "data-aspect": attrs.aspect }),
      },
      align: {
        default: "left",
        parseHTML: (el) => (["left", "center", "right"].includes(el.getAttribute("data-align") ?? "") ? el.getAttribute("data-align") : "left"),
        renderHTML: (attrs) => (attrs.align && attrs.align !== "left" ? { "data-align": attrs.align } : {}),
      },
      caption: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-caption") ?? "",
        renderHTML: (attrs) => (attrs.caption ? { "data-caption": attrs.caption } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "img[data-src]" }, { tag: "img[src]" }, { tag: "div[data-image-placeholder]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    if (!node.attrs.src) return ["div", { "data-image-placeholder": "" }];
    return ["img", mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageView, {
      stopEvent: ({ event }) => {
        const t = event.target as Element | null;
        return !!t?.closest?.(OWN);
      },
    });
  },
});
