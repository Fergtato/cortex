import { useEffect, useRef, useState } from "react";
import { PageFrame } from "@cortex/core";
import { Badge, Grid, Icon, Panel, Segmented, Toggle } from "@cortex/ui";
import "./bookmarks.css";
import { BASE, useCapabilities, usePrefs } from "./data";

/** Settings → Bookmarks: saving from the browser, defaults, and the server's video download status. */
export function BookmarksSettings() {
  const { prefs, setPrefs, loaded } = usePrefs();
  const caps = useCapabilities().data;
  const origin = window.location.origin;
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  const addUrl = `${origin}${BASE}/add?url=`;
  const code = `javascript:(()=>{window.open('${origin}${BASE}/add?popup=1&url='+encodeURIComponent(location.href),'cortex-bookmarks','width=560,height=720')})()`;
  // React warns about javascript: links it renders, so the bookmarklet's address is set directly
  useEffect(() => {
    link.current?.setAttribute("href", code);
  }, [code]);
  const copy = () => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(addUrl).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <PageFrame crumbs={["Settings", "Bookmarks"]} title="Bookmarks" subtitle="Saving from your browser, how the library looks, and local copies.">
      <Grid>
        <Panel span={7} label="Save from your browser">
          <div className="settings-stack bm-set">
            <p className="settings-muted">Drag this button to your bookmarks bar. On any page, click it to save that page to Cortex.</p>
            <a ref={link} className="bm-bookmarklet" onClick={(e) => e.preventDefault()} draggable title="Drag to your bookmarks bar">
              <Icon name="bookmark" size={14} />
              Save to Cortex
            </a>
            <div className="bm-set__row">
              <span className="bm-set__text">
                <span>Add link</span>
                <span className="settings-muted">For phone shortcuts and other apps: open this address with the link on the end.</span>
              </span>
            </div>
            <div className="bm-set__code">
              <code>{addUrl}</code>
              {!!navigator.clipboard && (
                <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={copy}>
                  <Icon name={copied ? "check" : "copy"} size={14} />
                  <span className="cx-btn__label">{copied ? "Copied" : "Copy"}</span>
                </button>
              )}
            </div>
            <p className="settings-muted">You can also paste a link anywhere in Bookmarks, or drop links and pictures onto it.</p>
          </div>
        </Panel>
        <Panel span={5} label="Library">
          <div className="settings-stack bm-set">
            <div className="bm-set__row">
              <span className="bm-set__text">
                <span>Layout</span>
              </span>
              <Segmented size="sm" aria-label="Layout" value={prefs.view} onChange={(v) => loaded && setPrefs({ view: v as "grid" | "list" })} options={[{ value: "grid", label: "Grid" }, { value: "list", label: "List" }]} />
            </div>
            <div className="bm-set__row">
              <span className="bm-set__text">
                <span>Card size</span>
              </span>
              <Segmented size="sm" aria-label="Card size" value={prefs.size} onChange={(v) => loaded && setPrefs({ size: v as "s" | "m" | "l" })} options={[{ value: "s", label: "S" }, { value: "m", label: "M" }, { value: "l", label: "L" }]} />
            </div>
            <div className="bm-set__row">
              <span className="bm-set__text">
                <span>Card details</span>
                <span className="settings-muted">On the picture when you hover, or always below it.</span>
              </span>
              <Segmented size="sm" aria-label="Card details" value={prefs.cardStyle} onChange={(v) => loaded && setPrefs({ cardStyle: v as "overlay" | "footer" })} options={[{ value: "overlay", label: "On hover" }, { value: "footer", label: "Below" }]} />
            </div>
            <Toggle checked={prefs.showDesc} disabled={!loaded} onChange={(v) => setPrefs({ showDesc: v })} label="Show descriptions on cards" />
            <Toggle checked={prefs.autoCopy} disabled={!loaded} onChange={(v) => setPrefs({ autoCopy: v })} label="Save a copy of new bookmarks" />
            <p className="settings-muted">Pictures keep the picture, articles keep their text, videos download (when the server can).</p>
          </div>
        </Panel>
        <Panel span={7} label="Video downloads">
          <div className="settings-stack bm-set">
            {!caps ? null : caps.demo ? (
              <p className="settings-muted">Not available on the demo account.</p>
            ) : caps.video ? (
              <>
                <div className="bm-set__row">
                  <span className="bm-set__text">
                    <span>yt-dlp</span>
                    <span className="settings-muted">Videos from YouTube, TikTok, Instagram, Pinterest, Vimeo, X, Reddit, Facebook and a few others, up to 720p and {caps.videoMaxMb} MB.</span>
                  </span>
                  <Badge tone="positive" dot>
                    Ready
                  </Badge>
                </div>
                {!caps.merge && <p className="settings-muted">ffmpeg isn't installed, so only videos the site serves as one file can be saved (YouTube then tops out at 360p).</p>}
              </>
            ) : (
              <div className="bm-set__row">
                <span className="bm-set__text">
                  <span>yt-dlp isn't installed</span>
                  <span className="settings-muted">The Cortex Docker image includes it. Running Cortex another way, install yt-dlp (and ffmpeg) or set YTDLP_PATH.</span>
                </span>
                <Badge>Off</Badge>
              </div>
            )}
          </div>
        </Panel>
      </Grid>
    </PageFrame>
  );
}
