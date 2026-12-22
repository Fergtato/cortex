import { useEffect, useState } from "react";
import { useModulePrefs } from "@cortex/core";

/*
 * Spine colours for My library. A book's colour comes from a hash of its key
 * and title, so it stands in the same colour on every visit; the palette
 * (Settings → Books) only decides which colours the hash picks from.
 *
 * Theme-following palettes are CSS colour-mixes of theme tokens, so they
 * change with the theme; their text colour is worked out in CSS
 * (`oklch(from …)` in books.css). Fixed palettes are hex, the same in every
 * theme, and carry their text colour, chosen here by contrast.
 */

export type SpinePalette = "classic" | "theme" | "vibrant" | "muted" | "pastel" | "earthy" | "mono" | "cover";

export const PALETTES: { id: SpinePalette; label: string; hint: string }[] = [
  { id: "classic", label: "Classic", hint: "The tag colours, softened toward the page" },
  { id: "theme", label: "Theme accent", hint: "Shades of your theme's accent colour" },
  { id: "vibrant", label: "Vibrant", hint: "Bright, saturated bindings" },
  { id: "muted", label: "Muted", hint: "Dusty, low-key cloth colours" },
  { id: "pastel", label: "Pastel", hint: "Soft and light" },
  { id: "earthy", label: "Earthy", hint: "Leather, clay, moss and ochre" },
  { id: "mono", label: "Monochrome", hint: "Greys from your theme" },
  { id: "cover", label: "From cover", hint: "Each book takes the main colour of its cover" },
];

const IDS = new Set(PALETTES.map((p) => p.id));

/** Saved prefs are checked: an unknown value (an older or hand-edited setting) falls back to Classic. */
export function usePalette() {
  const { prefs, setPrefs, loaded } = useModulePrefs<{ spinePalette: string }>("books", { spinePalette: "classic" });
  const palette: SpinePalette = IDS.has(prefs.spinePalette as SpinePalette) ? (prefs.spinePalette as SpinePalette) : "classic";
  return { palette, loaded, setPalette: (p: SpinePalette) => setPrefs({ spinePalette: p }) };
}

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const TONES = ["--sel-red", "--sel-orange", "--sel-yellow", "--sel-green", "--sel-cyan", "--sel-blue", "--sel-purple", "--sel-pink", "--sel-gray"];

const FIXED: Record<"vibrant" | "muted" | "pastel" | "earthy", string[]> = {
  vibrant: ["#e63946", "#f3722c", "#f9c74f", "#43aa8b", "#2a9d8f", "#277da1", "#4361ee", "#7b2cbf", "#d63384", "#90be6d"],
  muted: ["#8d7b68", "#7d8b7a", "#6f7d8c", "#9a8c98", "#a5978b", "#6b705c", "#8a9a9a", "#a68a7b", "#5f6f65", "#7c6f86"],
  pastel: ["#f7c5c5", "#fbd5b0", "#f8e9a1", "#cde9c1", "#bfe3e3", "#c5d6f5", "#d8c8f0", "#f1c6de", "#e6dccd", "#d5e6f0"],
  earthy: ["#8c5a3c", "#a0522d", "#b5835a", "#c2a878", "#6b7a45", "#4f6d5a", "#7b3f2e", "#5c4a3d", "#9c6644", "#d4a373"],
};

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** Near-black or white text, whichever contrasts more with the colour. */
export function inkFor(hex: string): string {
  const l = luminance(hex);
  return (1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? "#ffffff" : "#16130f");
}

export interface SpineColour {
  bg: string;
  /** Text colour; omitted when CSS works it out (theme-following colours). */
  ink?: string;
}

/** The spine colour for a hash in a palette. `cover` is the cover's colour when known. */
export function spineColour(palette: SpinePalette, h: number, cover?: string | null): SpineColour {
  switch (palette) {
    case "theme": {
      // Accent toward black, toward the page, and toward white: a family of one hue.
      const steps = [
        "var(--accent)",
        "color-mix(in oklab, var(--accent) 78%, #000)",
        "color-mix(in oklab, var(--accent) 58%, #000)",
        "color-mix(in oklab, var(--accent) 40%, #000)",
        "color-mix(in oklab, var(--accent) 62%, var(--bg-200))",
        "color-mix(in oklab, var(--accent) 42%, var(--bg-200))",
        "color-mix(in oklab, var(--accent) 70%, #fff)",
        "color-mix(in oklab, var(--accent) 50%, #fff)",
      ];
      return { bg: steps[h % steps.length] };
    }
    case "mono": {
      const steps = [10, 18, 28, 40, 54, 68, 82, 92];
      return { bg: `color-mix(in oklab, var(--ink-100) ${steps[h % steps.length]}%, var(--bg-200))` };
    }
    case "vibrant":
    case "muted":
    case "pastel":
    case "earthy": {
      const list = FIXED[palette];
      const bg = list[h % list.length];
      return { bg, ink: inkFor(bg) };
    }
    case "cover":
      if (cover) return { bg: cover, ink: inkFor(cover) };
      return spineColour("muted", h);
    case "classic":
    default: {
      // Mix toward the page background by a stable amount so neighbours differ.
      const mix = 45 + ((h >> 8) % 4) * 12;
      return { bg: `color-mix(in oklab, var(${TONES[h % TONES.length]}) ${mix}%, var(--bg-200))` };
    }
  }
}

/* ---------- From cover: the main colour of each cover, worked out once per browser ---------- */

const CACHE_KEY = "cortex.books.coverColours";
const MAX_CACHED = 600;
let cache: Record<string, string> | null = null;
const pending = new Map<number, Promise<string | null>>();

function readCache(): Record<string, string> {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, string>;
  } catch {
    cache = {};
  }
  return cache;
}

function remember(id: number, hex: string) {
  const c = readCache();
  c[id] = hex;
  const keys = Object.keys(c);
  if (keys.length > MAX_CACHED) for (const k of keys.slice(0, keys.length - MAX_CACHED)) delete c[k];
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    /* storage full or blocked: keep it for this visit */
  }
}

const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");

/**
 * The cover's most characteristic colour: pixels weighted by saturation, so a
 * red title on a white cover reads as red, then kept away from pure white or
 * black so the spine still looks like a binding.
 */
function dominant(data: Uint8ClampedArray): string | null {
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const R = data[i], G = data[i + 1], B = data[i + 2];
    const max = Math.max(R, G, B), min = Math.min(R, G, B);
    const sat = max === 0 ? 0 : (max - min) / max;
    const weight = 0.08 + sat * sat * (max / 255);
    r += R * weight;
    g += G * weight;
    b += B * weight;
    w += weight;
  }
  if (!w) return null;
  r /= w;
  g /= w;
  b /= w;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum > 0.82) {
    const k = 0.82 / lum;
    r *= k;
    g *= k;
    b *= k;
  } else if (lum < 0.08) {
    // Near-black covers: lift toward a charcoal so the spine reads as a book, not a hole.
    const t = (0.08 - lum) / 0.08;
    r += (38 - r) * t;
    g += (38 - g) * t;
    b += (38 - b) * t;
  }
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

function sample(coverId: number): Promise<string | null> {
  const hit = readCache()[coverId];
  if (hit) return Promise.resolve(hit);
  const inflight = pending.get(coverId);
  if (inflight) return inflight;
  const p = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 12;
        c.height = 18;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const hex = dominant(ctx.getImageData(0, 0, c.width, c.height).data);
        if (hex) remember(coverId, hex);
        resolve(hex);
      } catch {
        resolve(null); // a cover served without CORS taints the canvas
      }
    };
    img.onerror = () => resolve(null);
    img.src = `https://covers.openlibrary.org/b/id/${coverId}-S.jpg`;
  }).finally(() => pending.delete(coverId));
  pending.set(coverId, p);
  return p;
}

/** Cover colours by cover id, filled in as covers are sampled (only when the palette is "cover"). */
export function useCoverColours(coverIds: (number | null)[], enabled: boolean): Record<number, string> {
  const [colours, setColours] = useState<Record<number, string>>(() => (enabled ? { ...readCache() } : {}));
  const key = enabled ? coverIds.filter(Boolean).join(",") : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    const ids = key.split(",").map(Number);
    const known = readCache();
    setColours({ ...known });
    for (const id of ids) {
      if (known[id]) continue;
      void sample(id).then((hex) => {
        if (live && hex) setColours((cur) => ({ ...cur, [id]: hex }));
      });
    }
    return () => {
      live = false;
    };
  }, [key]);
  return colours;
}
