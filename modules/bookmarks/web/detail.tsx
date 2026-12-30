import { useEffect, useRef, useState } from "react";
import { storedSrc, useDialog, useRouter } from "@cortex/core";
import { Button, Icon, Segmented } from "hexium";
import { copyModes, KIND_LABELS, KINDS, vimeoId, youtubeId, type Bookmark, type CopyMode, type Kind, type Status } from "../shared/types";
import { ago, bytes, CollectionChips, Favicon, KIND_ICON, longDate, MenuButton, Modal, Popover, TagInput } from "./components";
import { BASE, useActions, useCapabilities, useIndex } from "./data";

/* One bookmark up close: the big picture or player on the left, everything about it on the right. */

const COPY_LABEL: Record<CopyMode, { action: string; icon: "play" | "note" | "image" }> = {
  video: { action: "Save video", icon: "play" },
  page: { action: "Save page text", icon: "note" },
  image: { action: "Save picture", icon: "image" },
};

export function DetailModal({ id, order, onClose, onGo }: { id: string; order: string[]; onClose: () => void; onGo: (id: string) => void }) {
  const idx = useIndex();
  const item = idx.byId.get(id);
  const at = order.indexOf(id);
  const prev = at > 0 ? order[at - 1] : null;
  const next = at >= 0 && at < order.length - 1 ? order[at + 1] : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft" && prev) onGo(prev);
      if (e.key === "ArrowRight" && next) onGo(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, onGo]);

  if (!item) {
    return (
      <Modal label="Bookmark" onClose={onClose} className="bm-detail bm-detail--missing">
        <div className="bm-empty">
          <Icon name="bookmark" size={22} />
          <p>{idx.loaded ? "This bookmark isn't in your library any more." : "Loading…"}</p>
          <Button size="sm" onClick={onClose}>Close</Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal label={item.title || "Bookmark"} onClose={onClose} className="bm-detail">
      <Media item={item} key={`m-${item.id}`} />
      <Info item={item} key={`i-${item.id}`} onClose={onClose} />
      <div className="bm-detail__nav">
        <Button size="sm" variant="ghost" icon="chevron-left" aria-label="Previous" title="Previous (←)" disabled={!prev} onClick={() => prev && onGo(prev)} />
        <Button size="sm" variant="ghost" icon="chevron-right" aria-label="Next" title="Next (→)" disabled={!next} onClick={() => next && onGo(next)} />
        <Button size="sm" variant="ghost" icon="x" aria-label="Close" title="Close (Esc)" onClick={onClose} />
      </div>
    </Modal>
  );
}

/** A post's pictures side by side: swipe or scroll between them, with arrows and dots. */
function Gallery({ title, photos }: { title: string; photos: string[] }) {
  const strip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const go = (i: number) => {
    const el = strip.current;
    if (el) el.scrollTo({ left: Math.max(0, Math.min(photos.length - 1, i)) * el.clientWidth, behavior: "smooth" });
  };
  return (
    <div className="bm-detail__media bm-gallery">
      <img src={photos[at]} alt="" className="bm-detail__backdrop" aria-hidden />
      <div
        ref={strip}
        className="bm-gallery__strip"
        data-own-swipe
        tabIndex={0}
        aria-label={`${title}: ${photos.length} pictures`}
        onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") (e.preventDefault(), go(at + 1));
          if (e.key === "ArrowLeft") (e.preventDefault(), go(at - 1));
        }}
      >
        {photos.map((src, i) => (
          <div key={i} className="bm-gallery__slide">
            <img src={src} alt={`${title}, picture ${i + 1} of ${photos.length}`} className="bm-detail__img" loading={i ? "lazy" : undefined} />
          </div>
        ))}
      </div>
      {at > 0 && (
        <button type="button" className="bm-gallery__arrow bm-gallery__arrow--prev" aria-label="Previous picture" onClick={() => go(at - 1)}>
          <Icon name="chevron-left" size={18} />
        </button>
      )}
      {at < photos.length - 1 && (
        <button type="button" className="bm-gallery__arrow bm-gallery__arrow--next" aria-label="Next picture" onClick={() => go(at + 1)}>
          <Icon name="chevron-right" size={18} />
        </button>
      )}
      <div className="bm-gallery__dots" aria-hidden>
        {photos.map((_, i) => (
          <span key={i} className={i === at ? "is-on" : undefined} />
        ))}
      </div>
      <span className="cx-sr" aria-live="polite">{`Picture ${at + 1} of ${photos.length}`}</span>
    </div>
  );
}

export function Media({ item }: { item: Bookmark }) {
  const [play, setPlay] = useState(false);
  const video = item.copy?.status === "done" && item.copy.mode === "video" ? storedSrc(item.copy.file) : undefined;
  const fullImage = item.copy?.status === "done" && item.copy.mode === "image" ? storedSrc(item.copy.file) : undefined;
  const image = fullImage ?? storedSrc(item.image);
  const yt = item.url ? youtubeId(item.url) : null;
  const vm = item.url ? vimeoId(item.url) : null;
  if (video) {
    return (
      <div className="bm-detail__media bm-detail__media--video">
        {item.image && <img src={storedSrc(item.image)} alt="" className="bm-detail__backdrop" aria-hidden />}
        <video src={video} controls playsInline preload="metadata" poster={storedSrc(item.image)} />
      </div>
    );
  }
  if ((yt || vm) && play) {
    const src = yt ? `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&rel=0` : `https://player.vimeo.com/video/${vm}?autoplay=1&dnt=1`;
    return (
      <div className="bm-detail__media bm-detail__media--video">
        <iframe src={src} title={item.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      </div>
    );
  }
  if (image && item.gallery.length) return <Gallery title={item.title} photos={[image, ...item.gallery.map((g) => storedSrc(g.image) ?? "")].filter(Boolean)} />;
  if (image) {
    return (
      <div className="bm-detail__media">
        <img src={image} alt="" className="bm-detail__backdrop" aria-hidden />
        <img src={image} alt={item.title} className="bm-detail__img" />
        {(yt || vm) && (
          <button type="button" className="bm-detail__play" aria-label="Play here" onClick={() => setPlay(true)}>
            <Icon name="play" size={22} />
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="bm-detail__media bm-detail__media--text">
      <div className="bm-detail__textcard">
        <Favicon src={item.favicon} host={item.host} size={28} />
        <p className="bm-detail__quote">{item.description || item.note || item.title || item.url}</p>
        <span className="cx-label">{item.site || item.host}</span>
      </div>
    </div>
  );
}

/** A text field that saves when it loses focus (or on Enter for one-liners). */
function useDraft(value: string, save: (v: string) => void) {
  const [draft, setDraft] = useState(value);
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current) setDraft(value);
  }, [value]);
  return {
    value: draft,
    onChange: (v: string) => {
      dirty.current = true;
      setDraft(v);
    },
    commit: () => {
      if (dirty.current && draft !== value) save(draft);
      dirty.current = false;
    },
  };
}

function Info({ item, onClose }: { item: Bookmark; onClose: () => void }) {
  const idx = useIndex();
  const act = useActions();
  const dialog = useDialog();
  const caps = useCapabilities().data;
  const { navigate } = useRouter();
  const title = useDraft(item.title, (v) => void act.patch(item.id, { title: v.trim() || item.title }));
  const note = useDraft(item.note, (v) => void act.patch(item.id, { note: v }));
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [kindOpen, setKindOpen] = useState(false);
  const kindRef = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");

  // grow the title box with its text
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [title.value]);

  const wrap = (p: Promise<unknown>) => {
    setError("");
    p.catch((e: Error) => setError(e.message));
  };
  const remove = async () => {
    onClose();
    await act.remove([item.id]);
  };
  const copyLink = () => {
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(item.url);
  };

  return (
    <div className="bm-detail__info">
      <div className="bm-detail__top">
        <button ref={kindRef} type="button" className="bm-kind bm-kind--button" aria-haspopup="listbox" aria-expanded={kindOpen} title="Change kind" onClick={() => setKindOpen((o) => !o)}>
          <Icon name={KIND_ICON[item.kind]} size={12} />
          {KIND_LABELS[item.kind].one}
          <Icon name="chevron-down" size={10} />
        </button>
        {kindOpen && (
          <Popover anchor={kindRef.current} onClose={() => setKindOpen(false)} className="bm-menu">
            <div role="listbox" aria-label="Kind">
              {KINDS.map((k: Kind) => (
                <button key={k} type="button" role="option" aria-selected={k === item.kind} className={`bm-menu__item${k === item.kind ? " is-hi" : ""}`} onClick={() => {
                  setKindOpen(false);
                  wrap(act.patch(item.id, { kind: k }));
                }}>
                  <Icon name={KIND_ICON[k]} size={14} />
                  <span>{KIND_LABELS[k].one}</span>
                </button>
              ))}
            </div>
          </Popover>
        )}
        <span className="bm-detail__spacer" />
        <Button size="sm" variant="ghost" icon="heart" className={item.favourite ? "bm-fav-on" : ""} aria-pressed={item.favourite} aria-label={item.favourite ? "Remove from favourites" : "Add to favourites"} title={item.favourite ? "Favourite" : "Add to favourites"} onClick={() => wrap(act.patch(item.id, { favourite: !item.favourite }))} />
        <MenuButton
          items={[
            item.url && { label: "Read the link again", icon: "repeat", onSelect: () => wrap(act.reread(item.id)) },
            item.url && !!navigator.clipboard && { label: "Copy link", icon: "copy", onSelect: copyLink },
            item.url && {
              label: "Change link",
              icon: "link",
              onSelect: async () => {
                const url = await dialog.prompt("Link", item.url);
                if (url && url.trim() !== item.url) wrap(act.patch(item.id, { url: url.trim() }));
              },
            },
            { label: "Delete", icon: "trash", danger: true, onSelect: () => void remove() },
          ]}
        />
      </div>

      <div className="bm-detail__scroll">
        {item.url ? (
          <a className="bm-detail__site" href={item.url} target="_blank" rel="noopener noreferrer">
            <Favicon src={item.favicon} host={item.host} size={16} />
            <span>{item.site || item.host}</span>
            <Icon name="arrow-up-right" size={12} />
          </a>
        ) : (
          <span className="bm-detail__site is-static">Uploaded picture</span>
        )}
        <textarea
          ref={titleRef}
          className="bm-detail__title"
          rows={1}
          value={title.value}
          aria-label="Title"
          placeholder="Untitled"
          onChange={(e) => title.onChange(e.target.value.replace(/\n/g, " "))}
          onBlur={title.commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
        {item.description && <Description text={item.description} />}
        {item.author && <p className="bm-detail__byline">By {item.author}{item.publishedAt ? ` · ${longDate(item.publishedAt)}` : ""}</p>}

        {item.url && (
          <div className="bm-detail__actions">
            <a className="cx-btn cx-btn--primary cx-btn--md" href={item.url} target="_blank" rel="noopener noreferrer">
              <Icon name="arrow-up-right" size={16} />
              <span className="cx-btn__label">Open</span>
            </a>
            {item.originUrl && (
              <a className="cx-btn cx-btn--secondary cx-btn--md" href={item.originUrl} target="_blank" rel="noopener noreferrer" title={item.originUrl}>
                <Icon name="link" size={16} />
                <span className="cx-btn__label">Source</span>
              </a>
            )}
            <Segmented
              size="sm"
              aria-label="Where it sits"
              value={item.status}
              onChange={(v) => wrap(act.patch(item.id, { status: v as Status }))}
              options={[
                ...(item.status === "inbox" ? [{ value: "inbox", label: "Inbox" }] : []),
                { value: "saved", label: "Saved" },
                { value: "later", label: "Read later" },
                { value: "archived", label: "Archived" },
              ]}
            />
          </div>
        )}
        {!item.url && (
          <div className="bm-detail__actions">
            <Segmented size="sm" aria-label="Where it sits" value={item.status} onChange={(v) => wrap(act.patch(item.id, { status: v as Status }))} options={[...(item.status === "inbox" ? [{ value: "inbox", label: "Inbox" }] : []), { value: "saved", label: "Saved" }, { value: "later", label: "Later" }, { value: "archived", label: "Archived" }]} />
          </div>
        )}
        {error && <p className="bm-error" role="alert">{error}</p>}

        <section className="bm-detail__section">
          <h4 className="cx-label">Collections</h4>
          <CollectionChips categories={idx.categories} value={item.categoryIds} onChange={(ids) => wrap(act.patch(item.id, { categoryIds: ids }))} onCreate={(name) => act.createCategory({ name })} />
        </section>
        <section className="bm-detail__section">
          <h4 className="cx-label">Tags</h4>
          <TagInput value={item.tags} known={idx.tags.map(([t]) => t)} onChange={(tags) => wrap(act.patch(item.id, { tags }))} />
        </section>
        <section className="bm-detail__section">
          <h4 className="cx-label">Note</h4>
          <textarea className="bm-detail__note" value={note.value} placeholder="Why you saved it, what to do with it…" rows={3} onChange={(e) => note.onChange(e.target.value)} onBlur={note.commit} aria-label="Note" />
        </section>

        <LocalCopy item={item} video={!!caps?.video} demo={!!caps?.demo} hasYtdlp={caps ? caps.video || caps.demo : true} onRead={() => navigate(`${BASE}/r/${item.id}`)} onError={setError} />

        <dl className="bm-detail__meta">
          <dt>Saved</dt>
          <dd>{longDate(item.createdAt)}</dd>
          {item.updatedAt !== item.createdAt && (
            <>
              <dt>Edited</dt>
              <dd>{ago(item.updatedAt)}</dd>
            </>
          )}
          {item.url && (
            <>
              <dt>Link</dt>
              <dd className="bm-detail__url" title={item.url}>{item.url.replace(/^https?:\/\/(www\.)?/, "")}</dd>
            </>
          )}
        </dl>
      </div>
    </div>
  );
}

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 240;
  return (
    <p className={`bm-detail__desc${open || !long ? " is-open" : ""}`}>
      {text}
      {long && (
        <button type="button" className="bm-link" onClick={() => setOpen((o) => !o)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </p>
  );
}

function LocalCopy({ item, video, demo, hasYtdlp, onRead, onError }: { item: Bookmark; video: boolean; demo: boolean; hasYtdlp: boolean; onRead: () => void; onError: (m: string) => void }) {
  const act = useActions();
  const dialog = useDialog();
  const modes = copyModes(item, video);
  const c = item.copy;
  const ask = (mode: CopyMode) => act.copy(item.id, mode).catch((e: Error) => onError(e.message));
  const videoSite = ["video", "tiktok", "reel"].includes(item.kind) && !modes.includes("video");
  return (
    <section className="bm-detail__section bm-copy">
      <h4 className="cx-label">Local copy</h4>
      {!c && (
        <>
          <p className="bm-copy__hint">Keep a copy in Cortex, in case the original disappears.</p>
          <div className="bm-copy__buttons">
            {modes.map((m) => (
              <Button key={m} size="sm" icon={COPY_LABEL[m].icon} onClick={() => void ask(m)} disabled={act.busy}>
                {COPY_LABEL[m].action}
              </Button>
            ))}
          </div>
          {videoSite && <p className="bm-copy__note">{demo ? "Video downloads aren't available on the demo account." : !hasYtdlp ? "Video downloads need yt-dlp on the server (see Settings → Bookmarks)." : "Videos can only be saved from the supported video sites."}</p>}
        </>
      )}
      {c && (c.status === "queued" || c.status === "saving") && (
        <div className="bm-copy__busy">
          <div className="bm-copy__row">
            <span>{c.status === "queued" ? "Waiting to start…" : c.mode === "video" ? "Downloading video…" : c.mode === "page" ? "Saving the page…" : "Saving the picture…"}</span>
            {c.progress !== null && c.status === "saving" && <span className="bm-copy__pct">{Math.round(c.progress * 100)}%</span>}
          </div>
          <div className={`bm-progress${c.progress === null || c.status === "queued" ? " is-indeterminate" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.progress !== null ? Math.round(c.progress * 100) : undefined}>
            <span style={{ width: `${Math.round((c.progress ?? 0) * 100)}%` }} />
          </div>
        </div>
      )}
      {c?.status === "done" && (
        <div className="bm-copy__done">
          <div className="bm-copy__row">
            <span className="bm-copy__ok">
              <Icon name="check" size={14} strokeWidth={2} />
              {c.mode === "video" ? "Video saved" : c.mode === "page" ? "Page saved" : "Picture saved"}
            </span>
            <span className="bm-copy__meta">{[bytes(c.size), ago(c.at)].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="bm-copy__buttons">
            {c.mode === "page" && (
              <Button size="sm" icon="note" onClick={onRead}>
                Read
              </Button>
            )}
            {c.file && (
              <a className="cx-btn cx-btn--secondary cx-btn--sm" href={storedSrc(c.file)} download target="_blank" rel="noopener">
                <Icon name="download" size={14} />
                <span className="cx-btn__label">Download</span>
              </a>
            )}
            <Button
              size="sm"
              variant="ghost"
              icon="trash"
              onClick={async () => {
                if (await dialog.confirm("Remove the local copy? The bookmark stays.", { confirmLabel: "Remove", danger: true })) act.clearCopy(item.id).catch((e: Error) => onError(e.message));
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
      {c?.status === "failed" && (
        <div className="bm-copy__failed">
          <p className="bm-error">{c.error || "Couldn't save a copy."}</p>
          <div className="bm-copy__buttons">
            {modes.map((m) => (
              <Button key={m} size="sm" icon={m === c.mode ? "repeat" : COPY_LABEL[m].icon} onClick={() => void ask(m)} disabled={act.busy}>
                {m === c.mode ? "Try again" : COPY_LABEL[m].action}
              </Button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
