import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKey } from "react";
import { PageFrame, storedSrc, storeImageFile, useRouter } from "@cortex/core";
import { Button, Icon, Segmented } from "hexium";
import { findLinks } from "../shared/links";
import { copyModes, KIND_LABELS, type Bookmark } from "../shared/types";
import { CatIcon, Favicon, KIND_ICON, MenuButton, Modal, TagInput, treeOf } from "./components";
import { BASE, useActions, useCapabilities, useIndex, usePrefs } from "./data";
import { Media } from "./detail";

/*
 * The inbox: dump links, videos, pins and pictures in, then sort them one
 * at a time. Each choice is a tap or a key, and saving goes straight to the
 * next one.
 */

export function InboxTabs({ value }: { value: "one" | "all" }) {
  const { navigate } = useRouter();
  return (
    <Segmented
      size="sm"
      aria-label="How to sort"
      className="bm-inbox__tabs"
      value={value}
      onChange={(v) => navigate(v === "all" ? `${BASE}/inbox/all` : `${BASE}/inbox`)}
      options={[
        { value: "one", label: "One by one" },
        { value: "all", label: "All" },
      ]}
    />
  );
}

/* -------------------------------------------------------------- import */

const TEXT_FILE = /\.(html?|csv|json|txt|md)$/i;
const MAX_FILE = 50 * 1024 * 1024;

/** Reads export files into one list of links' worth of text each. */
async function readFiles(files: File[]): Promise<{ texts: string[]; problem: string }> {
  const ok = files.filter((f) => TEXT_FILE.test(f.name) && f.size <= MAX_FILE);
  const zip = files.some((f) => /\.zip$/i.test(f.name));
  return {
    texts: await Promise.all(ok.map((f) => f.text())),
    problem: zip ? "Unzip that first, then choose the HTML, CSV or JSON file inside it." : ok.length < files.length ? "Only HTML, CSV, JSON and text files up to 50 MB can be read." : "",
  };
}

export function ImportDialog({ initial = "", files, onClose, onDone }: { initial?: string; files?: File[]; onClose: () => void; onDone: () => void }) {
  const act = useActions();
  const [text, setText] = useState(initial);
  const [fromFiles, setFromFiles] = useState<string[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ added: number; existing: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const addFiles = useCallback(async (list: File[]) => {
    const { texts, problem } = await readFiles(list);
    setError(problem);
    setFromFiles((t) => [...t, ...texts]);
    setNames((n) => [...n, ...list.filter((f) => TEXT_FILE.test(f.name) && f.size <= MAX_FILE).map((f) => f.name)]);
  }, []);
  useEffect(() => {
    if (files?.length) void addFiles(files);
  }, [files, addFiles]);

  const found = useMemo(() => {
    const parts = [text, ...fromFiles].map(findLinks);
    // one list, each link once, across the box and every file
    const all = parts.flatMap((p) => p.links);
    const unique = new Map(all.map((l) => [l.url, l]));
    return { links: [...unique.values()], repeats: parts.reduce((n, p) => n + p.repeats, 0) + all.length - unique.size };
  }, [text, fromFiles]);
  const n = found.links.length;

  const save = async () => {
    if (!n || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await act.importLinks(found.links);
      if (r.existing) setResult(r);
      else {
        onClose();
        onDone();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Modal label="Links added" onClose={onClose} className="bm-add">
        <div className="bm-empty">
          <span className="bm-done-mark"><Icon name="check" size={20} strokeWidth={2} /></span>
          <p>
            {result.added ? `${result.added.toLocaleString()} added to your inbox. ` : "Nothing new to add. "}
            {result.existing.toLocaleString()} {result.existing === 1 ? "was" : "were"} already in your bookmarks, so {result.existing === 1 ? "it was" : "they were"} left as {result.existing === 1 ? "it is" : "they are"}.
          </p>
          <Button variant="primary" onClick={() => {
            onClose();
            onDone();
          }}>
            {result.added ? "Start sorting" : "Done"}
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal label="Add links to the inbox" onClose={onClose} className="bm-add">
      <form
        className="bm-add__form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="bm-add__head">
          <h2>Add links to the inbox</h2>
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </div>
        <textarea
          autoFocus
          className="bm-dump"
          rows={7}
          value={text}
          placeholder="Paste as many links as you like. Any text around them is ignored."
          aria-label="Links"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void save();
            }
          }}
        />
        <div className="bm-dump__file">
          <Button size="sm" icon="download" onClick={() => picker.current?.click()}>
            Choose a file
          </Button>
          <span>{names.length ? names.join(", ") : "Browser bookmarks, or an export from Pocket, Raindrop, Instagram, TikTok or YouTube."}</span>
          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept=".html,.htm,.csv,.json,.txt,.md,.zip"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </div>
        {error && <p className="bm-error" role="alert">{error}</p>}
        <div className="bm-add__foot">
          <span className="bm-dump__count" aria-live="polite">
            {n ? `${n.toLocaleString()} link${n === 1 ? "" : "s"} found${found.repeats ? `, ${found.repeats.toLocaleString()} repeated` : ""}` : text.trim() || names.length ? "No links found" : ""}
          </span>
          <span className="bm-detail__spacer" />
          <Button type="submit" variant="primary" disabled={!n || busy}>
            {busy ? "Adding…" : n ? `Add ${n.toLocaleString()}` : "Add"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------------------------------------------------- one by one */

const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=true], .bm-modal, .bm-pop");

/** The commonest values, most used first. */
function top(values: string[]): string[] {
  const n = new Map<string, number>();
  for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

export function InboxPage() {
  const { navigate } = useRouter();
  const idx = useIndex();
  const act = useActions();
  const { prefs } = usePrefs();
  const caps = useCapabilities().data;
  const [dump, setDump] = useState<{ text?: string; files?: File[] } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState("");
  /** Sorted here already: a library refresh that was on its way mustn't bring them back. */
  const [done, setDone] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [past, setPast] = useState<{ id: string; what: "sorted" | "skipped" }[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [last, setLast] = useState<{ cats: string[]; tags: string[] } | null>(null);

  const waiting = useMemo(() => idx.items.filter((i) => i.status === "inbox" && !done.has(i.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)), [idx.items, done]);
  const item = waiting.find((i) => i.id === focus) ?? waiting.find((i) => !skipped.has(i.id));
  const next = waiting.find((i) => i.id !== item?.id && !skipped.has(i.id));
  const loose = useMemo(() => idx.items.filter((i) => i.status === "saved" && !i.categoryIds.length && !i.tags.length).map((i) => i.id), [idx.items]);

  // the next picture is ready before it's asked for
  useEffect(() => {
    const src = storedSrc(next?.image);
    if (src) new Image().src = src;
  }, [next?.image]);

  const without = (s: Set<string>, id: string) => {
    const n = new Set(s);
    n.delete(id);
    return n;
  };
  const sort = (i: Bookmark, cats: string[], tags: string[], status: "saved" | "later") => {
    setError("");
    setFocus(null);
    setDone((s) => new Set(s).add(i.id));
    setPast((p) => [...p, { id: i.id, what: "sorted" }]);
    if (cats.length || tags.length) setLast({ cats, tags });
    act
      .patch(i.id, { categoryIds: cats, tags, status })
      .then(() => {
        const mode = prefs.autoCopy && !i.copy ? copyModes(i, !!caps?.video)[0] : undefined;
        // a copy that can't start isn't a reason to stop sorting; the bookmark's own page offers it again
        if (mode) return act.copy(i.id, mode).catch(() => {});
      })
      .catch((e: Error) => {
        setDone((s) => without(s, i.id));
        setPast((p) => p.filter((x) => x.id !== i.id));
        setError(`Couldn't save “${i.title || i.host}”: ${e.message}`);
      });
  };
  const skip = (i: Bookmark) => {
    setFocus(null);
    setSkipped((s) => new Set(s).add(i.id));
    setPast((p) => [...p, { id: i.id, what: "skipped" }]);
  };
  const remove = (i: Bookmark) => {
    setFocus(null);
    act.remove([i.id]).catch((e: Error) => setError(e.message));
  };
  const back = () => {
    const p = past.at(-1);
    if (!p) return;
    setPast(past.slice(0, -1));
    setSkipped((s) => without(s, p.id));
    if (p.what === "sorted") {
      act.patch(p.id, { status: "inbox" }).catch((e: Error) => setError(e.message));
      setDone((s) => without(s, p.id));
    }
    setFocus(p.id);
  };

  const savePictures = useCallback(
    async (files: File[]) => {
      try {
        for (const f of files.slice(0, 50)) await act.create({ image: await storeImageFile(f, { maxDim: 3200 }), title: f.name.replace(/\.[a-z0-9]+$/i, ""), status: "inbox" });
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [act],
  );
  const take = useCallback(
    (files: File[], text: string) => {
      const pics = files.filter((f) => /^image\/(png|jpeg|gif|webp|avif)$/.test(f.type));
      const rest = files.filter((f) => !pics.includes(f));
      if (pics.length) void savePictures(pics);
      if (rest.length) setDump({ files: rest });
      else if (!pics.length && text.trim()) setDump({ text });
    },
    [savePictures],
  );
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target) || dump) return;
      e.preventDefault();
      take(Array.from(e.clipboardData?.files ?? []), e.clipboardData?.getData("text/plain") ?? "");
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [dump, take]);

  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.some((t) => t === "Files" || t === "text/uri-list" || t === "text/plain")) return;
      e.preventDefault();
      setDropping(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropping(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDropping(false);
      take(Array.from(e.dataTransfer.files), e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"));
    },
  };
  const moveLoose = () => act.bulk({ ids: loose, status: "inbox" }).then(() => setDone(new Set())).catch((e: Error) => setError(e.message));

  return (
    <PageFrame
      crumbs={["Bookmarks", "Inbox"]}
      actions={
        <>
          {loose.length > 0 && waiting.length > 0 && (
            <MenuButton items={[{ label: `Add ${loose.length.toLocaleString()} saved without a collection or tag`, icon: "inbox", onSelect: () => void moveLoose() }]} />
          )}
          <Button size="sm" variant="primary" icon="plus" onClick={() => setDump({})}>
            Add links
          </Button>
        </>
      }
    >
      <div className={`bm-page bm-inbox${dropping ? " is-dropping" : ""}`} {...drop}>
        <header className="bm-head">
          <div className="bm-head__title">
            <h1>Inbox</h1>
            {idx.loaded && <span className="bm-head__count">{waiting.length.toLocaleString()}</span>}
            {waiting.length > 0 && <InboxTabs value="one" />}
          </div>
        </header>
        {error && <p className="bm-error" role="alert">{error}</p>}

        {!idx.loaded ? (
          <div className="bm-empty">
            {idx.error ? (
              <>
                <p>Couldn't load your bookmarks.</p>
                <Button size="sm" onClick={() => void idx.query.refetch()}>Try again</Button>
              </>
            ) : (
              <span className="bm-spinner" aria-label="Loading" />
            )}
          </div>
        ) : item ? (
          <SortOne
            item={item}
            last={last}
            canBack={past.length > 0}
            paused={!!dump}
            onSave={(cats, tags, status) => sort(item, cats, tags, status)}
            onSkip={() => skip(item)}
            onRemove={() => remove(item)}
            onBack={back}
          />
        ) : waiting.length ? (
          <div className="bm-empty">
            <Icon name="inbox" size={22} />
            <p>{waiting.length === 1 ? "The last one left is one you skipped." : `The ${waiting.length.toLocaleString()} left are ones you skipped.`}</p>
            <Button size="sm" variant="primary" onClick={() => setSkipped(new Set())}>Go through them again</Button>
          </div>
        ) : (
          <div className="bm-hero">
            <span className="bm-hero__icon"><Icon name={past.length ? "check" : "inbox"} size={26} /></span>
            <h2>{past.length ? "All sorted" : "Nothing to sort"}</h2>
            <p>Paste a pile of links, or drop in a file exported from another app or browser. Then go through them one by one, choosing collections and tags.</p>
            <Button variant="primary" icon="plus" onClick={() => setDump({})}>
              Add links
            </Button>
            {loose.length > 0 && (
              <button type="button" className="bm-link" onClick={() => void moveLoose()}>
                Sort the {loose.length.toLocaleString()} you saved without a collection or tag
              </button>
            )}
            {past.length > 0 && (
              <button type="button" className="bm-link" onClick={back}>
                Back to the last one
              </button>
            )}
          </div>
        )}
        {dropping && (
          <div className="bm-drop" aria-hidden>
            <Icon name="download" size={24} />
            <span>Drop into the inbox</span>
          </div>
        )}
      </div>
      {dump && <ImportDialog initial={dump.text} files={dump.files} onClose={() => setDump(null)} onDone={() => navigate(`${BASE}/inbox`)} />}
    </PageFrame>
  );
}

function SortOne({ item, last, canBack, paused, onSave, onSkip, onRemove, onBack }: { item: Bookmark; last: { cats: string[]; tags: string[] } | null; canBack: boolean; paused: boolean; onSave: (cats: string[], tags: string[], status: "saved" | "later") => void; onSkip: () => void; onRemove: () => void; onBack: () => void }) {
  const idx = useIndex();
  const act = useActions();
  const [cats, setCats] = useState(item.categoryIds);
  const [tags, setTags] = useState(item.tags);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  // The panel stays put between items (so the keyboard keeps its place); only the choices start again.
  const [shown, setShown] = useState(item.id);
  if (shown !== item.id) {
    setShown(item.id);
    setCats(item.categoryIds);
    setTags(item.tags);
    setQ("");
    setError("");
  }
  const find = useRef<HTMLInputElement>(null);
  const tagBox = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => treeOf(idx.categories), [idx.categories]);
  const query = q.trim().toLowerCase();
  const matches = query ? rows.filter(({ cat }) => cat.name.toLowerCase().includes(query)) : rows;
  const exact = rows.some(({ cat }) => cat.name.toLowerCase() === query);
  // what this site's bookmarks usually get, then what everything does
  const usual = useMemo(() => {
    const sorted = idx.items.filter((i) => i.status !== "inbox");
    const same = item.host ? sorted.filter((i) => i.host === item.host) : [];
    return { cats: top(same.flatMap((i) => i.categoryIds)).slice(0, 3), tags: [...new Set([...top(same.flatMap((i) => i.tags)), ...idx.tags.map(([t]) => t)])].slice(0, 12) };
  }, [idx.items, idx.tags, item.host]);

  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const flipCat = (id: string) => setCats((c) => flip(c, id));
  const make = async () => {
    const name = q.trim();
    if (!name) return;
    const at = item.id;
    try {
      const c = await act.createCategory({ name });
      setQ("");
      // only if it's still the same bookmark by the time the collection exists
      setShown((now) => {
        if (now === at) setCats((cur) => [...cur, c.id]);
        return now;
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const same = () => {
    if (!last) return;
    setCats((c) => [...new Set([...c, ...last.cats.filter((id) => idx.catById.has(id))])]);
    setTags((t) => [...new Set([...t, ...last.tags])]);
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (paused || e.defaultPrevented || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const onButton = e.target instanceof HTMLElement && !!e.target.closest("button, a, video, iframe");
    const does: Record<string, (() => void) | undefined> = {
      enter: onButton && !(e.target as HTMLElement).closest(".bm-sort__chips") ? undefined : () => onSave(cats, tags, "saved"),
      l: () => onSave(cats, tags, "later"),
      s: onSkip,
      arrowright: onSkip,
      arrowleft: canBack ? onBack : undefined,
      b: canBack ? onBack : undefined,
      delete: onRemove,
      r: last ? same : undefined,
      t: () => tagBox.current?.querySelector("input")?.focus(),
      "/": () => find.current?.focus(),
    };
    const digit = /^[1-9]$/.test(k) ? rows[Number(k) - 1] : undefined;
    const run = digit ? () => flipCat(digit.cat.id) : does[k];
    if (!run) return;
    e.preventDefault();
    run();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const chip = (id: string, key?: number) => {
    const c = idx.catById.get(id);
    if (!c) return null;
    const on = cats.includes(id);
    const parent = c.parentId ? idx.catById.get(c.parentId) : undefined;
    return (
      <button key={id} type="button" className="bm-sort__chip" aria-pressed={on} onClick={() => flipCat(id)}>
        <CatIcon cat={c} size={14} />
        <span className="bm-sort__name">
          {parent && <span className="bm-sort__parent">{parent.name} / </span>}
          {c.name}
        </span>
        {key !== undefined && key <= 9 && <kbd aria-hidden>{key}</kbd>}
      </button>
    );
  };

  return (
    <div className="bm-sort-one">
      <div className="bm-sort__media">{item.reading && !item.image ? (
        <div className="bm-detail__media bm-sort__reading">
          <span className="bm-spinner" aria-hidden />
          <span>Reading the link…</span>
        </div>
      ) : (
        <Media item={item} key={`${item.id}${item.image ?? ""}`} />
      )}</div>

      <div className="bm-sort__panel">
        <div className="bm-sort__what">
          <span className="bm-add__site">
            <Favicon src={item.favicon} host={item.host} size={14} />
            {item.site || item.host || "Picture"}
            <span className="bm-add__dot">·</span>
            <Icon name={KIND_ICON[item.kind]} size={12} />
            {KIND_LABELS[item.kind].one}
          </span>
          <h2>{item.title || item.url.replace(/^https?:\/\/(www\.)?/, "") || "Untitled"}</h2>
          {item.description && <p>{item.description}</p>}
          {item.url && (
            <a className="bm-link" href={item.url} target="_blank" rel="noopener noreferrer">
              Open it
              <Icon name="arrow-up-right" size={12} />
            </a>
          )}
        </div>

        <section className="bm-sort__section">
          <div className="bm-sort__head">
            <h3 className="cx-label">Collections</h3>
            {last && (
              <button type="button" className="bm-link" onClick={same}>
                Same as last <kbd aria-hidden>R</kbd>
              </button>
            )}
          </div>
          {!query && rows.length > 9 && usual.cats.length > 0 && (
            <div className="bm-sort__chips">
              <span className="bm-sort__hint">Usual for {item.site || item.host}</span>
              {usual.cats.map((id) => chip(id))}
            </div>
          )}
          <input
            ref={find}
            className="bm-sort__find"
            value={q}
            placeholder="Find or make a collection"
            aria-label="Find or make a collection"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e: ReactKey<HTMLInputElement>) => {
              if (e.key === "Escape") {
                setQ("");
                e.currentTarget.blur();
              }
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (!query) onSave(cats, tags, "saved");
              else if (matches.length) {
                flipCat((matches.find(({ cat }) => cat.name.toLowerCase() === query) ?? matches[0]).cat.id);
                setQ("");
              } else void make();
            }}
          />
          <div className="bm-sort__chips bm-sort__chips--all">
            {matches.map(({ cat }) => chip(cat.id, query ? undefined : rows.findIndex((r) => r.cat.id === cat.id) + 1))}
            {query && !exact && (
              <button type="button" className="bm-sort__chip bm-sort__chip--new" onClick={() => void make()}>
                <Icon name="plus" size={14} />
                <span className="bm-sort__name">New: {q.trim()}</span>
              </button>
            )}
          </div>
          {error && <p className="bm-error" role="alert">{error}</p>}
        </section>

        <section className="bm-sort__section">
          <h3 className="cx-label">Tags</h3>
          <div
            ref={tagBox}
            onKeyDownCapture={(e) => {
              const box = e.target as HTMLInputElement;
              if (e.key === "Escape") box.blur();
              if (e.key !== "Enter" || box.tagName !== "INPUT" || box.value.trim()) return;
              e.preventDefault();
              e.stopPropagation();
              onSave(cats, tags, "saved");
            }}
          >
            <TagInput key={item.id} value={tags} onChange={setTags} known={idx.tags.map(([t]) => t)} />
          </div>
          {usual.tags.some((t) => !tags.includes(t)) && (
            <div className="bm-sort__chips">
              {usual.tags.filter((t) => !tags.includes(t)).map((t) => (
                <button key={t} type="button" className="bm-sort__chip" aria-label={`Add the tag ${t}`} onClick={() => setTags((cur) => [...new Set([...cur, t])])}>
                  <span className="bm-sort__name">#{t}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="bm-sort__bar" role="toolbar" aria-label="Sort this bookmark">
        <Button variant="ghost" icon="chevron-left" aria-label="Back to the one before" title="Back (←)" disabled={!canBack} onClick={onBack} />
        <Button variant="ghost" icon="trash" aria-label="Delete" title="Delete (Del)" onClick={onRemove} />
        <Button variant="ghost" icon="clock" aria-label="Save to Read later" title="Save to Read later (L)" onClick={() => onSave(cats, tags, "later")} />
        <span className="bm-detail__spacer" />
        <Button onClick={onSkip} title="Skip (S)">
          Skip
        </Button>
        <Button variant="primary" title="Save and go to the next (Enter)" onClick={() => onSave(cats, tags, "saved")}>
          Save and next
        </Button>
      </div>
    </div>
  );
}
