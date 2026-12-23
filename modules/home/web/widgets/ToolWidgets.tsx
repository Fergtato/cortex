import { useEffect, useState, type CSSProperties } from "react";
import { boolConf, numConf, oneOf, pickImage, storedSrc, uploadFile, SettingNumber, SettingRow, SettingSegmented, SettingText, SettingToggle, StoredImg, strConf, useWidgetChrome, useWidgetTitle, WidgetEmpty, WidgetHeader, type WidgetProps } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { SELECT_COLORS, type SelectColor } from "@cortex/icons/colors";
import { useFitText } from "./fit";

/* ================================================================ timer */

export const DEFAULT_PRESETS = [60, 300, 600, 1500];

/** 30 → "30s", 90 → "1.5m", 3600 → "1h". */
export function fmtDuration(s: number): string {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round((s / 60) * 10) / 10}m`;
  return `${Math.round((s / 3600) * 10) / 10}h`;
}

/** "30s" | "1.5m" | "1h" | bare number (minutes) → seconds, or null. */
function parseDuration(token: string): number | null {
  const m = token.trim().match(/^(\d+(?:\.\d+)?)\s*(s|m|h)?$/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  const s = unit === "h" ? n * 3600 : unit === "m" ? n * 60 : n;
  return s > 0 && s <= 86400 ? Math.round(s) : null;
}

function fmtClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** A soft two-note chime; silent where audio isn't available. */
function chime() {
  try {
    const ctx = new window.AudioContext();
    [880, 1320].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      osc.start(t);
      osc.stop(t + 0.95);
    });
    window.setTimeout(() => void ctx.close(), 1400);
  } catch {
    /* no audio */
  }
}

function presetsOf(c: Record<string, unknown>): number[] {
  const p = c.presets;
  return Array.isArray(p) && p.length > 0 && p.every((n) => typeof n === "number" && n > 0) ? (p as number[]).slice(0, 8) : DEFAULT_PRESETS;
}

type Phase = "focus" | "short" | "long";
interface TimerState {
  total: number;
  /** ms left when paused; null while running. */
  left: number | null;
  /** Running: when it ends (epoch ms). */
  end: number | null;
  phase: Phase;
  round: number;
}

const storeKey = (id: string) => `cortex.timer.${id}`;
function loadState(id: string): TimerState | null {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(id)) ?? "null");
    return v && typeof v.total === "number" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Countdown or focus (pomodoro) timer with a progress ring. It keeps running
 * across reloads (state per browser), chimes and flashes at zero, and a focus
 * session moves on to its break by itself.
 */
export function TimerWidget({ widget, preview }: WidgetProps) {
  const c = widget.config;
  const focus = c.mode === "focus";
  const presets = presetsOf(c);
  const lengths: Record<Phase, number> = { focus: numConf(c, "focus", 25, 1, 180) * 60, short: numConf(c, "short", 5, 1, 60) * 60, long: numConf(c, "long", 15, 1, 90) * 60 };
  const rounds = numConf(c, "rounds", 4, 1, 12);
  const initial: TimerState = { total: focus ? lengths.focus : presets[0], left: (focus ? lengths.focus : presets[0]) * 1000, end: null, phase: "focus", round: 1 };
  const [st, setSt] = useState<TimerState>(() => (preview ? null : loadState(widget.id)) ?? initial);
  const [, tick] = useState(0);
  const [flash, setFlash] = useState(false);
  const title = useWidgetTitle(focus ? "Focus" : "Timer");

  const save = (next: TimerState) => {
    setSt(next);
    if (!preview) localStorage.setItem(storeKey(widget.id), JSON.stringify(next));
  };

  const remaining = st.end ? Math.max(0, st.end - Date.now()) : (st.left ?? st.total * 1000);
  const running = st.end !== null;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      if (Date.now() >= (st.end ?? 0)) {
        if (boolConf(c, "sound", true) && !preview) chime();
        setFlash(true);
        window.setTimeout(() => setFlash(false), 3000);
        if (focus) {
          const nextPhase: Phase = st.phase === "focus" ? (st.round >= rounds ? "long" : "short") : "focus";
          const round = st.phase === "focus" ? st.round : st.phase === "long" ? 1 : st.round + 1;
          const total = lengths[nextPhase];
          save({ total, phase: nextPhase, round, end: boolConf(c, "autoStart", true) ? Date.now() + total * 1000 : null, left: total * 1000 });
        } else save({ ...st, end: null, left: 0 });
      } else tick((n) => n + 1);
    }, 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, st]);

  const start = (seconds?: number) => {
    setFlash(false);
    if (seconds) return save({ ...st, total: seconds, end: Date.now() + seconds * 1000, left: null });
    if (running) return save({ ...st, end: null, left: remaining });
    const left = remaining > 0 ? remaining : st.total * 1000;
    save({ ...st, end: Date.now() + left, left: null });
  };
  const reset = () => {
    setFlash(false);
    save(focus ? { ...initial } : { ...st, end: null, left: st.total * 1000 });
  };

  const progress = st.total ? 1 - remaining / (st.total * 1000) : 0;
  const R = 44;
  const C = 2 * Math.PI * R;
  const label = focus ? (st.phase === "focus" ? `Focus · ${st.round} of ${rounds}` : st.phase === "short" ? "Short break" : "Long break") : running ? `${fmtDuration(st.total)} timer` : remaining === 0 ? "Done" : "Ready";
  const time = fmtClock(remaining);

  return (
    <div className={`hw-timer${flash ? " is-flashing" : ""}${running ? " is-running" : ""}${focus && st.phase !== "focus" ? " is-break" : ""}`}>
      {title && <span className="hw-timer__title">{title}</span>}
      <div className="hw-timer__dial">
        <svg viewBox="0 0 100 100" className="hw-timer__ring" aria-hidden>
          <circle cx="50" cy="50" r={R} className="hw-timer__track" />
          <circle cx="50" cy="50" r={R} className="hw-timer__progress" strokeDasharray={C} strokeDashoffset={C * (1 - progress)} transform="rotate(-90 50 50)" />
        </svg>
        <div className="hw-timer__readout" style={{ "--chars": time.length } as CSSProperties}>
          <span className="hw-timer__time" role="timer" aria-live="off">
            {time}
          </span>
          <span className="hw-timer__label">{label}</span>
        </div>
      </div>
      {!focus && (
        <div className="hw-timer__presets" role="group" aria-label="Start a preset">
          {presets.map((s) => (
            <button key={s} type="button" className="hw-chip" aria-pressed={s === st.total} onClick={() => start(s)}>
              {fmtDuration(s)}
            </button>
          ))}
        </div>
      )}
      <div className="hw-timer__controls">
        <button type="button" className="hw-round hw-round--primary" aria-label={running ? "Pause" : "Start"} onClick={() => start()}>
          {running ? (
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
              <path d="M8 5v14M16 5v14" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          ) : (
            <Icon name="play" size={16} />
          )}
        </button>
        <button type="button" className="hw-round" aria-label="Reset" onClick={reset}>
          <Icon name="undo" size={14} />
        </button>
      </div>
    </div>
  );
}

export function TimerConfig({ widget, dash }: WidgetProps) {
  const c = widget.config;
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  const presets = presetsOf(c);
  return (
    <>
      <SettingSegmented label="Mode" value={c.mode === "focus" ? "focus" : "countdown"} options={[{ value: "countdown", label: "Countdown" }, { value: "focus", label: "Focus sessions" }]} onChange={(mode) => set({ mode })} />
      {c.mode === "focus" ? (
        <>
          <SettingNumber label="Focus" suffix="min" value={numConf(c, "focus", 25, 1, 180)} min={1} max={180} onChange={(focus) => set({ focus })} />
          <SettingNumber label="Short break" suffix="min" value={numConf(c, "short", 5, 1, 60)} min={1} max={60} onChange={(short) => set({ short })} />
          <SettingNumber label="Long break" suffix="min" value={numConf(c, "long", 15, 1, 90)} min={1} max={90} onChange={(long) => set({ long })} />
          <SettingNumber label="Sessions before a long break" value={numConf(c, "rounds", 4, 1, 12)} min={1} max={12} onChange={(rounds) => set({ rounds })} />
          <SettingToggle label="Start the next one automatically" checked={boolConf(c, "autoStart", true)} onChange={(autoStart) => set({ autoStart })} />
        </>
      ) : (
        <SettingText
          label="Presets"
          hint="Comma-separated: 30s, 5m, 1.5h. Plain numbers are minutes."
          value={presets.map(fmtDuration).join(", ")}
          commitOnBlur
          onChange={(text) => {
            const parsed = text.split(",").map(parseDuration).filter((n): n is number => n !== null);
            if (parsed.length) set({ presets: parsed });
          }}
        />
      )}
      <SettingToggle label="Chime at zero" checked={boolConf(c, "sound", true)} onChange={(sound) => set({ sound })} />
    </>
  );
}

/* ================================================================= text */

const SIZES = { s: 12, m: 14, l: 20, xl: 30 } as const;

/** A note. "Fit" (the default for new notes) sizes the text to fill the box. */
export function TextWidget({ widget }: WidgetProps) {
  const c = widget.config;
  const text = strConf(c, "text");
  const size = oneOf(c, "size", ["auto", "s", "m", "l", "xl"] as const);
  const color = SELECT_COLORS.includes(c.color as SelectColor) ? (c.color as SelectColor) : null;
  const fit = useFitText<HTMLDivElement>(text, { min: 12, max: 64, enabled: size === "auto" && !!text });
  const title = useWidgetTitle("");
  if (!text) return <WidgetEmpty icon="note" title="Empty note" hint="Write it in the widget's settings." />;
  return (
    <div className="hw-text-wrap">
      {title && <WidgetHeader title={title} />}
      <div
        ref={fit.ref}
        className={`hw-text hw-text--${oneOf(c, "valign", ["top", "middle", "bottom"] as const)}`}
        style={{ textAlign: oneOf(c, "align", ["left", "center", "right"] as const), ...(size !== "auto" ? { fontSize: SIZES[size] } : null), ...(color ? { color: `var(--sel-${color})` } : null) }}
      >
        {text}
      </div>
    </div>
  );
}

export function TextConfig({ widget, dash }: WidgetProps) {
  const c = widget.config;
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingText label="Text" multiline rows={6} value={strConf(c, "text")} placeholder="Type something" maxLength={4000} onChange={(text) => set({ text })} />
      <SettingSegmented
        label="Size"
        value={oneOf(c, "size", ["auto", "s", "m", "l", "xl"] as const)}
        options={[
          { value: "auto", label: "Fit" },
          { value: "s", label: "S" },
          { value: "m", label: "M" },
          { value: "l", label: "L" },
          { value: "xl", label: "XL" },
        ]}
        onChange={(size) => set({ size })}
      />
      <SettingSegmented label="Align" value={oneOf(c, "align", ["left", "center", "right"] as const)} options={[{ value: "left", label: "Left" }, { value: "center", label: "Centre" }, { value: "right", label: "Right" }]} onChange={(align) => set({ align })} />
      <SettingSegmented label="Position" value={oneOf(c, "valign", ["top", "middle", "bottom"] as const)} options={[{ value: "top", label: "Top" }, { value: "middle", label: "Middle" }, { value: "bottom", label: "Bottom" }]} onChange={(valign) => set({ valign })} />
      <div className="ws-row">
        <span className="ws-row__label">Text colour</span>
        <div className="ws-swatches" role="radiogroup" aria-label="Text colour">
          <button type="button" role="radio" aria-checked={!c.color} className="ws-swatch" style={{ background: "var(--ink-100)" }} title="Ink" onClick={() => set({ color: null })} />
          {SELECT_COLORS.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={c.color === k} className="ws-swatch" style={{ background: `var(--sel-${k})` }} title={k} onClick={() => set({ color: k })} />
          ))}
        </div>
      </div>
    </>
  );
}

/* ================================================================ quote */

/** Short lines from writers long out of copyright. */
const QUOTES: [string, string][] = [
  ["We suffer more often in imagination than in reality.", "Seneca"],
  ["Luck is what happens when preparation meets opportunity.", "Seneca"],
  ["The happiness of your life depends upon the quality of your thoughts.", "Marcus Aurelius"],
  ["Waste no more time arguing what a good man should be. Be one.", "Marcus Aurelius"],
  ["The impediment to action advances action. What stands in the way becomes the way.", "Marcus Aurelius"],
  ["It is not that we have a short time to live, but that we waste a lot of it.", "Seneca"],
  ["First say to yourself what you would be; and then do what you have to do.", "Epictetus"],
  ["No man is free who is not master of himself.", "Epictetus"],
  ["A journey of a thousand miles begins with a single step.", "Lao Tzu"],
  ["Nature does not hurry, yet everything is accomplished.", "Lao Tzu"],
  ["It does not matter how slowly you go as long as you do not stop.", "Confucius"],
  ["Well begun is half done.", "Aristotle"],
  ["We are what we repeatedly do.", "Aristotle"],
  ["Simplicity is the ultimate sophistication.", "Leonardo da Vinci"],
  ["Lost time is never found again.", "Benjamin Franklin"],
  ["Well done is better than well said.", "Benjamin Franklin"],
  ["Our life is frittered away by detail. Simplify, simplify.", "Henry David Thoreau"],
  ["Go confidently in the direction of your dreams.", "Henry David Thoreau"],
  ["Do not go where the path may lead, go instead where there is no path and leave a trail.", "Ralph Waldo Emerson"],
  ["Write it on your heart that every day is the best day in the year.", "Ralph Waldo Emerson"],
  ["The secret of getting ahead is getting started.", "Mark Twain"],
  ["Continuous improvement is better than delayed perfection.", "Mark Twain"],
  ["Be yourself; everyone else is already taken.", "Oscar Wilde"],
  ["Little by little, one travels far.", "J. R. R. Tolkien"],
  ["Energy and persistence conquer all things.", "Benjamin Franklin"],
  ["What we think, we become.", "Buddha"],
  ["The best way out is always through.", "Robert Frost"],
  ["Knowing is not enough; we must apply.", "Johann Wolfgang von Goethe"],
  ["Whatever you can do, or dream you can, begin it.", "Johann Wolfgang von Goethe"],
  ["He who has a why to live can bear almost any how.", "Friedrich Nietzsche"],
];

function dayIndex(): number {
  const d = new Date();
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** A quote of the day (the same one all day), or your own words. */
export function QuoteWidget({ widget }: WidgetProps) {
  const c = widget.config;
  const custom = c.source === "custom" && strConf(c, "text").trim();
  const [text, author] = custom ? [strConf(c, "text").trim(), strConf(c, "author").trim()] : QUOTES[dayIndex() % QUOTES.length];
  const fit = useFitText<HTMLQuoteElement>(text + author, { min: 12, max: 40 });
  return (
    <figure className="hw-quote">
      <blockquote ref={fit.ref} className="hw-quote__text">
        <span>{text}</span>
        {author && <figcaption className="hw-quote__by">{author}</figcaption>}
      </blockquote>
    </figure>
  );
}

export function QuoteConfig({ widget, dash }: WidgetProps) {
  const c = widget.config;
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingSegmented label="Quote" value={c.source === "custom" ? "custom" : "daily"} options={[{ value: "daily", label: "A new one daily" }, { value: "custom", label: "My own" }]} onChange={(source) => set({ source })} />
      {c.source === "custom" && (
        <>
          <SettingText label="Words" multiline rows={3} value={strConf(c, "text")} maxLength={400} onChange={(text) => set({ text })} />
          <SettingText label="Who said it" value={strConf(c, "author")} maxLength={80} onChange={(author) => set({ author })} />
        </>
      )}
    </>
  );
}

/* ================================================================ links */

interface Link {
  title: string;
  url: string;
}

const linksOf = (c: Record<string, unknown>): Link[] => (Array.isArray(c.links) ? c.links.filter((l): l is Link => !!l && typeof (l as Link).url === "string").slice(0, 48) : []);

function safeUrl(u: string): URL | null {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u.trim()) ? u.trim() : `https://${u.trim()}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const hue = (s: string) => SELECT_COLORS[[...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % SELECT_COLORS.length];

/** Your bookmarks as tiles or a list. Links open in a new tab. */
export function LinksWidget({ widget }: WidgetProps) {
  const links = linksOf(widget.config).map((l) => ({ ...l, u: safeUrl(l.url) })).filter((l) => l.u);
  const list = widget.config.layout === "list";
  if (!links.length) return <WidgetEmpty icon="link" title="No links yet" hint="Add the sites you visit most in this widget's settings." />;
  return (
    <div className="hw-links">
      <WidgetHeader title="Links" meta={links.length} />
      <div className={list ? "hw-links__list" : "hw-links__tiles"}>
        {links.map((l, i) => {
          const host = l.u!.hostname.replace(/^www\./, "");
          const name = l.title.trim() || host;
          return (
            <a key={i} className="hw-link" href={l.u!.toString()} target="_blank" rel="noopener noreferrer" title={l.u!.toString()}>
              <span className="hw-link__mark" style={{ "--mark": `var(--sel-${hue(host)})` } as CSSProperties} aria-hidden>
                {name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 1).toUpperCase() || "·"}
              </span>
              <span className="hw-link__text">
                <span className="hw-link__name">{name}</span>
                {list && <span className="hw-link__host">{host}</span>}
              </span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

export function LinksConfig({ widget, dash }: WidgetProps) {
  const links = linksOf(widget.config);
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const ok = safeUrl(url);
  const add = () => {
    if (!ok) return;
    set({ links: [...links, { title: title.trim(), url: ok.toString() }] });
    setUrl("");
    setTitle("");
  };
  return (
    <>
      <SettingSegmented label="Layout" value={widget.config.layout === "list" ? "list" : "tiles"} options={[{ value: "tiles", label: "Tiles" }, { value: "list", label: "List" }]} onChange={(layout) => set({ layout })} />
      {links.length > 0 && (
        <SettingRow label="Links">
          <div className="ws-list">
            {links.map((l, i) => (
              <div key={i} className="ws-list__item">
                <input className="ws-input" value={l.title} placeholder={safeUrl(l.url)?.hostname ?? l.url} aria-label="Link name" onChange={(e) => set({ links: links.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                <button type="button" className="ws-icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => set({ links: links.map((x, j) => (j === i - 1 ? l : j === i ? links[i - 1] : x)) })}>
                  <Icon name="arrow-up" size={14} />
                </button>
                <button type="button" className="ws-icon-btn" aria-label="Remove link" onClick={() => set({ links: links.filter((_, j) => j !== i) })}>
                  <Icon name="x" size={14} />
                </button>
              </div>
            ))}
          </div>
        </SettingRow>
      )}
      <SettingRow label="Add a link">
        <div className="ws-list">
          <input className="ws-input" value={url} placeholder="example.com" aria-label="Address" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <input className="ws-input" value={title} placeholder="Name (optional)" aria-label="Name" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <Button size="sm" variant="secondary" icon="plus" disabled={!ok} onClick={add}>
            Add link
          </Button>
        </div>
      </SettingRow>
    </>
  );
}

/* ================================================================ image */

/** A picture, cropped to fill or fitted whole, with an optional caption. */
export function ImageWidget({ widget, dash, editing }: WidgetProps) {
  const src = strConf(widget.config, "src") || null;
  const caption = strConf(widget.config, "caption").trim();
  if (!src)
    return (
      <WidgetEmpty
        icon="image"
        title="No picture"
        hint={editing ? "Choose one in the widget's settings." : undefined}
        action={
          !editing ? (
            <Button size="sm" variant="secondary" icon="image" onClick={async () => { const p = await pickImage(); if (p) dash.patchWidget(widget.id, { src: p }); }}>
              Choose picture
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <figure className={`hw-image hw-image--${widget.config.fit === "fit" ? "fit" : "fill"}`}>
      <StoredImg src={src} alt={caption} draggable={false} />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export function ImageConfig({ widget, dash }: WidgetProps) {
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  const has = !!strConf(widget.config, "src");
  return (
    <>
      <SettingRow label="Picture">
        <span style={{ display: "flex", gap: 8 }}>
          <Button size="sm" variant="secondary" icon="image" onClick={async () => { const p = await pickImage(); if (p) set({ src: p }); }}>
            {has ? "Replace" : "Choose picture"}
          </Button>
          {has && (
            <Button size="sm" variant="ghost" icon="x" onClick={() => set({ src: null })}>
              Remove
            </Button>
          )}
        </span>
      </SettingRow>
      <SettingSegmented label="Fit" value={widget.config.fit === "fit" ? "fit" : "fill"} options={[{ value: "fill", label: "Fill the box" }, { value: "fit", label: "Show it whole" }]} onChange={(fit) => set({ fit })} />
      <SettingText label="Caption" value={strConf(widget.config, "caption")} maxLength={120} onChange={(caption) => set({ caption })} />
    </>
  );
}

/* ================================================================ embed */

/** A YouTube or Vimeo address as an embeddable player (the only hosts the page allows in frames). */
export function embedOf(raw: string): { src: string; loopSrc: string; thumb: string | null; kind: string } | null {
  const u = safeUrl(raw);
  if (!u) return null;
  const host = u.hostname.replace(/^(www|m)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (host === "youtube.com" || host === "youtube-nocookie.com") id = u.searchParams.get("v") ?? /^\/(?:embed|shorts|live)\/([^/?#]+)/.exec(u.pathname)?.[1] ?? null;
  if (id && /^[\w-]{6,20}$/.test(id))
    return {
      src: `https://www.youtube-nocookie.com/embed/${id}?rel=0&autoplay=1`,
      // Looping one video needs it as its own playlist.
      loopSrc: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&rel=0&playsinline=1&disablekb=1&iv_load_policy=3&fs=0`,
      thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      kind: "YouTube",
    };
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const v = /(\d{5,12})/.exec(u.pathname)?.[1];
    if (v) return { src: `https://player.vimeo.com/video/${v}?dnt=1&autoplay=1`, loopSrc: `https://player.vimeo.com/video/${v}?dnt=1&background=1&autoplay=1&loop=1&muted=1&controls=0`, thumb: null, kind: "Vimeo" };
  }
  return null;
}

/** Picks a video file and uploads it; null when cancelled. Throws on a failed upload. */
function pickVideo(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "video/mp4,video/webm";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      uploadFile(file, file.name || "video").then(resolve, reject);
    };
    input.click();
  });
}

/**
 * A video: a YouTube or Vimeo link, or an uploaded MP4/WebM. Normally nothing
 * loads from a video site until you press play. "Loop" plays it muted, on
 * repeat, with no controls, like a moving picture.
 */
export function EmbedWidget({ widget }: WidgetProps) {
  const file = strConf(widget.config, "src");
  const e = file ? null : embedOf(strConf(widget.config, "url"));
  const loop = boolConf(widget.config, "loop", false);
  const fit = widget.config.fit === "fit" ? "fit" : "fill";
  const [on, setOn] = useState(false);
  const { preview } = useWidgetChrome();
  if (file) {
    const url = storedSrc(file);
    if (preview) return <div className="hw-embed__poster"><span className="hw-embed__play"><Icon name="play" size={20} /></span></div>;
    return loop ? (
      <video key={`${url}:loop`} className={`hw-video hw-video--${fit}`} src={url} autoPlay muted loop playsInline disablePictureInPicture disableRemotePlayback aria-hidden tabIndex={-1} />
    ) : (
      <video key={`${url}:controls`} className={`hw-video hw-video--${fit}`} src={url} controls playsInline preload="metadata" />
    );
  }
  if (!e) return <WidgetEmpty icon="video" title="No video" hint="Paste a YouTube or Vimeo link, or upload a video, in the widget's settings." />;
  if (loop && !preview)
    return (
      <div className={`hw-loop hw-loop--${fit}`} aria-hidden>
        <iframe key={e.loopSrc} src={e.loopSrc} title={`${e.kind} video`} tabIndex={-1} allow="autoplay; encrypted-media" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin" />
      </div>
    );
  if (!on || preview)
    return (
      <button type="button" className="hw-embed__poster" onClick={() => setOn(true)} aria-label={`Play the ${e.kind} video`}>
        {e.thumb && <img src={e.thumb} alt="" referrerPolicy="no-referrer" loading="lazy" />}
        <span className="hw-embed__play">
          <Icon name="play" size={20} />
        </span>
        <span className="hw-embed__kind">{e.kind}</span>
      </button>
    );
  return <iframe className="hw-embed" src={e.src} title={`${e.kind} video`} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />;
}

export function EmbedConfig({ widget, dash }: WidgetProps) {
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  const url = strConf(widget.config, "url");
  const file = strConf(widget.config, "src");
  const valid = !url || !!embedOf(url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async () => {
    setError(null);
    setBusy(true);
    try {
      const ref = await pickVideo();
      if (ref) set({ src: ref });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Couldn't upload that video.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {!file && <SettingText label="Video link" value={url} placeholder="https://www.youtube.com/watch?v=…" hint={valid ? "YouTube and Vimeo links work here." : "That isn't a YouTube or Vimeo link."} onChange={(v) => set({ url: v.trim() })} />}
      <SettingRow label={file ? "Video file" : "Or upload a video"} hint={error ?? "MP4 or WebM. Short clips loop best."}>
        <span style={{ display: "flex", gap: 8 }}>
          <Button size="sm" variant="secondary" icon="video" disabled={busy} onClick={() => void upload()}>
            {busy ? "Uploading…" : file ? "Replace" : "Upload video"}
          </Button>
          {file && (
            <Button size="sm" variant="ghost" icon="x" onClick={() => set({ src: null })}>
              Remove
            </Button>
          )}
        </span>
      </SettingRow>
      <SettingToggle label="Loop" hint={file ? "Plays straight away, muted and on repeat, with no controls." : "Plays straight away, muted and on repeat, with no controls. YouTube shows its title for the first few seconds; an uploaded video loops with nothing on top."} checked={boolConf(widget.config, "loop", false)} onChange={(loop) => set({ loop })} />
      <SettingSegmented label="Fit" value={widget.config.fit === "fit" ? "fit" : "fill"} options={[{ value: "fill", label: "Fill the box" }, { value: "fit", label: "Show it whole" }]} onChange={(fit) => set({ fit })} />
    </>
  );
}

