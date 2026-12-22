import { useMemo, useState } from "react";
import { uses12Hour, boolConf, oneOf, SettingSegmented, SettingSelect, SettingText, SettingToggle, strConf, useFitRows, useWidgetChrome, useWidgetSize, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import { LazyIcon } from "@cortex/icons/lazy";
import { dateLocale, Button } from "@cortex/ui";
import "./widgets.css";
import { useNav, useStoreContext } from "./context";
import type { Page } from "./types";

/*
 * Notes widgets for Home dashboards: recent or favourite pages, and a quick
 * capture box that makes a new page or adds to an existing one. They read
 * the Notes store the module Provider keeps loaded.
 */

/** Plain text from page HTML, for one-line excerpts. */
function excerpt(html: string, max = 140): string {
  return html
    .replace(/<(br|\/p|\/h\d|\/li)[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function ago(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 1440) return `${Math.round(min / 60)}h`;
  if (min < 10_080) return `${Math.round(min / 1440)}d`;
  return new Date(ms).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
}

const SOURCES = ["recent", "favourites", "created"] as const;
type Source = (typeof SOURCES)[number];
const SOURCE_LABEL: Record<Source, string> = { recent: "Recent notes", favourites: "Favourite notes", created: "New notes" };

function PagesWidget({ widget, source: fixed }: WidgetProps & { source: Source }) {
  const store = useStoreContext();
  const nav = useNav();
  const { preview } = useWidgetChrome();
  const source = oneOf(widget.config, "source", [fixed, ...SOURCES.filter((s) => s !== fixed)] as const);
  const showExcerpt = boolConf(widget.config, "excerpt", false);
  const { width } = useWidgetSize();
  const rich = showExcerpt && width >= 240;
  const pages = useMemo(() => {
    const all = Object.values(store.pages).filter((p) => !p.template);
    if (source === "favourites") return all.filter((p) => p.favourite).sort((a, b) => b.updatedAt - a.updatedAt);
    if (source === "created") return all.sort((a, b) => b.createdAt - a.createdAt);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [store.pages, source]);
  const fit = useFitRows(rich ? 52 : 32, 36, pages.length, { fallback: 6 });
  if (!store.loaded) return <WidgetSkeleton />;
  const shown = pages.slice(0, fit);
  const open = (p: Page) => !preview && nav.openPage(p.id);
  return (
    <>
      <WidgetHeader title={SOURCE_LABEL[source]} to={source === "favourites" ? "/notes/favourites" : "/notes/recents"} />
      {shown.length === 0 ? (
        <WidgetEmpty icon={source === "favourites" ? "star" : "note"} title={source === "favourites" ? "No favourites yet" : "No notes yet"} hint={source === "favourites" ? "Star a page in Notes to pin it here." : "Pages you write in Notes appear here."} />
      ) : (
        <div className="wg-rows">
          {shown.map((p) => (
            <button key={p.id} type="button" className={`wg-row ntw-row${rich ? " ntw-row--rich" : ""}`} onClick={() => open(p)}>
              <span className="ntw-icon" style={p.iconColor ? { color: `var(--sel-${p.iconColor})` } : undefined}>
                <LazyIcon name={p.icon || "file-text"} size={15} />
              </span>
              <span className="ntw-text">
                <span className="wg-row__main">{p.title || "Untitled"}</span>
                {rich && <span className="ntw-excerpt">{excerpt(p.content) || "Empty page"}</span>}
              </span>
              <span className="wg-row__sub">{ago(source === "created" ? p.createdAt : p.updatedAt)}</span>
            </button>
          ))}
          {pages.length > shown.length && <span className="wg-more">+{pages.length - shown.length} more</span>}
        </div>
      )}
    </>
  );
}

export const RecentNotesWidget = (p: WidgetProps) => <PagesWidget {...p} source="recent" />;
export const FavouriteNotesWidget = (p: WidgetProps) => <PagesWidget {...p} source="favourites" />;

function pagesConfig(fixed: Source) {
  return function PagesConfig({ widget, dash }: WidgetProps) {
    return (
      <>
        <SettingSegmented label="Show" value={oneOf(widget.config, "source", [fixed, ...SOURCES.filter((s) => s !== fixed)] as const)} onChange={(v) => dash.patchWidget(widget.id, { source: v })} options={[{ value: "recent", label: "Edited" }, { value: "created", label: "Created" }, { value: "favourites", label: "Favourites" }]} />
        <SettingToggle label="First line of each page" hint="Shown when the widget is wide enough." checked={boolConf(widget.config, "excerpt", false)} onChange={(v) => dash.patchWidget(widget.id, { excerpt: v })} />
      </>
    );
  };
}

export const RecentNotesConfig = pagesConfig("recent");
export const FavouriteNotesConfig = pagesConfig("favourites");

/* ------------------------------------------------------------- Capture */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`)
    .join("");

export function CaptureWidget({ widget }: WidgetProps) {
  const store = useStoreContext();
  const nav = useNav();
  const { preview } = useWidgetChrome();
  const target = strConf(widget.config, "pageId");
  const page = target ? store.pages[target] : undefined;
  const stamp = boolConf(widget.config, "stamp", true);
  const placeholder = strConf(widget.config, "placeholder") || (page ? `Add to ${page.title || "Untitled"}` : "Write a note");
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const { height } = useWidgetSize();
  if (!store.loaded) return <WidgetSkeleton />;
  const save = () => {
    const body = text.trim();
    if (!body || preview) return;
    if (page) {
      const when = stamp ? `<p><strong>${esc(new Date().toLocaleString(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: uses12Hour() }))}</strong></p>` : "";
      store.updatePage(page.id, { content: `${page.content}${when}${toHtml(body)}` });
      setSaved(page.id);
    } else {
      const [first, ...rest] = body.split("\n");
      const title = first!.slice(0, 120);
      const restText = (first!.length > 120 ? first!.slice(120) + "\n" : "") + rest.join("\n");
      const id = store.createPage(null, title, { content: restText.trim() ? toHtml(restText.trim()) : "" });
      setSaved(id);
    }
    setText("");
  };
  return (
    <div className="ntw-capture">
      <WidgetHeader title={page ? page.title || "Untitled" : "Quick note"} onOpen={page ? () => nav.openPage(page.id) : undefined} />
      <textarea
        className="ntw-capture__input"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          setSaved(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
        aria-label={placeholder}
      />
      <div className="ntw-capture__foot">
        {saved ? (
          <button type="button" className="ntw-capture__saved" onClick={() => nav.openPage(saved)}>
            Saved · open
          </button>
        ) : (
          height >= 140 && <span className="ntw-capture__hint">Ctrl+Enter to save</span>
        )}
        <Button size="sm" variant="primary" disabled={!text.trim()} onClick={save}>
          {page ? "Add" : "Save note"}
        </Button>
      </div>
    </div>
  );
}

export function CaptureConfig({ widget, dash }: WidgetProps) {
  const store = useStoreContext();
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const pages = Object.values(store.pages)
    .filter((p) => !p.template)
    .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  const target = strConf(widget.config, "pageId");
  return (
    <>
      <SettingSelect label="Save to" value={target} onChange={(v) => set({ pageId: v })} options={[{ value: "", label: "A new page each time" }, ...pages.map((p) => ({ value: p.id, label: p.title || "Untitled", group: "Add to the end of" }))]} />
      {target && <SettingToggle label="Date each entry" checked={boolConf(widget.config, "stamp", true)} onChange={(v) => set({ stamp: v })} />}
      <SettingText label="Placeholder" value={strConf(widget.config, "placeholder")} placeholder={target ? "Add to page" : "Write a note"} onChange={(v) => set({ placeholder: v })} commitOnBlur maxLength={80} />
    </>
  );
}
