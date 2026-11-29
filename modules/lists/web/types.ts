/*
 * Lists types. "Advanced" lists are the table-style lists (moved from Notes,
 * where they were called databases; code keeps `database` / `db`). "Simple"
 * lists are to-do style: their items, sections and labels are server rows
 * (see ../shared/types.ts); only the list header lives in this collection.
 */
/* ----------------------------- databases ----------------------------- */

export type PropertyType =
  | "text"
  | "number"
  | "select"
  | "multiselect"
  | "date"
  | "checkbox"
  | "url"
  | "image"
  | "formula"
  | "created_time"
  | "last_edited_time"
  | "auto_id";

/** The types offered in the property-type dropdown. */
export const PROPERTY_TYPES: PropertyType[] = [
  "text",
  "number",
  "select",
  "multiselect",
  "date",
  "checkbox",
  "url",
  "image",
  "formula",
  "created_time",
  "last_edited_time",
  "auto_id",
];

/** Named colours for select options (shared palette, see @cortex/icons). */
export { SELECT_COLORS, type SelectColor } from "@cortex/icons/colors";
import type { SelectColor } from "@cortex/icons/colors";

export interface SelectOption {
  id: string;
  name: string;
  color: SelectColor;
}

export interface PropertyDef {
  id: string;
  name: string;
  type: PropertyType;
  /** Available choices for `select` / `multiselect` properties. */
  options?: SelectOption[];
  /** Option pre-filled on new rows (`select` / `multiselect`). */
  defaultOptionId?: string;
  /** Text wrap: the cell auto-grows to show all content instead of clipping. */
  wrap?: boolean;
  /** Optional fixed column width in px (table view). */
  width?: number;
  /** Expression source for `formula` properties. */
  formula?: string;
}

/**
 * A cell value. Stored loosely; interpretation depends on the property type.
 * `select` stores an option id; `multiselect` stores an array of option ids.
 */
export type CellValue = string | number | boolean | string[] | null;

export interface DatabaseRow {
  id: string;
  /** propertyId -> value */
  cells: Record<string, CellValue>;
  createdAt: number;
  /** Bumped on every cell edit (feeds the last-edited-time property). */
  updatedAt?: number;
  /** Sequential number assigned at creation (feeds the auto-id property). */
  seq?: number;
}

export type ViewType = "table" | "gallery" | "timeline" | "kanban" | "calendar" | "chart";

/** The types offered in the "+ view" dropdown. */
export const VIEW_TYPES: ViewType[] = ["table", "gallery", "timeline", "kanban", "calendar", "chart"];

/* ------------------------------- charts ------------------------------ */

export type ChartKind = "bar" | "line" | "multiline" | "pie";

export const CHART_KINDS: ChartKind[] = ["bar", "line", "multiline", "pie"];

/** How y values combine within one x bucket (count ignores yPropId). */
export type ChartAgg = "sum" | "avg" | "min" | "max";

/**
 * Chart settings, shared by the database "chart" view (stored on the view)
 * and the dashboard chart widget (stored in the widget's config).
 */
export interface ChartConfig {
  kind: ChartKind;
  /** Property that buckets rows along the x axis / pie slices. */
  xPropId?: string | null;
  /** Numeric property aggregated per bucket; null/absent = row count. */
  yPropId?: string | null;
  yAgg?: ChartAgg;
  /** Select property that splits a multiline chart into series. */
  seriesPropId?: string | null;
}

/** Footer aggregation for a column (table group-by / totals). */
export type AggOp = "count" | "sum" | "avg" | "min" | "max" | "filled" | "empty";

export interface DatabaseView {
  id: string;
  name: string;
  type: ViewType;
  /** View-owned filters/sort — shared everywhere this view is shown. */
  filters?: FilterCondition[];
  sort?: DbSort | null;
  /** Grouping property (kanban columns / table groups). */
  groupByPropId?: string | null;
  /** Gallery cover behaviour: crop to fill (default) or letterbox to fit. */
  coverFit?: "fit" | "fill";
  /** Date property a calendar view is laid out on. */
  datePropId?: string | null;
  /** Columns this table view hides (the title column can't be hidden). */
  hiddenPropIds?: string[];
  /** propertyId -> aggregation shown in the table footer. */
  aggregations?: Record<string, AggOp>;
  /** Chart settings (chart views only). */
  chart?: ChartConfig;
}

export type FilterOp =
  // text / url
  | "is"
  | "is_not"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  // any type
  | "empty"
  | "not_empty"
  // number
  | "num_eq"
  | "num_neq"
  | "num_gt"
  | "num_lt"
  | "num_gte"
  | "num_lte"
  // select / multiselect
  | "select_is"
  | "select_is_not"
  // checkbox
  | "checked"
  | "unchecked"
  // date
  | "date_on"
  | "date_before"
  | "date_after";

export interface FilterCondition {
  id: string;
  propId: string;
  op: FilterOp;
  /** single value for text/number/date operators */
  value?: string;
  /** chosen option ids for select/multiselect operators */
  values?: string[];
}

export interface DbSort {
  propId: string;
  dir: "asc" | "desc";
}

export interface Database {
  /** Absent/"database" for a real database; folders share the collection. */
  kind?: "database";
  id: string;
  name: string;
  /** First property is always the "title" property and cannot be deleted. */
  properties: PropertyDef[];
  rows: DatabaseRow[];
  views: DatabaseView[];
  activeViewId: string;
  /** Next sequential row number (auto-id property). */
  nextSeq?: number;
  /** Sidebar icon (see ICON_REGISTRY) and its palette colour. */
  icon?: string;
  iconColor?: SelectColor;
  /** Containing folder id (null/absent = top level). */
  folderId?: string | null;
  /** Sort position within its container (top level or a folder). */
  order?: number;
  createdAt: number;
  updatedAt: number;
}


/* --------------------------- simple lists ---------------------------- */

export type { SimpleLayout } from "../shared/types";
import type { SimpleLayout } from "../shared/types";

/** A to-do style list. Its items, sections and labels are loaded separately. */
export interface SimpleList {
  kind: "simple";
  id: string;
  name: string;
  icon?: string;
  iconColor?: SelectColor;
  /** Tick boxes ("checklist") or bullets ("plain"). */
  layout: SimpleLayout;
  /** Show ticked items under each section. */
  showCompleted: boolean;
  folderId?: string | null;
  order?: number;
  createdAt: number;
  updatedAt: number;
}

/* ------------------------------ folders ------------------------------ */

/** A sidebar folder grouping lists (one level; no nesting). */
export interface Folder {
  kind: "folder";
  id: string;
  name: string;
  /** Sort position in the interleaved top-level list. */
  order: number;
  createdAt: number;
}

/** Any list (either type). */
export type AnyList = Database | SimpleList;

/** The lists collection holds lists of both types and folders, keyed by id. */
export type DbItem = AnyList | Folder;

export type DatabaseMap = Record<string, DbItem>;

export function isFolder(item: DbItem | undefined): item is Folder {
  return item?.kind === "folder";
}

/** An advanced (table-style) list. */
export function isDatabase(item: DbItem | undefined): item is Database {
  return item !== undefined && (item.kind === undefined || item.kind === "database");
}

export function isSimple(item: DbItem | undefined): item is SimpleList {
  return item?.kind === "simple";
}

export function isList(item: DbItem | undefined): item is AnyList {
  return item !== undefined && item.kind !== "folder";
}
