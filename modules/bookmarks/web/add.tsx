import { useEffect, useRef, useState } from "react";
import { pickImage } from "@cortex/core";
import { Button, Icon, Toggle } from "hexium";
import { KIND_LABELS, type Bookmark, type Unfurled } from "../shared/types";
import { CollectionChips, Favicon, KIND_ICON, Modal, TagInput } from "./components";
import { useActions, useIndex, usePrefs } from "./data";

/*
 * Saving: paste a link, see what it is, file it (collections, tags, read
 * later, keep a copy) and save. Reached from the Add button, paste or drop
 * on the page, the bookmarklet and /bookmarks/add?url=.
 */

const looksLikeUrl = (s: string) => /^https?:\/\/\S+\.\S+/i.test(s.trim());

export function AddDialog({ initialUrl = "", initialCategory, toInbox, popup, onClose, onSaved, onOpen }: { initialUrl?: string; initialCategory?: string; toInbox?: boolean; popup?: boolean; onClose: () => void; onSaved: (item: Bookmark, existing: boolean) => void; onOpen: (id: string) => void }) {
  const idx = useIndex();
  const act = useActions();
  const { prefs } = usePrefs();
  const [url, setUrl] = useState(initialUrl);
  const [preview, setPreview] = useState<Unfurled | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>(initialCategory ? [initialCategory] : []);
  const [later, setLater] = useState(false);
  const [inbox, setInbox] = useState(!!toInbox);
  const [copy, setCopy] = useState(prefs.autoCopy);
  const status = inbox ? "inbox" : later ? "later" : undefined;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const asked = useRef("");

  useEffect(() => setCopy(prefs.autoCopy), [prefs.autoCopy]);

  const read = async (raw: string) => {
    const u = raw.trim();
    if (!looksLikeUrl(u) || asked.current === u) return;
    asked.current = u;
    setReading(true);
    setError("");
    try {
      const p = await act.unfurl(u);
      if (asked.current !== u) return;
      setPreview(p);
      setTitle(p.title);
    } catch (e) {
      if (asked.current === u) {
        setPreview(null);
        setError((e as Error).message);
      }
    } finally {
      if (asked.current === u) setReading(false);
    }
  };

  useEffect(() => {
    if (initialUrl) void read(initialUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialUrl]);

  const save = async () => {
    const u = url.trim();
    if (!looksLikeUrl(u)) return setError("Paste a full link, starting with https://");
    setSaving(true);
    setError("");
    try {
      const r = await act.create({ url: u, title: title.trim() || undefined, tags, categoryIds: cats, status, copy });
      setSaved(true);
      onSaved(r.item, r.existing);
      if (popup && window.opener) window.setTimeout(() => window.close(), 900);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const upload = async () => {
    const ref = await pickImage({ maxDim: 3200 });
    if (!ref) return;
    setSaving(true);
    try {
      const r = await act.create({ image: ref, title: "", tags, categoryIds: cats, status });
      onSaved(r.item, false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (saved && popup) {
    return (
      <Modal label="Saved" onClose={onClose} className="bm-add bm-add--done">
        <div className="bm-empty">
          <span className="bm-done-mark"><Icon name="check" size={20} strokeWidth={2} /></span>
          <p>Saved to Bookmarks.</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal label="Save a bookmark" onClose={onClose} className="bm-add">
      <form
        className="bm-add__form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save();
          }
        }}
      >
        <div className="bm-add__head">
          <h2>Save a bookmark</h2>
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </div>
        <label className="bm-add__url">
          <Icon name="link" size={16} />
          <input
            autoFocus
            value={url}
            inputMode="url"
            placeholder="Paste a link"
            aria-label="Link"
            onChange={(e) => {
              setUrl(e.target.value);
              if (looksLikeUrl(e.target.value) && e.target.value.length - url.length > 6) void read(e.target.value);
            }}
            onBlur={() => void read(url)}
          />
          {reading && <span className="bm-spinner" aria-label="Reading the link" />}
        </label>

        {preview?.existingId && (
          <div className="bm-add__exists">
            <span>Already in your library. Saving adds these tags and collections to it.</span>
            <button type="button" className="bm-link" onClick={() => onOpen(preview.existingId!)}>
              Open it
            </button>
          </div>
        )}

        {(preview || reading) && (
          <div className={`bm-add__preview${reading ? " is-loading" : ""}`}>
            <div className="bm-add__thumb">{preview?.imageUrl ? <img src={preview.imageUrl} alt="" referrerPolicy="no-referrer" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} /> : <Icon name={preview ? KIND_ICON[preview.kind] : "link"} size={20} />}</div>
            <div className="bm-add__meta">
              {preview ? (
                <>
                  <span className="bm-add__site">
                    <Favicon src={null} host={preview.host} size={12} />
                    {preview.site}
                    <span className="bm-add__dot">·</span>
                    <Icon name={KIND_ICON[preview.kind]} size={12} />
                    {KIND_LABELS[preview.kind].one}
                  </span>
                  <input className="bm-add__title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" placeholder="Title" />
                  {preview.description && <p className="bm-add__desc">{preview.description}</p>}
                </>
              ) : (
                <>
                  <span className="bm-skel" style={{ width: "40%" }} />
                  <span className="bm-skel" style={{ width: "85%", height: 16 }} />
                  <span className="bm-skel" style={{ width: "70%" }} />
                </>
              )}
            </div>
          </div>
        )}

        <div className="bm-add__fields">
          <div className="bm-field">
            <span className="cx-label">Collections</span>
            <CollectionChips categories={idx.categories} value={cats} onChange={setCats} onCreate={(name) => act.createCategory({ name })} />
          </div>
          <div className="bm-field">
            <span className="cx-label">Tags</span>
            <TagInput value={tags} onChange={setTags} known={idx.tags.map(([t]) => t)} />
          </div>
          <div className="bm-add__toggles">
            <Toggle checked={inbox} onChange={(on) => (setInbox(on), on && setLater(false))} label="Sort later" />
            <Toggle checked={later} onChange={(on) => (setLater(on), on && setInbox(false))} label="Read later" />
            <Toggle checked={copy} onChange={setCopy} label="Save a copy" />
          </div>
        </div>

        {error && <p className="bm-error" role="alert">{error}</p>}

        <div className="bm-add__foot">
          <button type="button" className="bm-link" onClick={() => void upload()} disabled={saving}>
            <Icon name="image" size={14} />
            Upload a picture instead
          </button>
          <span className="bm-detail__spacer" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving || !looksLikeUrl(url)} kbd="⌘↵">
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
