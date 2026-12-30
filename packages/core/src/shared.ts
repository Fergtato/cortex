/*
 * Types shared by the web app and the server. Keep this file free of React
 * and DOM imports: the server imports it through `@cortex/core/server`.
 */

/** `lists.logIssue`: something to fix, filed on a simple list under a section for its app. */
export interface LogIssueInput {
  /** The list to file it on; none (or one that's gone) makes "Cortex fixes". */
  listId?: string;
  kind: "Fix" | "Idea";
  title: string;
  details?: string;
  /** The app's name, which becomes the section. */
  app: string;
  /** Where the person was: the page's name and address. */
  page: string;
  url: string;
}
export interface LogIssueResult {
  listId: string;
  listName: string;
  open: () => void;
}

/** Per-user preferences, stored as one JSON blob in `user_settings`. */
export interface UserSettings {
  /** Selected theme + overrides (see `ThemePrefs` in hexium). */
  theme: {
    themeId: string;
    /** Follow the system's light/dark setting within the chosen theme family. */
    follow?: boolean;
    /** The variant picked for each mode while following the system. */
    pair?: { light?: string; dark?: string };
    accent?: string;
    shape?: "square" | "machined" | "soft";
    font?: "geist" | "plex" | "system" | "serif" | "terminal" | "pixel";
    icons?: "square" | "rounded" | "bold";
    density?: "compact" | "default" | "comfy";
    /** "off" drops CRT glow and scanlines from retro themes. */
    effects?: "theme" | "off";
  };
  /** Uploaded theme files, keyed `custom-<id>`. Validated on the client with `parseTheme`. */
  customThemes: Record<string, unknown>;
  /** Module ids the person has switched off. */
  disabledModules: string[];
  /** Clock times: follow the locale, or force 12- or 24-hour. */
  /** Global search also looks in film, music and book catalogues (default on). */
  searchCatalogues?: boolean;
  timeFormat?: "auto" | "12" | "24";
  /** IANA time zone, for "today" in API calls (Settings → API). The server falls back to its own. */
  timeZone?: string;
  /** Date order: day first (default) or month first. */
  dateOrder?: "dmy" | "mdy";
  /** App rail order as module ids. Apps missing from it (newly added) follow in registry order. */
  appOrder?: string[];
  /** Per-module preferences, keyed by module id (e.g. `finance.baseCurrency`). */
  modules?: Record<string, Record<string, unknown>>;
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: { themeId: "dark" },
  customThemes: {},
  disabledModules: [],
  modules: {},
};

/** What `/api/session/info` reports about the instance before and after sign-in. */
export interface InstanceInfo {
  /** No users yet: the first sign-up creates the admin account. */
  needsSetup: boolean;
  /** Public sign-up is open (hosted mode). */
  allowSignup: boolean;
  version: string;
  /** The signed-in person is a shared demo account (shown a banner; some settings hidden). */
  demo?: boolean;
}

/** Random id that works outside secure contexts (plain-http LAN installs have no crypto.randomUUID). */
export function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ------------------------------------------------------------------ AI

/** How Cortex talks to a provider: three wire formats cover every preset. */
export type AiKind = "anthropic" | "openai" | "gemini";

export interface AiPreset {
  id: string;
  label: string;
  kind: AiKind;
  baseUrl: string;
  needsKey: boolean;
  /** Suggested model; empty means pick from the provider's list. */
  model: string;
  hint: string;
  keyUrl?: string;
}

export const AI_PRESETS: AiPreset[] = [
  { id: "claude", label: "Claude", kind: "anthropic", baseUrl: "https://api.anthropic.com", needsKey: true, model: "claude-sonnet-5-5", hint: "Anthropic API key", keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", label: "ChatGPT", kind: "openai", baseUrl: "https://api.openai.com/v1", needsKey: true, model: "", hint: "OpenAI API key", keyUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", label: "Gemini", kind: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", needsKey: true, model: "", hint: "Google AI Studio key", keyUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", label: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", needsKey: true, model: "", hint: "One key for hundreds of models", keyUrl: "https://openrouter.ai/keys" },
  { id: "ollama", label: "Ollama", kind: "openai", baseUrl: "http://localhost:11434/v1", needsKey: false, model: "", hint: "Models running on your own machine" },
  { id: "lmstudio", label: "LM Studio", kind: "openai", baseUrl: "http://localhost:1234/v1", needsKey: false, model: "", hint: "LM Studio's local server" },
  { id: "custom", label: "Other (OpenAI-compatible)", kind: "openai", baseUrl: "", needsKey: false, model: "", hint: "Any server that speaks the OpenAI chat API" },
];

/** A saved AI connection as the browser sees it (the key never leaves the server). */
export interface AiConnection {
  id: string;
  name: string;
  preset: string;
  kind: AiKind;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  isDefault: boolean;
  shared: boolean;
  /** Owned by someone else (the admin's shared connection). */
  readOnly: boolean;
}

export interface AiStatus {
  available: boolean;
  connection: { id: string; name: string; model: string; shared: boolean } | null;
}

/**
 * Something dated that a module contributes to Calendar (a list item, a
 * planned meal, a release). Modules return these from
 * `CortexServerModule.agenda`; Calendar shows them without importing the
 * module. `complete` and `move` are API paths (under /api) Calendar may call:
 * POST `complete` with `{ done, today }`, PATCH `move` with `{ dueDate }`.
 */
export interface AgendaItem {
  /** Module id, e.g. "lists". */
  source: string;
  id: string;
  title: string;
  /** Floating local day, YYYY-MM-DD. */
  date: string;
  /** Optional HH:MM. */
  time?: string | null;
  /** Short extra text (list name, "S2 E5"). */
  meta?: string;
  done?: boolean;
  /** App path to open it, e.g. "/recipes/r/abc". */
  href?: string;
  complete?: string;
  move?: string;
}

export interface AgendaRange {
  /** Inclusive days, YYYY-MM-DD. */
  from: string;
  to: string;
  /** The viewer's local today. */
  today: string;
  /** The viewer's IANA zone: sources with zoned times give the viewer's local day and HH:MM. */
  tz?: string;
  /** Also return open things from before `from` (Lists' overdue items), with their own dates. */
  overdue?: boolean;
  /** Only these modules are asked (module ids). */
  sources?: string[];
}

/**
 * The `lists.addItems` action (offered by Lists, used by Recipes for shopping
 * lists). The owner asks which list to use, so callers only pass the items and
 * a name for a new list.
 */
/** `flows.list`: the person's flows, for pickers in other apps. */
export interface FlowSummary {
  id: string;
  name: string;
  enabled: boolean;
  /** Starts with "Press Run" (a manual trigger), so it suits a button. */
  manual: boolean;
}
/** `flows.run`: runs a flow now, as its Run button does (even when it's switched off). */
export interface RunFlowInput {
  flowId: string;
}
export interface RunFlowResult {
  ok: boolean;
  /** running, waiting, ok or error; "missing" if the flow is gone. */
  status: string;
  error?: string;
}

export interface AddItemsInput {
  items: string[];
  /** Offered as "New list: <name>" and preferred if a list with that name exists. */
  suggestedName: string;
  /** Icon for a new list, from the shared catalogue. */
  icon?: string;
  /** Add straight to this simple list instead of asking which. */
  listId?: string;
  /** Apply Lists' quick-add words per item (dates, times, repeats, priority, existing #labels). */
  quickAdd?: boolean;
  /** Due date (YYYY-MM-DD) for items whose words name none. */
  dueDefault?: string;
}
/** `lists.simple` share: the person's simple lists, in Lists' order. */
export interface SimpleListSummary {
  id: string;
  name: string;
  icon: string;
}
export interface AddItemsResult {
  listId: string;
  listName: string;
  added: number;
  /** Already on the list and not done, so not added again. */
  skipped: number;
  open: () => void;
}

/** `notes.appendToPage`: lines of text added to the bottom of a page, or a new top-level page (`pageId` null: first line the title). */
export interface AppendToPageInput {
  pageId: string | null;
  text: string;
}
export interface AppendToPageResult {
  pageId: string;
  title: string;
  open: () => void;
}

/** `bookmarks.save`: save a link to Bookmarks (unfurled as any saved link); `note` becomes its note. */
export interface SaveLinkInput {
  url: string;
  note: string;
}
export interface SaveLinkResult {
  id: string;
  title: string;
  /** It was already saved. */
  existing: boolean;
  open: () => void;
}

/** `projects.startList`: make a list in a project (a Lists simple list named after it, or `name`). */
export interface StartListInput {
  projectId: string;
  name?: string;
}

/** `projects.placeList`: put a list in a project (`index` from the top, else last), or in none. */
export interface PlaceListInput {
  listId: string;
  projectId: string | null;
  index?: number;
}

/** One result from global search (Ctrl+K), from a module's `search` hook. */
export interface SearchHit {
  /** Module id, e.g. "notes". */
  source: string;
  id: string;
  title: string;
  /** A short piece of text around the match, or context ("Shopping list"). */
  snippet?: string;
  /** App path to open it. */
  href: string;
  /** A UI icon name; defaults to the module's icon. */
  icon?: string;
  /** Higher sorts first; title matches should beat body matches. */
  score?: number;
}
