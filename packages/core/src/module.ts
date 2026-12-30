import type { ComponentType, ReactNode } from "react";
import type { IconName } from "hexium";

/** Props every module view receives from the shell. */
export interface ModuleViewProps {
  /** The part of the URL after `/<module id>`, always starting with `/` (just `/` at the module root). */
  subpath: string;
}

/** One widget placed on a dashboard: grid position, size and its own config. */
export interface WidgetInstance {
  id: string;
  type: string;
  /** Top-left grid cell (0-based column/row) and span in cells. */
  x: number;
  y: number;
  w: number;
  h: number;
  config: Record<string, unknown>;
  /** How the dashboard frames it (title, style, accent). Home owns this; widgets read it through `useWidgetChrome`. */
  frame?: WidgetFrameConfig;
}

/** Per-widget chrome options, set in the widget settings panel. */
export interface WidgetFrameConfig {
  /** Overrides the widget's own title. */
  title?: string;
  /** False hides the title row (stat-style widgets keep their figure). */
  showTitle?: boolean;
  /** A palette colour name (`--sel-<name>`) for highlights; absent = the theme accent. */
  accent?: string | null;
  /** Absent = the dashboard's default style. */
  style?: "panel" | "flush" | "transparent";
}

/**
 * What a widget may do to the dashboard it sits on. Most widgets only patch
 * their own config; the action button also targets other widgets.
 */
export interface DashboardHandle {
  id: string;
  columns: number;
  rows: number;
  widgets: WidgetInstance[];
  /** Merges `patch` into one widget's config. */
  patchWidget: (widgetId: string, patch: Record<string, unknown>) => void;
  /** Replaces the widget list (layout changes such as swapping two widgets). */
  setWidgets: (fn: (widgets: WidgetInstance[]) => WidgetInstance[]) => void;
}

/** Props a widget (and its config form) receives from the dashboard grid. */
export interface WidgetProps {
  widget: WidgetInstance;
  dash: DashboardHandle;
  /** True while the dashboard is in edit mode. */
  editing: boolean;
  /** Rendered as a gallery preview: show the widget, but skip side effects (sounds, writes). */
  preview?: boolean;
}

/** What a gallery card shows when a widget can't preview itself live. */
export type WidgetPreviewKind = "stat" | "list" | "chart" | "posters" | "calendar" | "text" | "media" | "grid" | "progress" | "clock";

/**
 * A module's contribution to Home dashboards. New types are namespaced by
 * module (`finance.balance`); widgets ported from Cortex v0 keep their v0
 * type ids (`text`, `db-view`…) so imported dashboards still resolve.
 * Heavy widgets should pass `React.lazy` components; the grid wraps every
 * widget in Suspense.
 */
export interface WidgetDef {
  type: string;
  label: string;
  icon: IconName;
  /** Optional short glyph shown in the picker instead of the icon. */
  glyph?: string;
  defaultSize: { w: number; h: number };
  defaultConfig: Record<string, unknown>;
  Component: ComponentType<WidgetProps>;
  ConfigForm?: ComponentType<WidgetProps>;
  /** Still renders on existing dashboards but isn't offered in the picker. */
  hidden?: boolean;
  /** One short line for the widget gallery. */
  description?: string;
  /** Extra words the gallery search matches. */
  keywords?: string[];
  /** Smallest and largest sensible spans, in cells (resize and size presets respect them). */
  minSize?: { w: number; h: number };
  maxSize?: { w: number; h: number };
  /**
   * The gallery card: "live" renders the widget itself with its default
   * config (only for widgets that show something useful unconfigured);
   * otherwise an illustration of this kind. Default: "grid".
   */
  preview?: "live" | WidgetPreviewKind;
  /** Filled in by the shell: the app that offers it (gallery categories, hidden when the app is off). */
  app?: { id: string; name: string; icon: IconName };
}

/** Reads a string from a loosely typed widget config. */
export function strConf(config: Record<string, unknown>, key: string): string {
  const v = config[key];
  return typeof v === "string" ? v : "";
}

/**
 * How a module takes part in Settings → Backup. One backup file holds every
 * module's data under `modules.<id>`; Cortex v0 files are read via `fromV0`.
 */
export interface ModuleBackup {
  /** Called inside the module's Provider, from the Backup page. */
  useBackup: () => {
    ready: boolean;
    /** What the module holds now, e.g. "12 pages · 3 databases". */
    summary: string;
    /** May be async (server-held data). */
    exportData: () => unknown | Promise<unknown>;
    importData: (data: unknown, mode: "merge" | "replace") => void | Promise<void>;
  };
  /** This module's data from a Cortex v0 (version 1) backup, if it has any. */
  fromV0?: (raw: Record<string, unknown>) => unknown | undefined;
  /**
   * This module's data from a v2 backup made before it existed, when another
   * module held it (Lists reads `modules.notes.databases`). Used only when
   * the file has no `modules.<id>`.
   */
  fromLegacy?: (modules: Record<string, unknown>) => unknown | undefined;
  /** Short description of data from a file, for the import preview. */
  describe: (data: unknown) => string;
}

/** What an embed receives from the module hosting it (a Notes page, later a canvas). */
export interface EmbedProps {
  /** The embed's stored attributes, e.g. `{ dbId, viewId }`. */
  attrs: Record<string, unknown>;
  /** Merges new attributes into the stored ones. */
  update: (patch: Record<string, unknown>) => void;
  /** Removes the embed from its host. */
  remove: () => void;
}

/**
 * Content one module lets others embed (Lists → a list on a Notes page). The
 * host looks it up with `useEmbed(type)` and never imports the module, so
 * either can be removed without breaking the other.
 */
export interface EmbedDef {
  type: string;
  label: string;
  Component: ComponentType<EmbedProps>;
}

/**
 * Something one module lets others do (Lists → "add these items to a list").
 * Like embeds, the caller looks it up with `useAction(id)` and never imports
 * the module. `useRun` is a hook (it may read the owning module's Provider
 * state); call it unconditionally through `useAction`, which keeps the hook
 * order stable because the registry never changes while the app runs.
 */
export interface ActionDef<I = any, O = any> {
  /** Namespaced, e.g. "lists.addItems". */
  id: string;
  useRun: () => (input: I) => Promise<O>;
}

/** One page of an app. */
export interface AppPlace {
  to: string;
  label: string;
}

/** An app that's turned on, with its pages (`useApps`). */
export interface AppEntry {
  id: string;
  name: string;
  icon: IconName;
  places: AppPlace[];
}

/**
 * Read-only data one module lets others see (Projects → which lists, pages
 * and boards belong to which project, for their sidebars). Looked up with
 * `useShared(id)`, never imported. `useValue` is a hook that may read the
 * owning module's queries or Provider state; it returns undefined while
 * loading.
 */
export interface ShareDef<T = unknown> {
  /** Namespaced, e.g. "projects.groups". */
  id: string;
  useValue: () => T | undefined;
}

/** Groups in Settings → Connections. */
export type ConnectionCategory = "media" | "productivity" | "calendar" | "email" | "smart-home" | "health" | "finance" | "server" | "notify" | "social" | "ai" | "developer";

export interface ConnectionStatus {
  connected: boolean;
  /** A short line under the name, e.g. "Syncing hourly" or a last error. */
  detail?: string;
  /** Something needs attention (a failing sync). */
  problem?: boolean;
}

/**
 * Something outside Cortex that Cortex talks to (Jellyfin, a TMDB key), shown
 * in Settings → Connections. `Component` is its setup page at
 * `/settings/connections/<id>`; `to` instead links to a page elsewhere.
 * `useStatus` is a hook: keep it light (it runs on the library page) and
 * return undefined while loading.
 */
export interface ConnectionDef {
  /** Namespaced, e.g. "watchlist.jellyfin". Stable: it's in the URL. */
  id: string;
  name: string;
  category: ConnectionCategory;
  /** One line: what connecting it does. */
  description: string;
  icon: IconName;
  keywords?: string[];
  useStatus?: () => ConnectionStatus | undefined;
  Component?: ComponentType;
  to?: string;
  /** Only admins can set it up (an instance-wide key); others see its status. */
  adminOnly?: boolean;
}

/**
 * The web half of a Cortex module. The shell reads the registry of these to
 * build the app rail, route `/<id>/…` to `Page`, and fill the widget picker.
 * Adding an app = a folder under `modules/` + one line in the registry.
 */
export interface CortexModule {
  /** URL segment and storage namespace. Lowercase, stable forever. */
  id: string;
  name: string;
  icon: IconName;
  /** Optional section sidebar. Modules without one get the full canvas width. */
  Sidebar?: ComponentType<ModuleViewProps>;
  /** The module's page; it handles its own sub-routes from `subpath`. */
  Page: ComponentType<ModuleViewProps>;
  /** Widgets this module offers on Home dashboards. */
  widgets?: WidgetDef[];
  /** Data this module contributes to Settings → Backup. */
  backup?: ModuleBackup;
  /** Content other modules can embed (see `EmbedDef`). */
  embeds?: EmbedDef[];
  /** Things other modules can ask this one to do (see `ActionDef`). */
  actions?: ActionDef[];
  /** The app's own pages, so search and links in notes can go straight to one. Plain data: paths from the site's root. */
  places?: AppPlace[];
  /** Read-only data other modules can look up (see `ShareDef`). */
  shares?: ShareDef[];
  /**
   * Wraps the whole signed-in app (not just this module's page), so module
   * state such as a loaded store survives switching apps and other modules'
   * widgets can read it. Keep it cheap: it mounts even if the module is off.
   */
  Provider?: ComponentType<{ children: ReactNode }>;
  /** External services this module connects to, listed in Settings → Connections. */
  connections?: ConnectionDef[];
  /** Sections this module adds to Settings, at `/settings/<module id>/<section id>`. */
  settings?: ModuleSettingsSection[];
  /**
   * A count shown on the app's rail entry and drawer tile (Capture: items
   * waiting). The shell calls every module's hook in registry order on each
   * render, so it must be cheap (read state the Provider already has).
   */
  useBadge?: () => number;
  /** Hidden modules are registered but not on the rail (e.g. still being built). */
  hidden?: boolean;
  /** A placeholder for an app that isn't built yet: on the rail with a "Coming soon" page, marked in Settings → Apps. */
  comingSoon?: boolean;
}

export interface ModuleSettingsSection {
  id: string;
  label: string;
  icon: IconName;
  Component: ComponentType;
}
