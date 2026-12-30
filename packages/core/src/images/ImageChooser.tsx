import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from "react";
import { Icon, type IconName } from "hexium";
import { api } from "../api";
import { storeImageFile, type PickImageOptions } from "../files";
import "./chooser.css";

/*
 * Choosing a picture, the same way in every app: upload a file (or drop /
 * paste one), take it from a link, or search openly licensed images. Links
 * and search results are fetched and kept by the server (`/api/images`), so
 * every option ends as a `cortex-file:` ref. Apps open it with `pickImage()`;
 * Lists also shows it in a popover on a cell.
 */

type Tab = NonNullable<PickImageOptions["tab"]>;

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

export interface ImageChooserProps extends PickImageOptions {
  /** Refs of what was chosen: one, or several uploads with `multiple`. */
  onPick: (refs: string[]) => void;
  /** Shows a Remove button. */
  onClear?: () => void;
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

const isImage = (f: File) => f.type.startsWith("image/");

export function ImageChooser({ tab: first = "upload", maxDim, multiple, accept = "image/*", onFiles, onPick, onClear }: ImageChooserProps) {
  const [tab, setTab] = useState<Tab>(first);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = (ref: string) => onPick([ref]);

  const upload = async (all: File[]) => {
    if (!all.length) return;
    if (onFiles) return onFiles(all);
    const files = all.filter(isImage).slice(0, multiple ? 20 : 1);
    if (!files.length) return setError("That file isn't an image.");
    setError(null);
    setBusy("upload");
    try {
      const refs: string[] = [];
      for (const f of files) refs.push(await storeImageFile(f, { maxDim }));
      onPick(refs);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  // A pasted image works from any tab.
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const files = [...e.clipboardData.files].filter(isImage);
    if (files.length) {
      e.preventDefault();
      void upload(files);
    }
  };

  return (
      <div className="img-pick__inner" onPaste={onPaste}>
        <div className="img-pick__tabs" role="tablist" aria-label="Image source">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`img-pick__tab${tab === t.id ? " is-on" : ""}`}
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
            >
              <Icon name={t.icon} size={13} />
              {t.label}
            </button>
          ))}
          {onClear && (
            <button
              type="button"
              className="img-pick__remove"
              title="Remove image"
              aria-label="Remove image"
              onClick={onClear}
            >
              <Icon name="trash" size={13} />
            </button>
          )}
        </div>

        <div className="img-pick__body" role="tabpanel">
          {tab === "upload" && <UploadTab busy={busy === "upload"} accept={accept} multiple={multiple} onFiles={(f) => void upload(f)} />}
          {tab === "link" && <LinkTab onDone={done} setError={setError} />}
          {tab === "search" && <SearchTab onDone={done} setError={setError} />}
          {error && (
            <p className="img-pick__error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
  );
}

function UploadTab({ busy, accept, multiple, onFiles }: { busy: boolean; accept: string; multiple?: boolean; onFiles: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    onFiles([...e.dataTransfer.files]);
  };
  return (
    <>
      <button
        type="button"
        className={`img-pick__drop${over ? " is-over" : ""}`}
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
        {busy ? <span className="img-pick__spin" aria-hidden /> : <Icon name="image" size={20} />}
        <span className="img-pick__drop-title">{busy ? "Uploading" : multiple ? "Choose images" : "Choose an image"}</span>
        <span className="img-pick__hint">or drop or paste one here</span>
      </button>
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden onChange={(e) => onFiles([...(e.target.files ?? [])])} />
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
      const r = await api<{ ref: string }>("/images/url", { method: "POST", json: { url: u } });
      onDone(r.ref);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="img-pick__form" onSubmit={submit}>
      <input
        className="cx-input img-pick__input"
        type="url"
        inputMode="url"
        placeholder="Picture or page link"
        aria-label="Image link"
        value={url}
        autoFocus
        onChange={(e) => {
          setUrl(e.target.value);
          setError(null);
        }}
      />
      <button type="submit" className="img-pick__go" disabled={!valid || busy}>
        {busy ? <span className="img-pick__spin" aria-hidden /> : "Add"}
      </button>
      <p className="img-pick__hint img-pick__hint--block">A page link uses that page's main picture. It's saved to Cortex, so it stays if the link breaks.</p>
    </form>
  );
}

function SearchTab({ onDone, setError }: { onDone: (ref: string) => void; setError: (e: string | null) => void }) {
  const [q, setQ] = useState("");
  const [source, setSource] = useState("all");
  const [kind, setKind] = useState("any");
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
      const r = await api<{ results: Hit[]; hasMore: boolean }>(`/images/search?q=${encodeURIComponent(query)}&page=${p}&source=${source}&kind=${kind}`);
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

  // A changed filter asks again.
  useEffect(() => {
    if (q.trim()) void run(q.trim(), 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, kind]);

  const choose = async (h: Hit) => {
    if (saving) return;
    setSaving(h.id);
    setError(null);
    try {
      const r = await api<{ ref: string }>("/images/keep", { method: "POST", json: { id: h.id } });
      onDone(r.ref);
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(null);
    }
  };

  const shown = focus ?? null;
  return (
    <div className="img-pick__search">
      <form
        className="img-pick__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void run(q.trim(), 1);
        }}
      >
        <input
          className="cx-input img-pick__input"
          type="search"
          placeholder="Search openly licensed images"
          aria-label="Search images"
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
        />
      </form>
      <div className="img-pick__filters">
        <select className="cx-select" aria-label="Where to search" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="all">All sources</option>
          <option value="openverse">Openverse</option>
          <option value="wikimedia">Wikimedia Commons</option>
        </select>
        <select className="cx-select" aria-label="Kind of image" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="any">Any kind</option>
          <option value="photo">Photos</option>
          <option value="drawing">Drawings and art</option>
        </select>
      </div>
      {hits.length > 0 ? (
        <div className="img-pick__results" onMouseLeave={() => setFocus(null)}><div className="img-pick__grid">
          {hits.map((h) => (
            <button
              key={h.id}
              type="button"
              className={`img-pick__tile${saving === h.id ? " is-saving" : ""}`}
              title={h.title || undefined}
              aria-label={`${h.title || "Image"}${h.creator ? ` by ${h.creator}` : ""}, ${h.licence}`}
              disabled={!!saving}
              onMouseEnter={() => setFocus(h)}
              onFocus={() => setFocus(h)}
              onClick={() => void choose(h)}
            >
              <img src={h.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
              {saving === h.id && <span className="img-pick__spin img-pick__spin--tile" aria-hidden />}
            </button>
          ))}
          {more && (
            <button type="button" className="img-pick__more" disabled={loading} onClick={() => void run(asked, page + 1)}>
              {loading ? "Loading" : "More"}
            </button>
          )}
        </div></div>
      ) : (
        <div className="img-pick__empty">
          {loading ? <span className="img-pick__spin" aria-hidden /> : asked ? "No images found" : "Type to search"}
        </div>
      )}
      <p className="img-pick__credit">
        {shown ? (
          <>
            <span className="img-pick__credit-title">{shown.title || "Untitled"}</span>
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
            </a>{" "}
            and{" "}
            <a href="https://commons.wikimedia.org" target="_blank" rel="noreferrer noopener">
              Wikimedia Commons
            </a>
            . Each has its own licence.
          </>
        )}
      </p>
    </div>
  );
}
