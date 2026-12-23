/*
 * Editor glyphs: same grid and stroke as the design-system icons (24px,
 * square caps), one path string each, so the plain-DOM menus on <body> and
 * the React chrome draw identical icons.
 */

const P = {
  text: "M5 7V5h14v2 M12 5v14 M9 19h6",
  h1: "M4 6v12 M12 6v12 M4 12h8 M17 10l2.5-2v10",
  h2: "M4 6v12 M11 6v12 M4 12h7 M15 9.5a2.5 2.5 0 0 1 5 0c0 2-5 4.5-5 8.5h5",
  h3: "M4 6v12 M11 6v12 M4 12h7 M15 7.5h5l-3 4a3 3 0 1 1-2 5",
  bullets: "M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01",
  numbers: "M10 6h10 M10 12h10 M10 18h10 M4 5l1.5-1v5 M3.5 14.5a1.5 1.5 0 0 1 3 0c0 1.2-3 2.5-3 4.5h3",
  todo: "M4 5h6v6H4z M5.5 16.5 7 18l3-3.5 M14 8h6 M14 16h6",
  quote: "M5 6v12 M9 8h10 M9 12h10 M9 16h6",
  code: "M9 7l-5 5 5 5 M15 7l5 5-5 5",
  divider: "M3 12h18 M7 7h10 M7 17h10",
  table: "M4 5h16v14H4z M4 10h16 M4 15h16 M10 5v14",
  toggle: "M6 8l4 4-4 4 M13 9h7 M13 15h5",
  columns: "M4 5h7v14H4z M13 5h7v14h-7z",
  tabs: "M3 9h18v10H3z M3 9V5h7v4 M10 5h6v4",
  callout: "M4 5h16v11H9l-5 4z M12 8v3 M12 13.5h.01",
  image: "M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01",
  video: "M3 6h13v12H3z M16 10l5-3v10l-5-3",
  file: "M6 3h9l4 4v14H6z M15 3v4h4",
  paperclip: "M20 11.5 12.5 19a5 5 0 0 1-7-7L13 4.5a3.5 3.5 0 0 1 5 5L10.5 17a2 2 0 0 1-3-3L14 7.5",
  math: "M5 5h12 M5 5l6 7-6 7h12 M19 15v4",
  toc: "M4 6h16 M8 12h12 M8 18h12 M4 12h.01 M4 18h.01",
  page: "M6 3h9l4 4v14H6z M15 3v4h4 M9 12h7 M9 16h5",
  "page-plus": "M6 3h9l4 4v6 M15 3v4h4 M6 3v18h7 M17 16v6 M14 19h6",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1 M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  unlink: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1 M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1 M4 4l16 16",
  external: "M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6",
  list: "M4 5h16v14H4z M4 9.5h16 M9 9.5V19",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7z M7 12h7a3.5 3.5 0 0 1 0 7H7z",
  italic: "M10 5h8 M6 19h8 M14 5l-4 14",
  underline: "M7 4v7a5 5 0 0 0 10 0V4 M5 20h14",
  strike: "M4 12h16 M16 7.5C15.5 5.5 13.8 5 12 5c-2.5 0-4 1.3-4 3 0 1.5 1 2.4 3 3 M8 16c.5 2 2.2 3 4 3 2.5 0 4-1.3 4-3",
  "code-inline": "M8 8l-4 4 4 4 M16 8l4 4-4 4 M13.5 6l-3 12",
  highlight: "M9 18l-5 2 1-4 9.5-9.5 3 3z M13 8l3 3 M14 20h6",
  color: "M6 20l6-16 6 16 M8.5 14h7",
  undo: "M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z M16 16l4 4",
  replace: "M4 7h12l-3-3 M20 17H8l3 3 M4 7v3 M20 17v-3",
  plus: "M12 5v14 M5 12h14",
  minus: "M5 12h14",
  grip: "M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5",
  copy: "M8 8h12v12H8z M16 8V4H4v12h4",
  duplicate: "M8 8h12v12H8z M16 8V4H4v12h4 M14 11v6 M11 14h6",
  "arrow-up": "M12 19V5 M6 11l6-6 6 6",
  "arrow-down": "M12 5v14 M6 13l6 6 6-6",
  "arrow-left": "M19 12H5 M11 6l-6 6 6 6",
  "arrow-right": "M5 12h14 M13 6l6 6-6 6",
  "chevron-down": "M6 9l6 6 6-6",
  "chevron-right": "M9 6l6 6-6 6",
  "chevron-up": "M6 15l6-6 6 6",
  check: "M5 12.5 10 17l9-10",
  x: "M6 6l12 12 M18 6 6 18",
  turn: "M4 7h11a4 4 0 0 1 0 8H8 M11 11l-4 4 4 4",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  info: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 11v6 M12 7.5h.01",
  bulb: "M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z",
  warning: "M12 4 2.5 20h19z M12 10v4.5 M12 17h.01",
  danger: "M8 3h8l5 5v8l-5 5H8l-5-5V8z M12 8v5 M12 16h.01",
  success: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M8 12.5l3 3 5-6",
  note: "M4 20h4L19 9l-4-4L4 16z M13 7l4 4",
  border: "M4 4h16v16H4z",
  "header-row": "M4 5h16v14H4z M4 10h16 M4 5h16v5H4z",
  "header-col": "M4 5h16v14H4z M10 5v14",
  "row-above": "M4 11h16v9H4z M12 3v6 M9 6h6",
  "row-below": "M4 4h16v9H4z M12 15v6 M9 18h6",
  "col-left": "M11 4h9v16h-9z M3 12h6 M6 9v6",
  "col-right": "M4 4h9v16H4z M15 12h6 M18 9v6",
  merge: "M4 5h16v14H4z M9 12h6 M12 9l3 3-3 3",
  upload: "M12 16V4 M7 9l5-5 5 5 M4 16v4h16v-4",
  download: "M12 4v12 M7 11l5 5 5-5 M4 20h16",
  play: "M7 5v14l11-7z",
  wide: "M4 12h16 M7 9l-3 3 3 3 M17 9l3 3-3 3",
  "align-left": "M4 6h16 M4 10h10 M4 14h16 M4 18h10",
  "align-center": "M4 6h16 M7 10h10 M4 14h16 M7 18h10",
  "align-right": "M4 6h16 M10 10h10 M4 14h16 M10 18h10",
  caption: "M4 5h16v10H4z M7 19h10",
  case: "M3 17l3.5-10L10 17 M4.3 14h4.4 M14 11.5a2.5 2.5 0 1 1 0 5.5c-1.4 0-2.5-.9-2.5-2.5V10 M21 11v6",
  word: "M4 8h16 M4 12h10 M4 16h13",
  panel: "M4 5h16v14H4z M4 9h16",
} as const;

export type EIconName = keyof typeof P;

/** An icon as an SVG string, for the plain-DOM menus. */
export function iconSvg(name: EIconName, size = 16): string {
  return `<svg class="nx-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name]}"/></svg>`;
}

/** An icon as a React element. */
export function EIcon({ name, size = 16, className }: { name: EIconName; size?: number; className?: string }) {
  return (
    <svg className={`nx-icon${className ? ` ${className}` : ""}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}
