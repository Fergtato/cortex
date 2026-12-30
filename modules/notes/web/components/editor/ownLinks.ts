import { findPlaces, readRecent, splitPath, type AppEntry } from "@cortex/core";

/** What a page link node needs to point at something in another app. */
export interface OwnLink {
  href: string;
  label: string;
  source: string;
  icon: string;
}

/**
 * A pasted Cortex address as a link with a name: an app's page, or a page
 * opened on this device before (its title is remembered). Null when the name
 * isn't known; the address is then pasted as an ordinary link.
 */
export function linkTo(path: string, apps: AppEntry[]): OwnLink | null {
  const bare = path.replace(/\/$/, "") || "/";
  const app = apps.find((a) => a.id === (splitPath(bare.split("?")[0]).moduleId || "home"));
  if (!app) return null;
  const place = findPlaces([app], app.name).find((p) => p.to === bare);
  const label = place?.title ?? readRecent().find((v) => v.path === bare)?.title;
  return label ? { href: bare, label, source: app.id, icon: app.icon } : null;
}
