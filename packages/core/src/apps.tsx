import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { AppEntry } from "./module";
import { useSettings } from "./settings";

const Apps = createContext<AppEntry[]>([]);

/** The shell gives every app and its pages; `useApps` leaves out the ones switched off. */
export function AppsProvider({ apps, children }: { apps: AppEntry[]; children: ReactNode }) {
  return <Apps.Provider value={apps}>{children}</Apps.Provider>;
}

export function useApps(): AppEntry[] {
  const all = useContext(Apps);
  const off = useSettings().settings.disabledModules;
  return useMemo(() => all.filter((a) => !off.includes(a.id)), [all, off]);
}

export interface FoundPlace {
  app: AppEntry;
  to: string;
  title: string;
}

/** Apps and pages whose name (or app and page together, "music library") matches the words. */
export function findPlaces(apps: AppEntry[], q: string): FoundPlace[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out: (FoundPlace & { rank: number })[] = [];
  for (const app of apps) {
    const add = (to: string, title: string, own: string) => {
      const all = `${app.name} ${own}`.toLowerCase();
      if (words.every((w) => all.split(/[^\p{L}\p{N}]+/u).some((t) => t.startsWith(w)))) out.push({ app, to, title, rank: (own || app.name).toLowerCase().startsWith(words[0]) ? 0 : 1 });
    };
    add(app.id === "home" ? "/" : `/${app.id}`, app.name, "");
    for (const p of app.places) add(p.to, p.label, p.label);
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ rank: _r, ...p }) => p);
}
