/*
 * Calendar shapes shared by the server, the web app and a future REST API.
 * Times are wall strings (see time.ts): "YYYY-MM-DD" when all-day, else
 * "YYYY-MM-DDTHH:MM". `tz` null means floating ("9:00 wherever you are"),
 * which is what events made in Cortex use; subscriptions carry real zones.
 */

export type CalendarKind = "local" | "subscription";

export interface Calendar {
  id: string;
  name: string;
  /** Palette colour name (SELECT_COLORS). */
  color: string;
  visible: boolean;
  kind: CalendarKind;
  /** Subscriptions: the feed address. */
  url: string | null;
  refreshMinutes: number;
  lastRefresh: string | null;
  lastError: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  uid: string;
  title: string;
  start: string;
  /** Exclusive end (all-day: the day after the last day). */
  end: string;
  allDay: boolean;
  tz: string | null;
  rrule: string | null;
  exdates: string[];
  /** An edited occurrence: the series it belongs to and the start it replaces. */
  parentId: string | null;
  recurrenceId: string | null;
  location: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

/** One concrete appearance of an event in a range. */
export interface Occurrence {
  /** Unique per occurrence: `<eventId>@<occurrenceStart>`. */
  key: string;
  /** The row to edit: the series, or the override standing in for this occurrence. */
  eventId: string;
  seriesId: string;
  /** The start this occurrence has in its series (what "this event" edits refer to). */
  occurrenceStart: string;
  calendarId: string;
  title: string;
  location: string;
  description: string;
  allDay: boolean;
  /** Wall strings when floating or all-day; ISO instants ("…Z") when the event has a zone. */
  start: string;
  end: string;
  recurring: boolean;
  rrule: string | null;
  readOnly: boolean;
}

export type EditScope = "this" | "following" | "all";

export const CALENDAR_SOURCES = [
  { id: "lists", label: "Lists", color: "blue", icon: "checklist" },
  { id: "recipes", label: "Meals", color: "orange", icon: "pot" },
  { id: "watchlist", label: "Releases", color: "purple", icon: "film" },
  { id: "finance", label: "Payments", color: "green", icon: "wallet" },
  { id: "health", label: "Health", color: "red", icon: "pulse" },
  { id: "outfits", label: "Outfits", color: "pink", icon: "shirt" },
  { id: "projects", label: "Deadlines", color: "cyan", icon: "kanban" },
] as const;
export type SourceId = (typeof CALENDAR_SOURCES)[number]["id"];
