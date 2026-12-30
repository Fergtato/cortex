import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { EIcon, type EIconName } from "./icons";

/*
 * The empty state of an image, video or file block: upload a file or paste
 * a link, like Notion's. Lives inside a node view, so its own inputs keep
 * their keys and clicks (the wrapper stops propagation).
 */

export interface MediaPlaceholderProps {
  icon: EIconName;
  label: string;
  /** Accept attribute for the file picker; omit to hide Upload. */
  accept?: string;
  uploadLabel?: string;
  /** Upload a picked file; resolve to an error message or nothing. */
  onFile?: (file: File) => Promise<string | void>;
  /** Use a link; return an error message when it isn't usable. */
  onLink?: (url: string) => string | void;
  /** Opens the image search; shown as a third choice. */
  onSearch?: () => void;
  linkPlaceholder?: string;
  linkNote?: string;
  onRemove: () => void;
}

export function MediaPlaceholder({ icon, label, accept, uploadLabel = "Upload", onFile, onLink, onSearch, linkPlaceholder = "Paste a link", linkNote, onRemove }: MediaPlaceholderProps) {
  const [tab, setTab] = useState<"upload" | "link">(onFile ? "upload" : "link");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (!file || !onFile) return;
    setBusy(true);
    setError("");
    try {
      const err = await onFile(file);
      if (err) setError(err);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    if (!onLink || !url.trim()) return;
    const err = onLink(url.trim());
    if (err) setError(err);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      (e.target as HTMLInputElement).blur();
    }
  };

  return (
    <div
      className={`nx-media-empty${busy ? " is-busy" : ""}`}
      onDragOver={(e) => {
        if (onFile && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        const f = e.dataTransfer.files?.[0];
        if (!f || !onFile) return;
        e.preventDefault();
        e.stopPropagation();
        void pick(f);
      }}
    >
      <div className="nx-media-empty__head">
        <span className="nx-media-empty__glyph"><EIcon name={icon} size={18} /></span>
        <span className="nx-media-empty__label">{label}</span>
        {onFile && onLink && (
          <span className="nx-seg" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "upload"} className="nx-seg__btn" onClick={() => (setTab("upload"), setError(""))}>
              Upload
            </button>
            <button type="button" role="tab" aria-selected={tab === "link"} className="nx-seg__btn" onClick={() => (setTab("link"), setError(""))}>
              Link
            </button>
            {onSearch && (
              <button type="button" className="nx-seg__btn" onClick={onSearch}>
                Search
              </button>
            )}
          </span>
        )}
        <button type="button" className="nx-icon-btn nx-media-empty__remove" title="Remove block" aria-label="Remove block" onClick={onRemove}>
          <EIcon name="x" size={14} />
        </button>
      </div>
      {tab === "upload" && onFile ? (
        <div className="nx-media-empty__body">
          <button type="button" className="nx-btn nx-btn--primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            <EIcon name="upload" size={14} />
            {busy ? "Uploading…" : uploadLabel}
          </button>
          <span className="nx-media-empty__note">or drop a file here</span>
          <input ref={fileRef} type="file" accept={accept} hidden onChange={(e) => void pick(e.target.files?.[0] ?? undefined)} />
        </div>
      ) : (
        <div className="nx-media-empty__body">
          <input
            className="nx-input"
            type="url"
            value={url}
            placeholder={linkPlaceholder}
            onChange={(e) => (setUrl(e.target.value), setError(""))}
            onKeyDown={onKey}
            autoFocus
          />
          <button type="button" className="nx-btn nx-btn--primary" disabled={!url.trim()} onClick={submit}>
            Embed
          </button>
        </div>
      )}
      {error ? <p className="nx-media-empty__error" role="alert">{error}</p> : linkNote && tab === "link" ? <p className="nx-media-empty__note">{linkNote}</p> : null}
    </div>
  );
}

/** A usable http(s) URL, or null. Bare domains get https://. */
export function normalizeUrl(raw: string): URL | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}
