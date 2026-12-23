import { useMemo, useRef, useState } from "react";
import { newId, storedSrc, storeImageFile, StoredImg, useEmbed, useShared } from "@cortex/core";
import { Button, EmptyState, Icon, Input, Modal } from "@cortex/ui";
import { hostOf, youtubeId, type Project, type Ref } from "../shared/types";
import type { ProjectPatch } from "./data";

/*
 * References: what a project draws on. Links, pictures and videos are kept
 * on the project; bookmarks stay in Bookmarks and show live through its
 * "bookmarks.card" embed. Nothing here fetches other sites: a link shows its
 * host, a YouTube link its thumbnail.
 */

interface BookmarkSummary {
  id: string;
  title: string;
  url: string;
  site: string;
  image: string | null;
  kind: string;
  savedAt: string;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;
const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com)$/i;

/** What a pasted link is: a picture, a video or a page. */
export function kindOfLink(url: string): Ref["kind"] {
  if (IMAGE_EXT.test(url)) return "image";
  if (VIDEO_HOSTS.test(hostOf(url))) return "video";
  return "link";
}

export function References({ project: p, save }: { project: Project; save: (patch: ProjectPatch) => unknown }) {
  const card = useEmbed("bookmarks.card");
  const hasBookmarks = useShared<BookmarkSummary[]>("bookmarks.items") !== undefined || !!card;
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const add = (refs: Ref[]) => save({ refs: [...p.refs, ...refs].slice(0, 200) });
  const removeRef = (id: string) => save({ refs: p.refs.filter((r) => r.id !== id) });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    try {
      const refs: Ref[] = [];
      for (const f of [...files].slice(0, 20)) {
        if (!f.type.startsWith("image/")) continue;
        refs.push({ id: newId(), kind: "image", url: "", title: f.name.replace(/\.[^.]+$/, ""), image: await storeImageFile(f, { maxDim: 2000 }), bookmarkId: "" });
      }
      if (refs.length) await add(refs);
      else setError("Pick pictures to upload.");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The picture didn't upload.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pj-refs">
      <div className="pj-section__bar">
        <span className="pj-muted">{p.refs.length ? `${p.refs.length} reference${p.refs.length === 1 ? "" : "s"}` : "Pictures, videos and pages this project draws on."}</span>
        <span className="pj-section__actions">
          <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => (void upload(e.target.files), (e.target.value = ""))} />
          <Button size="sm" variant="ghost" icon="image" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? "Uploading…" : "Upload pictures"}
          </Button>
          {hasBookmarks && card && (
            <Button size="sm" variant="ghost" icon="bookmark" onClick={() => setPicking(true)}>
              Attach bookmarks
            </Button>
          )}
          <Button size="sm" icon="plus" onClick={() => setAdding(true)}>
            Add a link
          </Button>
        </span>
      </div>
      {error && <p className="pj-error">{error}</p>}
      {p.refs.length === 0 ? (
        <EmptyState icon="link" title="No references yet" compact>
          Add a link to a page, a picture or a video, upload pictures, or attach things you saved in Bookmarks.
        </EmptyState>
      ) : (
        <div className="pj-refgrid">
          {p.refs.map((r) => (
            <div key={r.id} className="pj-ref">
              {r.kind === "bookmark" ? card ? <card.Component attrs={{ id: r.bookmarkId }} update={() => {}} remove={() => void removeRef(r.id)} /> : <LinkCard r={r} /> : <LinkCard r={r} />}
              <button type="button" className="pj-ref__remove" aria-label={`Remove ${r.title || "reference"}`} title="Remove" onClick={() => void removeRef(r.id)}>
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <LinkModal open={adding} onClose={() => setAdding(false)} onAdd={(r) => void add([r])} />
      {picking && <BookmarkPicker taken={new Set(p.refs.map((r) => r.bookmarkId).filter(Boolean))} onClose={() => setPicking(false)} onPick={(refs) => void add(refs)} />}
    </div>
  );
}

/** A link, picture or video reference; opens in a new tab. */
function LinkCard({ r }: { r: Ref }) {
  const yt = youtubeId(r.url);
  const pic = r.image || (yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : r.kind === "image" ? r.url : "");
  const href = r.url || storedSrc(r.image) || undefined;
  const host = hostOf(r.url);
  return (
    <a className={`pj-refcard pj-refcard--${r.kind}`} href={href} target="_blank" rel="noopener noreferrer">
      <span className="pj-refcard__pic">
        {pic ? <StoredImg src={pic} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="link" size={20} />}
        {r.kind === "video" && (
          <span className="pj-refcard__play" aria-hidden>
            <Icon name="play" size={16} />
          </span>
        )}
      </span>
      <span className="pj-refcard__text">
        <span className="pj-refcard__title">{r.title || r.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") || "Picture"}</span>
        {host && (
          <span className="pj-refcard__host">
            <Icon name={r.kind === "video" ? "video" : r.kind === "image" ? "image" : "link"} size={12} />
            {host}
          </span>
        )}
      </span>
    </a>
  );
}

function LinkModal({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (r: Ref) => void }) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const close = () => {
    setUrl("");
    setTitle("");
    setError("");
    onClose();
  };
  const submit = () => {
    let u = url.trim();
    if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
    if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(u) || u.length > 2000) return setError("That doesn't look like a web address.");
    const kind = kindOfLink(u);
    onAdd({ id: newId(), kind, url: u, title: title.trim().slice(0, 300), image: kind === "image" && u.startsWith("https://") ? u : "", bookmarkId: "" });
    close();
  };
  const kind = url.trim() ? kindOfLink(url.trim()) : null;
  return (
    <Modal
      open={open}
      onClose={close}
      size="sm"
      title="Add a link"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit}>
            Add link
          </Button>
        </>
      }
    >
      <form
        className="pj-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Input label="Address" value={url} autoFocus inputMode="url" placeholder="https://" onChange={(e) => (setUrl(e.target.value), setError(""))} invalid={!!error} hint={error || (kind === "video" ? "A video: it shows with a play button." : kind === "image" ? "A picture: it shows as a thumbnail." : undefined)} />
        <Input label="Title (optional)" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="What it is" />
      </form>
    </Modal>
  );
}

/** Choose bookmarks from the Bookmarks library to attach. */
function BookmarkPicker({ taken, onClose, onPick }: { taken: Set<string>; onClose: () => void; onPick: (refs: Ref[]) => void }) {
  const items = useShared<BookmarkSummary[]>("bookmarks.items");
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (items ?? [])
      .filter((b) => !taken.has(b.id) && (!t || b.title.toLowerCase().includes(t) || b.site.toLowerCase().includes(t) || b.url.toLowerCase().includes(t)))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      .slice(0, 120);
  }, [items, q, taken]);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const attach = () => {
    const byId = new Map((items ?? []).map((b) => [b.id, b]));
    onPick(chosen.map((id) => byId.get(id)).filter((b): b is BookmarkSummary => !!b).map((b) => ({ id: newId(), kind: "bookmark", url: /^https?:\/\//i.test(b.url) ? b.url.slice(0, 2000) : "", title: b.title.slice(0, 300), image: "", bookmarkId: b.id })));
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title="Attach bookmarks"
      bodyClassName="pj-picker"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!chosen.length} onClick={attach}>
            {chosen.length ? `Attach ${chosen.length}` : "Attach"}
          </Button>
        </>
      }
    >
      <Input icon="search" value={q} autoFocus onChange={(e) => setQ(e.target.value)} placeholder="Search your bookmarks" aria-label="Search your bookmarks" />
      {!items ? (
        <p className="pj-muted">Loading bookmarks…</p>
      ) : shown.length === 0 ? (
        <p className="pj-muted">{items.length ? "No bookmarks match." : "Nothing saved in Bookmarks yet."}</p>
      ) : (
        <ul className="pj-picker__list">
          {shown.map((b) => (
            <li key={b.id}>
              <button type="button" role="checkbox" aria-checked={chosen.includes(b.id)} className={`pj-picker__row${chosen.includes(b.id) ? " is-on" : ""}`} onClick={() => toggle(b.id)}>
                <span className="cx-check__box pj-picker__box" aria-hidden>
                  {chosen.includes(b.id) && <Icon name="check" size={12} />}
                </span>
                <span className="pj-picker__pic">{b.image ? <StoredImg src={b.image} alt="" loading="lazy" /> : <Icon name="bookmark" size={14} />}</span>
                <span className="pj-picker__text">
                  <span className="pj-picker__title">{b.title}</span>
                  <span className="pj-muted">{b.site}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
