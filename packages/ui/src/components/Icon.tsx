import { cx } from "../cx";

/** 24px grid, 1.5px stroke, square caps: one path per icon. */
const PATHS = {
  home: "M4 10.5 12 4l8 6.5V20h-5v-5.5H9V20H4z",
  grid: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
  pulse: "M3 12h4l2-5 4 10 2-5h6",
  dumbbell: "M7.5 12h9 M4.5 7.5h3v9h-3z M16.5 7.5h3v9h-3z M2.5 10v4 M21.5 10v4",
  pill: "M8 8h8a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8z M12 8v8",
  flame: "M12 3c.8 3 5 5.2 5 10.5a5 5 0 0 1-10 0c0-2.6 1.3-4.2 2.6-5.3.2 1.8 1 2.8 2.4 3.3-.5-3.2-.6-5.8 0-8.5z",
  timer: "M12 7.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z M12 11v3 M10 3.5h4 M12 3.5v4 M17.5 7l1.5-1.5",
  stethoscope: "M5 3.5h2 M11 3.5h2 M6 3.5v5a3 3 0 0 0 6 0v-5 M9 11.5v2.5a5 5 0 0 0 10 0v-1 M19 9a2 2 0 1 0 0 4a2 2 0 1 0 0-4z",
  wallet: "M4 7h16v12H4z M4 7l12-3v3 M15 13h2",
  pot: "M5 10h14v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z M3 10h18 M9 5v2 M12 4v3 M15 5v2",
  film: "M4 5h16v14H4z M8 5v14 M16 5v14 M4 9.5h4 M4 14.5h4 M16 9.5h4 M16 14.5h4",
  note: "M6 3h9l4 4v14H6z M15 3v4h4 M9 12h7 M9 16h5",
  sliders: "M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 5v4 M9 15v4",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z M16 16l4 4",
  plus: "M12 5v14 M5 12h14",
  minus: "M5 12h14",
  "chevron-right": "M9 6l6 6-6 6",
  "chevron-left": "M15 6l-6 6 6 6",
  "chevron-down": "M6 9l6 6 6-6",
  "arrow-up": "M12 19V5 M6 11l6-6 6 6",
  "arrow-down": "M12 5v14 M6 13l6 6 6-6",
  "arrow-up-right": "M7 17 17 7 M8 7h9v9",
  check: "M5 12.5 10 17l9-10",
  calendar: "M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z M10 21h4",
  sidebar: "M4 5h16v14H4z M9 5v14",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  clock: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z M12 8v4l3 2",
  sun: "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4",
  inbox: "M4 13l2-8h12l2 8v6H4z M4 13h5l1 2h4l1-2h5",
  user: "M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8z M4 20c1-4 4-6 8-6s7 2 8 6",
  bolt: "M13 3 5 14h6l-1 7 8-11h-6z",
  list: "M9 6h11 M9 12h11 M9 18h11 M4 6h1 M4 12h1 M4 18h1",
  archive: "M3 4h18v4H3z M5 8v12h14V8 M10 12h4",
  x: "M6 6l12 12 M18 6 6 18",
  wrap: "M4 6h16 M4 12h12.5a3.5 3.5 0 0 1 0 7H12 M14 16.5 11.5 19l2.5 2.5 M4 18h4",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z",
  grip: "M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01",
  heart: "M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z",
  image: "M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01",
  pencil: "M4 20h4L19 9l-4-4L4 16z M13 7l4 4",
  shuffle: "M4 7h4l8 10h4 M4 17h4l2-2.5 M14 9.5 16 7h4 M18 5l2 2-2 2 M18 15l2 2-2 2",
  basket: "M3 9h18l-2 11H5z M8 9l3-5 M16 9l-3-5 M9 13v4 M15 13v4",
  timeline: "M4 6h8 M8 12h10 M6 18h7 M4 3v18",
  play: "M7 5v14l11-7z",
  canvas: "M3 4h8v6H3z M17 13a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M7 10v5a2 2 0 0 0 2 2h4",
  cursor: "M6 3l12 9-5.5 1.2L15 19l-2.2 1-2.5-5.8L6 18z",
  hand: "M8 12V5.5a1.5 1.5 0 0 1 3 0V11 M11 10.5V4.5a1.5 1.5 0 0 1 3 0V11 M14 11V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2l-2.6-3.4a1.5 1.5 0 0 1 2.3-1.9L8 14.5",
  sticky: "M4 4h16v10l-6 6H4z M14 20v-6h6",
  type: "M5 7V4h14v3 M12 4v16 M9 20h6",
  square: "M4 4h16v16H4z",
  circle: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z",
  diamond: "M12 3l9 9-9 9-9-9z",
  line: "M5 19L19 5",
  arrow: "M5 19L19 5 M10 5h9v9",
  pen: "M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z M13.5 7l3.5 3.5",
  frame: "M7 3v18 M17 3v18 M3 7h18 M3 17h18",
  code: "M9 7l-5 5 5 5 M15 7l5 5-5 5",
  undo: "M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3",
  video: "M3 6h13v12H3z M16 10l5-3v10l-5-3",
  fit: "M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",
  lock: "M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  eye: "M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z",
  "eye-off": "M4 4l16 16 M9.9 5.7A10 10 0 0 1 12 5.5C18.5 5.5 22 12 22 12a17 17 0 0 1-3 3.8 M6.3 7.4A17 17 0 0 0 2 12s3.5 6.5 10 6.5a9.6 9.6 0 0 0 4.4-1 M9.9 9.9a3 3 0 0 0 4.2 4.2",
  tv: "M3 6h18v12H3z M8 21h8 M9 2l3 4 3-4",
  copy: "M8 8h12v12H8z M4 16V4h12",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z M9 4v14 M15 6v14",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  checklist: "M4 6.5l1.5 1.5L8.5 5 M4 12.5l1.5 1.5L8.5 11 M4 18.5l1.5 1.5L8.5 17 M12 7h8 M12 13h8 M12 19h8",
  flag: "M5 21V4 M5 4h12l-2.5 4.5L17 13H5",
  tag: "M3 12V4h8l10 10-8 8z M7.5 8h.01",
  pin: "M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z M12 8a2 2 0 1 0 0 4a2 2 0 1 0 0-4z",
  repeat: "M17 3l3 3-3 3 M4 11V9a3 3 0 0 1 3-3h13 M7 21l-3-3 3-3 M20 13v2a3 3 0 0 1-3 3H4",
  folder: "M3 6h6l2 2h10v11H3z",
  subtask: "M6 4v10a3 3 0 0 0 3 3h9 M15 14l3 3-3 3",
  smile: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M8.5 14a4.5 4.5 0 0 0 7 0 M9 9.5h.01 M15 9.5h.01",
  download: "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  widen: "M3 12h18 M7 8l-4 4 4 4 M17 8l4 4-4 4",
  template: "M4 4h16v5H4z M4 12h7v8H4z M14 13h6 M14 16.5h6 M14 20h6",
  "folder-plus": "M3 6h6l2 2h10v11H3z M12 11v5 M9.5 13.5h5",
  hash: "M9 4L7 20 M17 4l-2 16 M4 9h16 M3 15h16",
  "check-square": "M4 4h16v16H4z M8 12l3 3 5-6",
  book: "M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4z M20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z",
  bookmark: "M6 3h12v18l-6-4.5L6 21z",
  flow: "M3 4h6v5H3z M15 4h6v5h-6z M9 15h6v5H9z M6 9v2a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9 M12 13v2",
  shirt: "M9 4 4 7l2 4 2-1v10h8V10l2 1 2-4-5-3a3 3 0 0 1-6 0z",
  music: "M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0z M20 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0z",
  kanban: "M4 4h16v16H4z M9.33 4v16 M14.67 4v16 M5.8 7h1.8 M11.1 7h1.8 M11.1 10h1.8 M16.4 7h1.8",
  package: "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z M12 22V12 M3.29 7 12 12 20.71 7 M7.5 4.27l9 5.15",
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export interface IconProps {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  label?: string;
  className?: string;
}

export function Icon({ name, size = 16, strokeWidth, label, className }: IconProps) {
  return (
    <svg
      className={cx("cx-icon", className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="square"
      strokeLinejoin="miter"
      // Theme icon style (cap, join, stroke) comes from CSS vars; an explicit strokeWidth wins.
      style={strokeWidth ? { strokeWidth } : undefined}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    >
      <path d={PATHS[name] ?? PATHS.grid} />
    </svg>
  );
}
