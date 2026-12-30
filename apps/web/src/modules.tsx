import type { ReactNode } from "react";
import { ActionRegistryProvider, AppsProvider, EmbedRegistryProvider, ShareRegistryProvider, WidgetRegistryProvider, type CortexModule } from "@cortex/core";
import { bookmarksModule } from "@cortex/module-bookmarks/web";
import { booksModule } from "@cortex/module-books/web";
import { calendarModule } from "@cortex/module-calendar/web";
import { canvasModule } from "@cortex/module-canvas/web";
import { financeModule } from "@cortex/module-finance/web";
import { flowsModule } from "@cortex/module-flows/web";
import { outfitsModule } from "@cortex/module-outfits/web";
import { musicModule } from "@cortex/module-music/web";
import { projectsModule } from "@cortex/module-projects/web";
import { captureModule } from "@cortex/module-capture/web";
import { todayModule } from "@cortex/module-today/web";
import { healthModule } from "@cortex/module-health/web";
import { homeModule } from "@cortex/module-home/web";
import { listsModule } from "@cortex/module-lists/web";
import { notesModule } from "@cortex/module-notes/web";
import { recipesModule } from "@cortex/module-recipes/web";
import { watchlistModule } from "@cortex/module-watchlist/web";
import { PLACEHOLDER_MODULES } from "./placeholders";

/**
 * Web halves of the installed modules, in app-rail order. Home must stay
 * first: it is the landing page at `/`. Adding a module = one import + one
 * entry here (its server half goes in apps/server/src/modules.ts).
 * Apps not built yet are placeholders (`placeholders.tsx`) at the end.
 */
export const MODULES: CortexModule[] = [homeModule, notesModule, listsModule, calendarModule, financeModule, watchlistModule, booksModule, recipesModule, canvasModule, healthModule, bookmarksModule, flowsModule, outfitsModule, musicModule, projectsModule, captureModule, todayModule, ...PLACEHOLDER_MODULES];

export const HOME_ID = homeModule.id;

/** Modules in the person's chosen rail order (Settings → Apps); unknown ids are ignored, new apps go last. */
export function orderModules(order: string[] | undefined): CortexModule[] {
  if (!order?.length) return MODULES;
  const rank = new Map(order.map((id, i) => [id, i]));
  return MODULES.map((m, i) => ({ m, i })).sort((a, b) => (rank.get(a.m.id) ?? 1e6 + a.i) - (rank.get(b.m.id) ?? 1e6 + b.i)).map((x) => x.m);
}

const WIDGETS = MODULES.flatMap((m) => (m.widgets ?? []).map((w) => ({ ...w, app: w.app ?? { id: m.id, name: m.name, icon: m.icon } })));
const EMBEDS = MODULES.flatMap((m) => m.embeds ?? []);
const ACTIONS = MODULES.flatMap((m) => m.actions ?? []);
const APPS = MODULES.map((m) => ({ id: m.id, name: m.name, icon: m.icon, places: m.places ?? [] }));
const SHARES = MODULES.flatMap((m) => m.shares ?? []);

/** Every module's count (`useBadge`), by id. Hooks run over the fixed registry, in order, on every render. */
export function useBadges(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of MODULES) if (m.useBadge) out[m.id] = m.useBadge();
  return out;
}

/** Nests every module's Provider around the app (registry order) inside the widget and embed registries. */
export function ModuleProviders({ children }: { children: ReactNode }) {
  return (
    <AppsProvider apps={APPS}>
    <WidgetRegistryProvider defs={WIDGETS}>
      <EmbedRegistryProvider defs={EMBEDS}>
        <ActionRegistryProvider defs={ACTIONS}>
          <ShareRegistryProvider defs={SHARES}>
            {MODULES.reduceRight<ReactNode>((inner, m) => (m.Provider ? <m.Provider>{inner}</m.Provider> : inner), children)}
          </ShareRegistryProvider>
        </ActionRegistryProvider>
      </EmbedRegistryProvider>
    </WidgetRegistryProvider>
    </AppsProvider>
  );
}
