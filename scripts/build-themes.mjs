#!/usr/bin/env node
/*
 * Builds the built-in theme files (packages/ui/themes/*.json) from compact
 * palette specs, then checks every one against the design system's contrast
 * rules (text 4.5:1 on bg-000…bg-300; line-300 and accent 3:1 on
 * bg-100…bg-300). A colour that misses is nudged towards ink-100 until it
 * passes, and the nudge is reported. Run: node scripts/build-themes.mjs
 *
 * Third-party palettes keep their names and credit their projects (all MIT):
 * Catppuccin, Nord, Gruvbox, Solarized, Tokyo Night, One Dark/Light,
 * Dracula/Alucard, Rosé Pine. Everything else is original to Cortex.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../packages/ui/themes");

/* ------------------------------------------------------------ colour maths */
const hex = (c) => {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) throw new Error(`bad colour ${c}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
};
const toHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const lum = (c) => {
  const [r, g, b] = hex(c).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
const soft = (c, a) => `rgba(${hex(c).join(", ")}, ${a})`;
const onAccent = (c) => (ratio(c, "#ffffff") >= ratio(c, "#050506") ? "#ffffff" : "#050506");

/* ------------------------------------------------------------ specs */
/*
 * bg: [000 rail, 100 sidebar, 200 page, 300 panel, 400 hover]
 * line: [100 hairline, 200 control edge, 300 strong edge]
 * ink: [100 text, 200 secondary, 300 muted]
 * pos / neg / info / d3 / d4: status and chart colours. accents: suggested accent picks.
 */
const T = [];
const add = (id, s) => T.push({ id, ...s });

// ---- Catppuccin (catppuccin.com, MIT)
const cat = (variant, mode, p, extra = {}) =>
  add(`catppuccin-${variant.toLowerCase().replace("é", "e")}`, {
    family: "Catppuccin", variant, mode, credit: "Catppuccin (MIT)",
    bg: mode === "dark" ? [p.crust, p.mantle, p.base, mix(p.base, p.surface0, 0.35), p.surface0] : [p.crust, p.mantle, p.base, "#ffffff", p.surface0],
    line: mode === "dark" ? [mix(p.base, p.surface0, 0.6), p.surface1, p.overlay1] : [p.surface0, p.surface1, p.overlay1],
    ink: [p.text, p.subtext0, p.overlay2],
    accent: p.mauve, pos: p.green, neg: p.red, info: p.blue, d3: p.teal, d4: p.peach,
    accents: [p.mauve, p.pink, p.blue, p.teal, p.green, p.peach],
    shape: "soft", icons: "rounded", ...extra,
  });
cat("Latte", "light", { crust: "#dce0e8", mantle: "#e6e9ef", base: "#eff1f5", surface0: "#ccd0da", surface1: "#bcc0cc", overlay1: "#8c8fa1", overlay2: "#7c7f93", subtext0: "#6c6f85", text: "#4c4f69", mauve: "#8839ef", pink: "#ea76cb", red: "#d20f39", green: "#40a02b", blue: "#1e66f5", teal: "#179299", peach: "#fe640b" });
cat("Frappé", "dark", { crust: "#232634", mantle: "#292c3c", base: "#303446", surface0: "#414559", surface1: "#51576d", overlay1: "#838ba7", overlay2: "#949cbb", subtext0: "#a5adce", text: "#c6d0f5", mauve: "#ca9ee6", pink: "#f4b8e4", red: "#e78284", green: "#a6d189", blue: "#8caaee", teal: "#81c8be", peach: "#ef9f76" });
cat("Macchiato", "dark", { crust: "#181926", mantle: "#1e2030", base: "#24273a", surface0: "#363a4f", surface1: "#494d64", overlay1: "#8087a2", overlay2: "#939ab7", subtext0: "#a5adcb", text: "#cad3f5", mauve: "#c6a0f6", pink: "#f5bde6", red: "#ed8796", green: "#a6da95", blue: "#8aadf4", teal: "#8bd5ca", peach: "#f5a97f" });
cat("Mocha", "dark", { crust: "#11111b", mantle: "#181825", base: "#1e1e2e", surface0: "#313244", surface1: "#45475a", overlay1: "#7f849c", overlay2: "#9399b2", subtext0: "#a6adc8", text: "#cdd6f4", mauve: "#cba6f7", pink: "#f5c2e7", red: "#f38ba8", green: "#a6e3a1", blue: "#89b4fa", teal: "#94e2d5", peach: "#fab387" });

// ---- Nord (nordtheme.com, MIT)
add("nord-polar", {
  family: "Nord", variant: "Polar night", mode: "dark", credit: "Nord (MIT)",
  bg: ["#242933", "#2a303b", "#2e3440", "#343a47", "#3b4252"], line: ["#3b4252", "#434c5e", "#7b88a1"],
  ink: ["#eceff4", "#d8dee9", "#a7b1c2"], accent: "#88c0d0", pos: "#a3be8c", neg: "#bf616a", info: "#81a1c1", d3: "#b48ead", d4: "#ebcb8b",
  accents: ["#88c0d0", "#8fbcbb", "#81a1c1", "#5e81ac", "#b48ead", "#ebcb8b"], shape: "machined",
});
add("nord-snow", {
  family: "Nord", variant: "Snow storm", mode: "light", credit: "Nord (MIT)",
  bg: ["#d8dee9", "#e5e9f0", "#eceff4", "#f8f9fb", "#e5e9f0"], line: ["#dde2ea", "#c8d0dc", "#7b88a1"],
  ink: ["#2e3440", "#3b4252", "#4c566a"], accent: "#5e81ac", pos: "#4f6f3a", neg: "#a3434d", info: "#4c6d94", d3: "#8a5f87", d4: "#9a7a2c",
  accents: ["#5e81ac", "#81a1c1", "#8fbcbb", "#b48ead", "#d08770"], shape: "machined",
});

// ---- Gruvbox (morhetz/gruvbox, MIT)
add("gruvbox-dark", {
  family: "Gruvbox", variant: "Dark", mode: "dark", credit: "Gruvbox (MIT)",
  bg: ["#1d2021", "#232323", "#282828", "#32302f", "#3c3836"], line: ["#3c3836", "#504945", "#928374"],
  ink: ["#ebdbb2", "#d5c4a1", "#a89984"], accent: "#fe8019", pos: "#b8bb26", neg: "#fb4934", info: "#83a598", d3: "#8ec07c", d4: "#d3869b",
  accents: ["#fe8019", "#fabd2f", "#8ec07c", "#83a598", "#d3869b"], shape: "square", fonts: "plex",
});
add("gruvbox-light", {
  family: "Gruvbox", variant: "Light", mode: "light", credit: "Gruvbox (MIT)",
  bg: ["#ebdbb2", "#f2e5bc", "#fbf1c7", "#f9f5d7", "#ebdbb2"], line: ["#e5d5ab", "#d5c4a1", "#7c6f64"],
  ink: ["#3c3836", "#504945", "#665c54"], accent: "#af3a03", pos: "#79740e", neg: "#9d0006", info: "#076678", d3: "#427b58", d4: "#8f3f71",
  accents: ["#af3a03", "#b57614", "#427b58", "#076678", "#8f3f71"], shape: "square", fonts: "plex",
});

// ---- Solarized (Ethan Schoonover, MIT)
add("solarized-dark", {
  family: "Solarized", variant: "Dark", mode: "dark", credit: "Solarized (MIT)",
  bg: ["#00212b", "#002631", "#002b36", "#04313d", "#073642"], line: ["#073642", "#0e4553", "#6c8288"],
  ink: ["#eee8d5", "#93a1a1", "#839496"], accent: "#b58900", pos: "#859900", neg: "#dc322f", info: "#268bd2", d3: "#2aa198", d4: "#6c71c4",
  accents: ["#b58900", "#cb4b16", "#d33682", "#6c71c4", "#268bd2", "#2aa198"], shape: "machined", fonts: "plex",
});
add("solarized-light", {
  family: "Solarized", variant: "Light", mode: "light", credit: "Solarized (MIT)",
  bg: ["#e4ddc8", "#eee8d5", "#fdf6e3", "#fffbef", "#eee8d5"], line: ["#e6dfc9", "#d6cfb8", "#839496"],
  ink: ["#073642", "#586e75", "#657b83"], accent: "#b58900", pos: "#859900", neg: "#dc322f", info: "#268bd2", d3: "#2aa198", d4: "#6c71c4",
  accents: ["#b58900", "#cb4b16", "#d33682", "#6c71c4", "#268bd2", "#2aa198"], shape: "machined", fonts: "plex",
});

// ---- Tokyo Night (folke/tokyonight.nvim, enkia/tokyo-night-vscode-theme, MIT)
add("tokyo-night", {
  family: "Tokyo Night", variant: "Night", mode: "dark", credit: "Tokyo Night (MIT)",
  bg: ["#111118", "#16161e", "#1a1b26", "#1f2030", "#292e42"], line: ["#232433", "#2f3449", "#565f89"],
  ink: ["#c0caf5", "#a9b1d6", "#8089b3"], accent: "#7aa2f7", pos: "#9ece6a", neg: "#f7768e", info: "#7dcfff", d3: "#bb9af7", d4: "#e0af68",
  accents: ["#7aa2f7", "#7dcfff", "#bb9af7", "#9ece6a", "#ff9e64", "#e0af68"],
});
add("tokyo-storm", {
  family: "Tokyo Night", variant: "Storm", mode: "dark", credit: "Tokyo Night (MIT)",
  bg: ["#1b1e2d", "#1f2335", "#24283b", "#292e42", "#2f344d"], line: ["#2c3049", "#3b4261", "#565f89"],
  ink: ["#c0caf5", "#a9b1d6", "#8a93bf"], accent: "#7aa2f7", pos: "#9ece6a", neg: "#f7768e", info: "#7dcfff", d3: "#bb9af7", d4: "#e0af68",
  accents: ["#7aa2f7", "#7dcfff", "#bb9af7", "#9ece6a", "#ff9e64", "#e0af68"],
});
add("tokyo-day", {
  family: "Tokyo Night", variant: "Day", mode: "light", credit: "Tokyo Night (MIT)",
  bg: ["#c8ccd8", "#d0d5e3", "#e1e2e7", "#eceef3", "#d6d9e3"], line: ["#d3d6df", "#c1c5d1", "#6c74a0"],
  ink: ["#3760bf", "#4a5a8f", "#5a6aa8"], accent: "#2e7de9", pos: "#587539", neg: "#c82354", info: "#007197", d3: "#9854f1", d4: "#b15c00",
  accents: ["#2e7de9", "#007197", "#9854f1", "#587539", "#b15c00"],
});

// ---- One Dark / One Light (Atom, MIT)
add("one-dark", {
  family: "One", variant: "Dark", mode: "dark", credit: "Atom One (MIT)",
  bg: ["#1b1f24", "#21252b", "#282c34", "#2c313a", "#333842"], line: ["#2f343d", "#3e4451", "#6b7280"],
  ink: ["#d7dae0", "#abb2bf", "#8b929e"], accent: "#61afef", pos: "#98c379", neg: "#e06c75", info: "#56b6c2", d3: "#c678dd", d4: "#e5c07b",
  accents: ["#61afef", "#56b6c2", "#c678dd", "#98c379", "#d19a66", "#e06c75"],
});
add("one-light", {
  family: "One", variant: "Light", mode: "light", credit: "Atom One (MIT)",
  bg: ["#e5e5e6", "#f0f0f1", "#fafafa", "#ffffff", "#eaeaeb"], line: ["#e5e5e6", "#d4d4d6", "#8e9099"],
  ink: ["#383a42", "#50525a", "#696c77"], accent: "#4078f2", pos: "#50a14f", neg: "#e45649", info: "#0184bc", d3: "#a626a4", d4: "#c18401",
  accents: ["#4078f2", "#0184bc", "#a626a4", "#50a14f", "#c18401", "#e45649"],
});

// ---- Dracula / Alucard (draculatheme.com, MIT)
add("dracula", {
  family: "Dracula", variant: "Dracula", mode: "dark", credit: "Dracula (MIT)",
  bg: ["#191a21", "#21222c", "#282a36", "#2d2f3d", "#343746"], line: ["#343746", "#44475a", "#6272a4"],
  ink: ["#f8f8f2", "#d0d0d8", "#a4a8c8"], accent: "#bd93f9", pos: "#50fa7b", neg: "#ff5555", info: "#8be9fd", d3: "#ff79c6", d4: "#f1fa8c",
  accents: ["#bd93f9", "#ff79c6", "#8be9fd", "#50fa7b", "#ffb86c", "#f1fa8c"], shape: "soft",
});
add("alucard", {
  family: "Dracula", variant: "Alucard", mode: "light", credit: "Dracula (MIT)",
  bg: ["#ece8d6", "#f5f1df", "#fffbeb", "#fffdf5", "#efebd9"], line: ["#e9e4cf", "#d8d2bb", "#8c8670"],
  ink: ["#1f1f1f", "#45423a", "#6c664b"], accent: "#644ac9", pos: "#14710a", neg: "#cb3a2a", info: "#036a96", d3: "#a3144d", d4: "#846e15",
  accents: ["#644ac9", "#a3144d", "#036a96", "#14710a", "#a34d14"], shape: "soft",
});

// ---- Rosé Pine (rosepinetheme.com, MIT)
const rp = (variant, mode, p) =>
  add(`rose-pine-${variant.toLowerCase()}`, {
    family: "Rosé Pine", variant, mode, credit: "Rosé Pine (MIT)",
    bg: mode === "dark" ? [mix(p.base, "#000000", 0.25), mix(p.base, "#000000", 0.12), p.base, p.surface, p.overlay] : [p.overlay, p.low, p.base, p.surface, p.overlay],
    line: [mode === "dark" ? p.overlay : p.low, p.med, p.muted],
    ink: [p.text, p.subtle, p.muted],
    accent: p.rose, pos: p.foam, neg: p.love, info: p.iris, d3: p.gold, d4: p.pine,
    accents: [p.rose, p.iris, p.foam, p.gold, p.love, p.pine], shape: "soft", icons: "rounded",
  });
rp("Main", "dark", { base: "#191724", surface: "#1f1d2e", overlay: "#26233a", low: "#21202e", med: "#403d52", muted: "#6e6a86", subtle: "#908caa", text: "#e0def4", love: "#eb6f92", gold: "#f6c177", rose: "#ebbcba", pine: "#31748f", foam: "#9ccfd8", iris: "#c4a7e7" });
rp("Moon", "dark", { base: "#232136", surface: "#2a273f", overlay: "#393552", low: "#2a283e", med: "#44415a", muted: "#6e6a86", subtle: "#908caa", text: "#e0def4", love: "#eb6f92", gold: "#f6c177", rose: "#ea9a97", pine: "#3e8fb0", foam: "#9ccfd8", iris: "#c4a7e7" });
rp("Dawn", "light", { base: "#faf4ed", surface: "#fffaf3", overlay: "#f2e9e1", low: "#f4ede8", med: "#dfdad9", muted: "#9893a5", subtle: "#797593", text: "#575279", love: "#b4637a", gold: "#ea9d34", rose: "#d7827e", pine: "#286983", foam: "#56949f", iris: "#907aa9" });

// ---- Originals: retro looks
const phosphor = (variant, glowInk, dimInk, accent, neg, base) =>
  add(`phosphor-${variant.toLowerCase()}`, {
    family: "Phosphor", variant, mode: "dark",
    bg: [mix(base, "#000000", 0.4), mix(base, "#000000", 0.25), base, mix(base, glowInk, 0.04), mix(base, glowInk, 0.09)],
    line: [mix(base, glowInk, 0.12), mix(base, glowInk, 0.22), mix(base, glowInk, 0.55)],
    ink: [glowInk, mix(glowInk, dimInk, 0.5), dimInk], accent, pos: glowInk, neg, info: mix(glowInk, "#ffffff", 0.35), d3: mix(glowInk, base, 0.35), d4: mix(glowInk, base, 0.55),
    shape: "square", fonts: "terminal", icons: "square", look: { glow: true, scanlines: true, caps: true },
  });
phosphor("Amber", "#ffb547", "#b8802e", "#ffd27a", "#ff7043", "#120b02");
phosphor("Green", "#4dff88", "#2e9c56", "#b0ffc8", "#ffd84d", "#03110a");
phosphor("White", "#e8eef2", "#97a3ab", "#ffffff", "#ff8a7a", "#0a0c0e");

add("blueprint", {
  family: "Blueprint", variant: "Blueprint", mode: "dark",
  bg: ["#08213b", "#0a2643", "#0c2b4b", "#0f3256", "#133a62"], line: ["#1d4a78", "#2c5d91", "#8fb3d9"],
  ink: ["#eaf3ff", "#bcd3ec", "#9ab9da"], accent: "#ffd166", pos: "#7ee0a6", neg: "#ff9a8a", info: "#9cc9ff", d3: "#7fb2e5", d4: "#c9d8e8",
  accents: ["#ffd166", "#ffffff", "#7ee0a6", "#ff9a8a"], shape: "square", fonts: "plex", icons: "square", look: { texture: "grid", caps: true },
});
add("drafting", {
  family: "Blueprint", variant: "Drafting", mode: "light",
  bg: ["#dfe8f3", "#e9f0f8", "#f4f8fc", "#ffffff", "#e6edf6"], line: ["#d6e2f0", "#b9cde4", "#5f7fa8"],
  ink: ["#12325c", "#2b4c78", "#3f5f8a"], accent: "#c2410c", pos: "#1d6b3a", neg: "#b42318", info: "#1f5fa8", d3: "#3d6fb0", d4: "#7b8aa0",
  accents: ["#c2410c", "#1f5fa8", "#1d6b3a"], shape: "square", fonts: "plex", icons: "square", look: { texture: "grid", caps: true },
});

add("bevel-light", {
  family: "Bevel", variant: "Light", mode: "light",
  bg: ["#bcbab2", "#cfcdc6", "#c6c4bd", "#dddbd4", "#e8e6e0"], line: ["#b3b1a9", "#8e8c84", "#5d5b55"],
  ink: ["#111111", "#2a2926", "#3b3a36"], accent: "#1f3f99", pos: "#1d6b2f", neg: "#a1261b", info: "#1f5f8c", d3: "#3a63b8", d4: "#8a6d2f",
  bevelHi: "#f6f5f1", bevelLo: "#6f6d66", accents: ["#1f3f99", "#0f6b6b", "#7a1f6b", "#1d6b2f"],
  shape: "square", fonts: "system", icons: "square", look: { borders: "bevel" },
});
add("bevel-dark", {
  family: "Bevel", variant: "Dark", mode: "dark",
  bg: ["#1b1c1f", "#25272b", "#202225", "#2d2f34", "#373a40"], line: ["#33363b", "#45484f", "#7d818a"],
  ink: ["#ecedef", "#c3c6cc", "#a3a7af"], accent: "#8fb0ff", pos: "#7fd18b", neg: "#ff8a7a", info: "#7fb8e6", d3: "#b9a2ff", d4: "#d8c48a",
  bevelHi: "#5a5e66", bevelLo: "#0e0f11", accents: ["#8fb0ff", "#5fd4c4", "#e58fd0", "#7fd18b"],
  shape: "square", fonts: "system", icons: "square", look: { borders: "bevel" },
});

add("mono-paper", {
  family: "One bit", variant: "Paper", mode: "light",
  bg: ["#ffffff", "#ffffff", "#ffffff", "#ffffff", "#e8e8e8"], line: ["#000000", "#000000", "#000000"],
  ink: ["#000000", "#000000", "#000000"], accent: "#000000", pos: "#000000", neg: "#000000", info: "#000000", d3: "#555555", d4: "#8a8a8a",
  softA: 0.08, shape: "square", fonts: "pixel", icons: "bold", look: { borders: "thick", texture: "dither", caps: true },
});
add("mono-night", {
  family: "One bit", variant: "Night", mode: "dark",
  bg: ["#000000", "#000000", "#000000", "#000000", "#1c1c1c"], line: ["#ffffff", "#ffffff", "#ffffff"],
  ink: ["#ffffff", "#ffffff", "#ffffff"], accent: "#ffffff", pos: "#ffffff", neg: "#ffffff", info: "#ffffff", d3: "#aaaaaa", d4: "#777777",
  softA: 0.12, shape: "square", fonts: "pixel", icons: "bold", look: { borders: "thick", texture: "dither", caps: true },
});

const SERIF = { display: '"Iowan Old Style", "Palatino Linotype", Charter, Georgia, serif' };
add("clay-light", {
  family: "Clay", variant: "Light", mode: "light",
  bg: ["#e6d9cc", "#efe4d8", "#f6eee5", "#fdf8f2", "#eadfd2"], line: ["#e2d4c5", "#cfbeab", "#8a7462"],
  ink: ["#2d211b", "#5a4639", "#6f5a4b"], accent: "#b4532a", pos: "#4f7a3a", neg: "#a8322a", info: "#3d6a8a", d3: "#7a8f5c", d4: "#c08a4a",
  accents: ["#b4532a", "#8a5a2b", "#5f7a3a", "#3d6a8a", "#9a4a6a"], shape: "soft", fonts: SERIF, icons: "rounded", density: "comfy",
});
add("clay-dark", {
  family: "Clay", variant: "Dark", mode: "dark",
  bg: ["#140f0c", "#1a1410", "#1f1813", "#271f19", "#302620"], line: ["#2e251e", "#40342b", "#8f7a69"],
  ink: ["#f3e8dc", "#cdbba9", "#ad9a88"], accent: "#e07a4f", pos: "#9bc47f", neg: "#ff8a74", info: "#8fb5d1", d3: "#b7c98f", d4: "#e2b27a",
  accents: ["#e07a4f", "#d9a45c", "#9bc47f", "#8fb5d1", "#d68fb0"], shape: "soft", fonts: SERIF, icons: "rounded", density: "comfy",
});

add("contrast-dark", {
  family: "High contrast", variant: "Dark", mode: "dark",
  bg: ["#000000", "#000000", "#000000", "#0c0c0c", "#1f1f1f"], line: ["#4a4a4a", "#9a9a9a", "#ffffff"],
  ink: ["#ffffff", "#f0f0f0", "#d8d8d8"], accent: "#ffd400", pos: "#5cff8a", neg: "#ff6b6b", info: "#6bd4ff", d3: "#6bd4ff", d4: "#ff9ef5",
  accents: ["#ffd400", "#6bd4ff", "#5cff8a", "#ff9ef5"], shape: "machined", icons: "bold", look: { borders: "thick" },
});
add("contrast-light", {
  family: "High contrast", variant: "Light", mode: "light",
  bg: ["#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ececec"], line: ["#8a8a8a", "#3a3a3a", "#000000"],
  ink: ["#000000", "#111111", "#2a2a2a"], accent: "#0033cc", pos: "#00661f", neg: "#b30000", info: "#004c99", d3: "#7a00b3", d4: "#8a5200",
  accents: ["#0033cc", "#b30000", "#00661f", "#7a00b3"], shape: "machined", icons: "bold", look: { borders: "thick" },
});

/* ------------------------------------------------------------ build + check */
const report = [];
for (const s of T) {
  const [b0, b1, b2, b3, b4] = s.bg;
  const fix = (name, c, bgs, min) => {
    let out = c;
    for (let i = 0; i < 40 && bgs.some((b) => ratio(out, b) < min); i++) out = mix(out, s.mode === "dark" ? "#ffffff" : "#000000", 0.06);
    if (out !== c) report.push(`${s.id}: ${name} ${c} → ${out}`);
    return out;
  };
  const text = [b0, b1, b2, b3];
  const edgeBg = [b1, b2, b3];
  const ink = s.ink.map((c, i) => fix(`ink-${i + 1}00`, c, text, 4.5));
  const pos = fix("positive", s.pos, text, 4.5);
  const neg = fix("negative", s.neg, text, 4.5);
  const info = fix("info", s.info, text, 4.5);
  const line3 = fix("line-300", s.line[2], edgeBg, 3);
  const accent = fix("accent", s.accent, edgeBg, 3);
  const a = s.softA ?? (s.mode === "dark" ? 0.14 : 0.1);
  const colors = {
    "bg-000": b0, "bg-100": b1, "bg-200": b2, "bg-300": b3, "bg-400": b4,
    "line-100": s.line[0], "line-200": s.line[1], "line-300": line3,
    "ink-100": ink[0], "ink-200": ink[1], "ink-300": ink[2],
    accent, "accent-soft": soft(accent, a), "on-accent": onAccent(accent),
    positive: pos, "positive-soft": soft(pos, a), negative: neg, "negative-soft": soft(neg, a), info, "info-soft": soft(info, a),
    "data-1": ink[0], "data-3": s.d3, "data-4": s.d4,
  };
  if (s.bevelHi) Object.assign(colors, { "bevel-hi": s.bevelHi, "bevel-lo": s.bevelLo });
  const theme = {
    format: 1, name: `${s.family} ${s.variant}`.replace(/^(\S+) \1$/, "$1"), family: s.family, variant: s.variant, mode: s.mode,
    ...(s.credit ? { credit: s.credit } : {}),
    colors,
    ...(s.accents ? { accents: s.accents.map((c) => fix("suggested accent", c, edgeBg, 3)) } : {}),
    ...(s.shape ? { shape: s.shape } : {}),
    ...(s.fonts ? { fonts: s.fonts } : {}),
    ...(s.icons ? { icons: s.icons } : {}),
    ...(s.density ? { density: s.density } : {}),
    ...(s.look ? { look: s.look } : {}),
  };
  writeFileSync(join(OUT, `${s.id}.json`), JSON.stringify(theme, null, 2) + "\n");
}
console.log(`${T.length} themes written to ${OUT}`);
console.log(report.length ? `Adjusted for contrast:\n  ${report.join("\n  ")}` : "No contrast adjustments.");
console.log(`ids: ${T.map((t) => t.id).join(", ")}`);
