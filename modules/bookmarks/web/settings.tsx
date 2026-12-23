import { useEffect, useRef, useState } from "react";
import { PageFrame, useRouter, uses12Hour } from "@cortex/core";
import { Badge, Button, Checkbox, dateLocale, Grid, Icon, Panel, Segmented, Toggle } from "@cortex/ui";
import "./bookmarks.css";
import { DOWNLOAD_PACES, type DownloadPace } from "../shared/types";
import { bytes, CatIcon, treeOf } from "./components";
import { BASE, useActions, useCapabilities, useDownloadActions, useDownloads, useIndex, usePrefs, useStorage } from "./data";

const num = (v: number) => v.toLocaleString(dateLocale());
const size = (v: number) => bytes(v) || "0 KB";

function hoursText(h: number) {
  if (h < 1) return "under an hour";
  if (h < 36) return `about ${Math.round(h)} ${Math.round(h) === 1 ? "hour" : "hours"}`;
  return `about ${Math.round(h / 24)} days`;
}

/** Collections marked for download, a batch at a time on a schedule. */
function DownloadsPanel() {
  const q = useDownloads();
  const act = useDownloadActions();
  const lib = useActions();
  const idx = useIndex();
  const { navigate } = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const p = q.data;
  const tree = treeOf(idx.categories);
  const live = idx.items.filter((i) => i.status !== "archived");
  const count = (id: string) => live.filter((i) => i.categoryIds.includes(id)).length;
  const pace = DOWNLOAD_PACES.find((x) => x.id === p?.pace) ?? DOWNLOAD_PACES[1];
  const left = p ? p.waiting + p.inFlight : 0;
  const perHour = (pace.batch * 60) / pace.everyMinutes;
  const marked = idx.categories.filter((c) => c.download);
  const parentMarked = (parentId: string | null) => !!parentId && !!idx.catById.get(parentId)?.download;
  return (
    <Panel span={7} label="Scheduled downloads" meta={p?.enabled ? "On" : "Off"}>
      <div className="settings-stack bm-set">
        <p className="settings-muted">Keep local copies of whole collections, a batch at a time, so a big import doesn't hammer the site. Mark collections below, or from a collection's menu in the sidebar.</p>
        {p && (
          <>
            <Toggle checked={p.enabled} onChange={(v) => void act.setPlan(v, p.pace)} label="Download marked collections on a schedule" />
            <div className="bm-set__row">
              <span className="bm-set__text">
                <span>Pace</span>
                <span className="settings-muted">
                  {pace.batch} every {pace.everyMinutes} minutes, up to {num(perHour * 24)} a day. Videos count too, at most 5 a batch.
                </span>
              </span>
              <Segmented size="sm" aria-label="Pace" value={p.pace} onChange={(v) => void act.setPlan(p.enabled, v as DownloadPace)} options={DOWNLOAD_PACES.map((x) => ({ value: x.id, label: x.label }))} />
            </div>
            {p.total > 0 && (
              <div className="bm-dl">
                <div className="bm-pin__bar" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-label="Downloaded">
                  <span style={{ width: `${(p.done / p.total) * 100}%` }} />
                </div>
                <p className="bm-dl__line">
                  {num(p.done)} of {num(p.total)} saved
                  {p.inFlight > 0 && ` · ${num(p.inFlight)} downloading now`}
                  {p.failed > 0 && ` · ${num(p.failed)} failed`}
                  {left > 0 && p.enabled && ` · ${hoursText(left / perHour)} to go`}
                </p>
                <p className="settings-muted">
                  {p.enabled && p.nextRunAt && left > 0 ? `Next batch ${Date.parse(p.nextRunAt) <= Date.now() ? "within 5 minutes" : `at ${new Date(p.nextRunAt).toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit", hour12: uses12Hour() })}`}.` : !p.enabled && left > 0 ? "The schedule is off." : left === 0 ? "Everything marked is saved." : ""}
                </p>
              </div>
            )}
            <div className="bm-pin__row">
              <Button
                size="sm"
                variant="secondary"
                icon="download"
                disabled={!p.waiting || p.inFlight > 0}
                onClick={async () => {
                  const n = await act.runNow();
                  setNote(n ? `Queued ${num(n)}.` : "Nothing to queue right now.");
                }}
              >
                Download a batch now
              </Button>
              {p.failed > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="repeat"
                  onClick={async () => {
                    const n = await act.retry();
                    setNote(`${num(n)} will be tried again in the next batch.`);
                  }}
                >
                  Retry failed
                </Button>
              )}
              {note && <span className="settings-muted">{note}</span>}
            </div>
          </>
        )}
        <div className="bm-dl__cols">
          <span className="cx-label">Collections to download{marked.length ? ` · ${marked.length}` : ""}</span>
          {tree.length === 0 ? (
            <p className="settings-muted">No collections yet.</p>
          ) : (
            <ul>
              {tree.map(({ cat, depth }) => {
                const viaParent = parentMarked(cat.parentId);
                return (
                  <li key={cat.id} style={{ paddingLeft: depth ? 22 : 0 }}>
                    <Checkbox checked={cat.download || viaParent} disabled={viaParent} onChange={(v) => void lib.patchCategory(cat.id, { download: v }).then(() => q.refetch())} label={<span className="bm-dl__cat"><CatIcon cat={cat} size={14} />{cat.name}</span>} />
                    <button type="button" className="bm-dl__n" onClick={() => navigate(`${BASE}/c/${cat.id}`)}>
                      {num(count(cat.id))}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** How much Bookmarks keeps on disk. */
function StoragePanel() {
  const q = useStorage();
  const s = q.data;
  return (
    <Panel span={5} label="Storage" meta={s ? size(s.total) : undefined}>
      <div className="settings-stack bm-set">
        {!s ? (
          <p className="settings-muted">{q.isError ? "Couldn't read storage." : "Measuring…"}</p>
        ) : (
          <>
            <div className="bm-store">
              <span className="bm-store__total">{size(s.total)}</span>
              <span className="settings-muted">used by Bookmarks</span>
            </div>
            <div className="bm-store__bar" aria-hidden>
              <span className="bm-store__seg bm-store__seg--copies" style={{ flexGrow: s.copies || 0.0001 }} />
              <span className="bm-store__seg" style={{ flexGrow: s.previews || 0.0001 }} />
            </div>
            <dl className="bm-store__list">
              <div>
                <dt>
                  <span className="bm-store__key bm-store__key--copies" />
                  Downloads
                </dt>
                <dd>
                  {size(s.copies)} · {num(s.copiesCount)} {s.copiesCount === 1 ? "copy" : "copies"}
                </dd>
              </div>
              <div>
                <dt>
                  <span className="bm-store__key" />
                  Previews and icons
                </dt>
                <dd>{size(s.previews)}</dd>
              </div>
              <div>
                <dt>All your files in Cortex</dt>
                <dd>{size(s.account)}</dd>
              </div>
              {s.diskFree !== null && (
                <div>
                  <dt>Free on the server</dt>
                  <dd>{size(s.diskFree)}</dd>
                </div>
              )}
            </dl>
            <p className="settings-muted">Imported pins don't use space until they're downloaded. Removing a copy from a bookmark frees its space after the trash empties.</p>
          </>
        )}
      </div>
    </Panel>
  );
}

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
        <DownloadsPanel />
        <StoragePanel />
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
