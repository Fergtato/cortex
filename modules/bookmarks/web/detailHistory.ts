/**
 * Opening a bookmark from the library pushes a history entry marked as the
 * detail view, so closing it goes back to the library. Opened any other way
 * (search, a Home widget, a link, the bookmarklet), closing just clears
 * `?open=`: going back from there would leave the library, or Cortex.
 */

const MARK = "bmDetail";

export function markDetail(state: unknown): Record<string, unknown> {
  return { ...(state && typeof state === "object" ? state : {}), [MARK]: true };
}

export function closeGoesBack(state: unknown): boolean {
  return !!state && typeof state === "object" && (state as Record<string, unknown>)[MARK] === true;
}
