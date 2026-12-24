/* The desktop shortcut that opens the capture box from anywhere. */

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Ctrl or ⌘ + Shift + Space, no Alt. Clashes with no browser default or Cortex shortcut. */
export const isCaptureShortcut = (e: KeyLike): boolean => (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.code === "Space" || e.key === " ");

export const isApple = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export const shortcutLabel = (apple = isApple()): string => `${apple ? "⌘" : "Ctrl"}+Shift+Space`;
