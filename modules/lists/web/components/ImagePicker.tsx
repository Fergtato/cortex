import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from "react";
import { api, storeImageFile } from "@cortex/core";
import { Icon, type IconName } from "@cortex/ui";
import { Popover } from "./Popover";
import "./image-picker.css";

/*
 * Choosing a picture for an image column or a gallery cover: upload a file
 * (or drop / paste one), take it from a link, or search openly licensed
 * images (Openverse). Links and search results are fetched and kept by the
 * server (`/lists/images/*`), so every option ends as a `cortex-file:` ref.
 */

type Tab = "upload" | "link" | "search";

interface Hit {
  id: string;
  title: string;
  thumb: string;
  width: number | null;
  height: number | null;
  creator: string | null;
  licence: string;
  licenceUrl: string | null;
  source: string | null;
  attribution: string;
}

interface Props {
  anchor: HTMLElement | null | { readonly current: HTMLElement | null };
  /** The current picture, for the Remove action. */
  current?: string | null;
  onPick: (ref: string) => void;
  onClear?: () => void;
  onClose: () => void;
}

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "upload", label: "Upload", icon: "arrow-up" },
  { id: "link", label: "Link", icon: "link" },
  { id: "search", label: "Search", icon: "search" },
];

const isHttpUrl = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong.");

export function ImagePicker({ anchor, current, onPick, onClear, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("upload");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = (ref: string) => {
    onPick(ref);
    onClose();
  };

  const upload = async (file: File | undefined | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That file isn't an image.");
    setError(null);
    setBusy("upload");
    try {
      done(await storeImageFile(file));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  // A pasted image works from any tab.
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
    if (file) {
      e.preventDefault();
      void upload(file);
    }
  };

  return (
    <Popover anchor={anchor} onClose={onClose} className="ls-imgpick" aria-label="Choose an image">
      <div className="ls-imgpick__inner" onPaste={onPaste}>
        <div className="ls-imgpick__tabs" role="tablist" aria-label="Image source">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`ls-imgpick__tab${tab === t.id ? " is-on" : ""}`}
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
            >
              <Icon name={t.icon} size={13} />
              {t.label}
            </button>
          ))}
          {current && onClear && (
            <button
              type="button"
              className="ls-imgpick__remove"
              title="Remove image"
              aria-label="Remove image"
              onClick={() => {
                onClear();
                onClose();
              }}
            >
              <Icon name="trash" size={13} />
            </button>
          )}
        </div>

        <div className="ls-imgpick__body" role="tabpanel">
          {tab === "upload" && <UploadTab busy={busy === "upload"} onFile={upload} />}
          {tab === "link" && <LinkTab onDone={done} setError={setError} />}
          {tab === "search" && <SearchTab onDone={done} setError={setError} />}
          {error && (
            <p className="ls-imgpick__error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </Popover>
  );
}

function UploadTab({ busy, onFile }: { busy: boolean; onFile: (f: File | undefined) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    onFile([...e.dataTransfer.files].find((f) => f.type.startsWith("image/")) ?? e.dataTransfer.files[0]);
  };
  return (
    <>
      <button
        type="button"
        className={`ls-imgpick__drop${over ? " is-over" : ""}`}
        autoFocus
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        {busy ? <span className="ls-imgpick__spin" aria-hidden /> : <Icon name="image" size={20} />}
        <span className="ls-imgpick__drop-title">{busy ? "Uploading" : "Choose an image"}</span>
        <span className="ls-imgpick__hint">or drop or paste one here</span>
      </button>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
    </>
  );
}

function LinkTab({ onDone, setError }: { onDone: (ref: string) => void; setError: (e: string | null) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = isHttpUrl(url.trim());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    if (!isHttpUrl(u)) return setError("Paste a full link, starting with https://");
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ ref: string }>("/lists/images/url", { method: "POST", json: { url: u } });
      onDone(r.ref);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="ls-imgpick__form" onSubmit={submit}>
      <input
        className="cx-input ls-imgpick__input"
        type="url"
        inputMode="url"
        placeholder="https://example.com/picture.jpg"
        aria-label="Image link"
        value={url}
        autoFocus
        onChange={(e) => {
          setUrl(e.target.value);
          setError(null);
        }}
      />
      <button type="submit" className="ls-imgpick__go" disabled={!valid || busy}>
        {busy ? <span className="ls-imgpick__spin" aria-hidden /> : "Add"}
      </button>
      <p className="ls-imgpick__hint ls-imgpick__hint--block">The picture is saved to Cortex, so it stays if the link breaks.</p>
    </form>
  );
}

function SearchTab({ onDone, setError }: { onDone: (ref: string) => void; setError: (e: string | null) => void }) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [focus, setFocus] = useState<Hit | null>(null);
  const seq = useRef(0);

  const run = async (query: string, p: number) => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const r = await api<{ results: Hit[]; hasMore: boolean }>(`/lists/images/search?q=${encodeURIComponent(query)}&page=${p}`);
      if (n !== seq.current) return;
      setHits((cur) => (p === 1 ? r.results : [...cur, ...r.results]));
      setMore(r.hasMore);
      setPage(p);
      setAsked(query);
    } catch (e) {
      if (n === seq.current) setError(message(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  };

  // Search as you type, after a short pause.
  useEffect(() => {
    const query = q.trim();
    if (!query || query === asked) return;
    const t = setTimeout(() => void run(query, 1), 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const choose = async (h: Hit) => {
    if (saving) return;
    setSaving(h.id);
    setError(null);
    try {
      const r = await api<{ ref: string }>("/lists/images/openverse", { method: "POST", json: { id: h.id } });
      onDone(r.ref);
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(null);
    }
  };

  const shown = focus ?? null;
  return (
    <div className="ls-imgpick__search">
      <form
        className="ls-imgpick__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void run(q.trim(), 1);
        }}
      >
        <input
          className="cx-input ls-imgpick__input"
          type="search"
          placeholder="Search openly licensed images"
          aria-label="Search images"
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
        />
      </form>
      {hits.length > 0 ? (
        <div className="ls-imgpick__grid" onMouseLeave={() => setFocus(null)}>
          {hits.map((h) => (
            <button
              key={h.id}
              type="button"
              className={`ls-imgpick__tile${saving === h.id ? " is-saving" : ""}`}
              title={h.title || undefined}
              aria-label={`${h.title || "Image"}${h.creator ? ` by ${h.creator}` : ""}, ${h.licence}`}
              disabled={!!saving}
              onMouseEnter={() => setFocus(h)}
              onFocus={() => setFocus(h)}
              onClick={() => void choose(h)}
            >
              <img src={h.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
              {saving === h.id && <span className="ls-imgpick__spin ls-imgpick__spin--tile" aria-hidden />}
            </button>
          ))}
          {more && (
            <button type="button" className="ls-imgpick__more" disabled={loading} onClick={() => void run(asked, page + 1)}>
              {loading ? "Loading" : "More"}
            </button>
          )}
        </div>
      ) : (
        <div className="ls-imgpick__empty">
          {loading ? <span className="ls-imgpick__spin" aria-hidden /> : asked ? "No images found" : "Type to search Openverse"}
        </div>
      )}
      <p className="ls-imgpick__credit">
        {shown ? (
          <>
            <span className="ls-imgpick__credit-title">{shown.title || "Untitled"}</span>
            {shown.creator && <> by {shown.creator}</>}
            {" · "}
            {shown.licenceUrl ? (
              <a href={shown.licenceUrl} target="_blank" rel="noreferrer noopener">
                {shown.licence}
              </a>
            ) : (
              shown.licence
            )}
          </>
        ) : (
          <>
            Images from{" "}
            <a href="https://openverse.org" target="_blank" rel="noreferrer noopener">
              Openverse
            </a>
            . Each has its own licence; hover to see it.
          </>
        )}
      </p>
    </div>
  );
}
