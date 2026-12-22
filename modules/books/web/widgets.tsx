import { useEffect, useMemo, useState } from "react";
import {
  boolConf,
  numConf,
  oneOf,
  SettingNumber,
  SettingSegmented,
  SettingToggle,
  useFitRows,
  useRouter,
  useWidgetChrome,
  useWidgetSize,
  useWidgetTitle,
  WidgetEmpty,
  WidgetHeader,
  WidgetSkeleton,
  type WidgetProps,
} from "@cortex/core";
import "./books.css";
import "./widgets.css";
import { readShare, type LibraryBook } from "../shared/types";
import { useBookActions, useLibrary } from "./data";
import { Cover } from "./views";

/*
 * Books widgets for Home dashboards: what you're reading (with the page box),
 * what's next or recently finished, and a yearly reading goal.
 */

const SOURCES = ["reading", "want", "read"] as const;
type Source = (typeof SOURCES)[number];
const SOURCE_LABEL: Record<Source, string> = { reading: "Currently reading", want: "Want to read", read: "Recently read" };
const SOURCE_EMPTY: Record<Source, [string, string]> = {
  reading: ["Nothing on the go", "Mark a book as Reading to see it here."],
  want: ["No books saved", "Books you want to read appear here."],
  read: ["No finished books", "Books you finish appear here."],
};

function booksFor(all: LibraryBook[], source: Source) {
  const list = all.filter((b) => b.status === source);
  if (source === "read") return list.sort((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt));
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function PageBox({ b }: { b: LibraryBook }) {
  const act = useBookActions();
  const [page, setPage] = useState(String(b.progress || ""));
  useEffect(() => setPage(String(b.progress || "")), [b.progress]);
  const save = () => {
    const n = Math.max(0, Math.round(Number(page) || 0));
    if (n === b.progress) return;
    if (b.pages && n >= b.pages) void act.setStatus(b.key, "read");
    else void act.update(b.key, { progress: n });
  };
  return (
    <label className="bkw-page" onClick={(e) => e.stopPropagation()}>
      <input className="bkw-page__input" inputMode="numeric" value={page} placeholder="0" onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} onBlur={save} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} aria-label={`Page you're on in ${b.title}`} />
      {b.pages ? <span>/ {b.pages}</span> : <span>pages</span>}
    </label>
  );
}

function Bar({ share }: { share: number | null }) {
  if (share === null) return null;
  return (
    <span className="bkw-bar" role="img" aria-label={`${Math.round(share * 100)}% read`}>
      <span style={{ width: `${share * 100}%` }} />
    </span>
  );
}

export function ReadingWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const q = useLibrary();
  const source = oneOf(widget.config, "source", SOURCES);
  const layout = oneOf(widget.config, "layout", ["auto", "list", "covers"] as const);
  const pageBox = boolConf(widget.config, "pages", true) && source === "reading";
  const { width, height } = useWidgetSize();
  const showHead = useWidgetTitle("x") !== null;
  const books = useMemo(() => booksFor(q.data ?? [], source), [q.data, source]);
  const fit = useFitRows(60, 36, books.length, { fallback: 3 });
  if (q.isPending) return <WidgetSkeleton />;
  const open = (b: LibraryBook) => !preview && navigate(`/books/w/${b.key}`);
  const header = <WidgetHeader title={SOURCE_LABEL[source]} to={`/books/library?status=${source}`} meta={books.length > 1 ? books.length : undefined} />;
  if (!books.length) {
    const [t, h] = SOURCE_EMPTY[source];
    return (
      <>
        {header}
        <WidgetEmpty icon="book" title={t} hint={h} />
      </>
    );
  }

  // One book with room to spare: a large cover beside the details.
  const focus = layout !== "covers" && (layout === "auto" ? books.length === 1 || (height >= 220 && width >= 300 && fit < 3) : false) && height >= 150;
  if (focus) {
    const b = books[0]!;
    const share = readShare(b);
    return (
      <>
        {header}
        <div className="bkw-focus" role="button" tabIndex={0} onClick={() => open(b)} onKeyDown={(e) => e.key === "Enter" && open(b)}>
          <Cover book={b} size="M" className="bkw-focus__cover" />
          <span className="bkw-focus__text">
            <strong className="bkw-focus__title">{b.title}</strong>
            <span className="bkw-focus__author">{b.authors.join(", ")}</span>
            {source === "reading" && (
              <span className="bkw-focus__progress">
                <Bar share={share} />
                <span className="bkw-focus__meta">
                  {share !== null && <span>{Math.round(share * 100)}%</span>}
                  {pageBox && <PageBox b={b} />}
                </span>
              </span>
            )}
            {books.length > 1 && <span className="wg-more bkw-focus__more">+{books.length - 1} more</span>}
          </span>
        </div>
      </>
    );
  }

  if (layout === "covers" || (layout === "auto" && source !== "reading" && height >= 150)) {
    const availW = Math.max(0, (width || 400) - 32);
    const availH = Math.max(0, (height || 200) - (showHead ? 36 : 12) - 12);
    const coverW = Math.min(110, Math.max(44, availH / 1.5));
    const cols = Math.max(1, Math.floor((availW + 8) / (coverW + 8)));
    return (
      <>
        {header}
        <div className="bkw-covers" style={{ gridTemplateColumns: `repeat(${cols}, ${coverW}px)` }}>
          {books.slice(0, cols).map((b) => (
            <button key={b.key} type="button" className="bkw-covers__item" title={`${b.title}${b.authors[0] ? ` · ${b.authors[0]}` : ""}`} onClick={() => open(b)}>
              <Cover book={b} size="M" />
              {source === "reading" && <Bar share={readShare(b)} />}
            </button>
          ))}
        </div>
      </>
    );
  }

  const rows = books.slice(0, fit);
  return (
    <>
      {header}
      <div className="wg-rows">
        {rows.map((b) => (
          <div key={b.key} className="bkw-row" role="button" tabIndex={0} onClick={() => open(b)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open(b)}>
            <Cover book={b} size="S" className="bkw-row__cover" />
            <span className="bkw-row__text">
              <span className="wg-row__main">{b.title}</span>
              <span className="bkw-row__author">{b.authors.join(", ")}</span>
              {source === "reading" && <Bar share={readShare(b)} />}
            </span>
            {pageBox && width >= 300 && <PageBox b={b} />}
          </div>
        ))}
        {books.length > rows.length && <span className="wg-more">+{books.length - rows.length} more</span>}
      </div>
    </>
  );
}

export function ReadingConfig({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const source = oneOf(widget.config, "source", SOURCES);
  return (
    <>
      <SettingSegmented label="Show" value={source} onChange={(v) => set({ source: v })} options={[{ value: "reading", label: "Reading" }, { value: "want", label: "Want to read" }, { value: "read", label: "Read" }]} />
      <SettingSegmented label="Layout" value={oneOf(widget.config, "layout", ["auto", "list", "covers"] as const)} onChange={(v) => set({ layout: v })} options={[{ value: "auto", label: "Auto" }, { value: "list", label: "List" }, { value: "covers", label: "Covers" }]} />
      {source === "reading" && <SettingToggle label="Page box" hint="Update the page you're on from the dashboard." checked={boolConf(widget.config, "pages", true)} onChange={(v) => set({ pages: v })} />}
    </>
  );
}

/* ---------------------------------------------------------------- Goal */

export function GoalWidget({ widget }: WidgetProps) {
  const q = useLibrary();
  const goal = numConf(widget.config, "goal", 12, 1, 365);
  const showCovers = boolConf(widget.config, "covers", true);
  const label = useWidgetTitle(`Reading goal · ${new Date().getFullYear()}`);
  const { width, height } = useWidgetSize();
  const year = String(new Date().getFullYear());
  const read = useMemo(() => (q.data ?? []).filter((b) => b.status === "read" && (b.finishedAt ?? "").startsWith(year)).sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? "")), [q.data, year]);
  if (q.isPending) return <WidgetSkeleton rows={2} />;
  const now = new Date();
  const dayOfYear = (now.getTime() - new Date(now.getFullYear(), 0, 1).getTime()) / 86_400_000;
  const expected = (goal * dayOfYear) / 365;
  const diff = Math.round(read.length - expected);
  const status = read.length >= goal ? "Goal reached" : diff >= 0 ? (diff ? `${diff} ahead` : "On track") : `${-diff} behind`;
  const share = Math.min(1, read.length / goal);
  const ring = Math.max(48, Math.min(height - (label ? 56 : 32), width * 0.42, 140));
  const r = 44;
  const c = 2 * Math.PI * r;
  const coversRoom = showCovers && width >= 360 && height >= 150;
  return (
    <div className="bkw-goal">
      {label && <span className="bkw-goal__label">{label}</span>}
      <div className="bkw-goal__body">
        <svg className="bkw-goal__ring" viewBox="0 0 100 100" style={{ width: ring, height: ring }} aria-hidden>
          <circle cx="50" cy="50" r={r} className="bkw-goal__track" />
          <circle cx="50" cy="50" r={r} className="bkw-goal__fill" strokeDasharray={`${c * share} ${c}`} transform="rotate(-90 50 50)" />
        </svg>
        <div className="bkw-goal__text">
          <span className="bkw-goal__figure" style={{ fontSize: Math.max(20, Math.min(56, ring * 0.36)) }}>
            {read.length}
            <small>/ {goal}</small>
          </span>
          <span className={`bkw-goal__status${diff < 0 && read.length < goal ? " is-behind" : ""}`}>{status}</span>
        </div>
        {coversRoom && read.length > 0 && (
          <div className="bkw-goal__covers">
            {read.slice(0, Math.max(1, Math.floor((width - ring - 220) / 36))).map((b) => (
              <Cover key={b.key} book={b} size="S" className="bkw-goal__cover" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function GoalConfig({ widget, dash }: WidgetProps) {
  return (
    <>
      <SettingNumber label="Books this year" value={numConf(widget.config, "goal", 12, 1, 365)} min={1} max={365} onChange={(v) => dash.patchWidget(widget.id, { goal: v })} />
      <SettingToggle label="Covers of finished books" hint="When the widget is wide enough." checked={boolConf(widget.config, "covers", true)} onChange={(v) => dash.patchWidget(widget.id, { covers: v })} />
    </>
  );
}
