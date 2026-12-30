import { useMemo, useState } from "react";
import { useRouter } from "@cortex/core";
import { Button, Segmented } from "hexium";
import type { LibraryBook } from "../shared/types";
import { useLibrary } from "./data";
import { BASE, BookGrid, Frame } from "./views";
import { hash, spineColour, useCoverColours, usePalette, type SpinePalette } from "./palettes";

/*
 * My library: the books you've read standing on shelves. A spine's height and
 * thickness come from the page count and its colour from the title, so the
 * same book always looks the same; the palette is a Books setting (palettes.ts).
 * Each spine sits in a fixed-height slot so every row lines up with a shelf.
 */

export function spineStyle(b: Pick<LibraryBook, "key" | "title" | "pages">, palette: SpinePalette, cover?: string | null): React.CSSProperties {
  const h = hash(b.key + b.title);
  const pages = b.pages ?? 280;
  const c = spineColour(palette, h, cover);
  return {
    height: `${Math.round(150 + Math.min(1, pages / 900) * 48 + ((h >> 4) % 18))}px`,
    width: `${Math.round(22 + Math.min(1, pages / 1000) * 30)}px`,
    ["--spine" as string]: c.bg,
    ...(c.ink ? { ["--spine-ink" as string]: c.ink } : {}),
  };
}

type Group = "all" | "year" | "author";

export function Shelves() {
  const { navigate } = useRouter();
  const lib = useLibrary();
  const [view, setView] = useState<"spines" | "covers">("spines");
  const [group, setGroup] = useState<Group>("year");
  const { palette } = usePalette();
  const read = useMemo(() => (lib.data ?? []).filter((b) => b.status === "read").sort((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt)), [lib.data]);
  const covers = useCoverColours(
    read.map((b) => b.coverId),
    palette === "cover" && view === "spines",
  );
  const groups = useMemo(() => {
    if (group === "all") return [{ label: "", books: read }];
    const m = new Map<string, LibraryBook[]>();
    for (const b of group === "year" ? read : [...read].sort((x, y) => (x.authors[0] ?? "").localeCompare(y.authors[0] ?? ""))) {
      const k = group === "year" ? (b.finishedAt?.slice(0, 4) ?? "Undated") : (b.authors[0] ?? "Unknown author");
      (m.get(k) ?? m.set(k, []).get(k)!).push(b);
    }
    return [...m].map(([label, books]) => ({ label, books }));
  }, [read, group]);

  return (
    <Frame crumbs={["Books", "My library"]}>
      <div className="bk-toolbar">
        <Segmented size="sm" fold="always" aria-label="Group" value={group} onChange={(v) => setGroup(v as Group)} options={[{ value: "year", label: "Year" }, { value: "author", label: "Author" }, { value: "all", label: "All" }]} />
        <Segmented size="sm" aria-label="View" value={view} onChange={(v) => setView(v as typeof view)} options={[{ value: "spines", label: "Shelves" }, { value: "covers", label: "Covers" }]} />
        {view === "spines" && (
          <Button size="sm" variant="ghost" icon="sliders" className="bk-toolbar__end" title="Spine colours (Settings)" onClick={() => navigate("/settings/books/library")}>
            Colours
          </Button>
        )}
      </div>
      {lib.isSuccess && read.length === 0 && <p className="bk-muted">Books you mark as read show up here on your shelves.</p>}
      {groups.map((g) => (
        <section key={g.label || "all"} className="bk-shelfgroup">
          {g.label && (
            <h2 className="cx-label">
              {g.label} · {g.books.length}
            </h2>
          )}
          {view === "covers" ? (
            <BookGrid books={g.books} />
          ) : (
            <div className="bk-shelf" role="list">
              {g.books.map((b) => (
                <div key={b.key} className="bk-slot" role="listitem">
                  <button type="button" className="bk-spine" style={spineStyle(b, palette, b.coverId ? covers[b.coverId] : null)} title={`${b.title}${b.authors[0] ? ` · ${b.authors[0]}` : ""}`} onClick={() => navigate(`${BASE}/w/${b.key}`)}>
                    <span className="bk-spine__title">{b.title}</span>
                    {b.authors[0] && <span className="bk-spine__author">{b.authors[0].split(" ").slice(-1)[0]}</span>}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </Frame>
  );
}
