import { lazy, type ComponentType } from "react";
import type { WidgetDef, WidgetProps } from "@cortex/core";

/*
 * Widgets Lists contributes to Home. Components are lazy: they pull in the
 * advanced-list views and styles, which a dashboard without these widgets
 * never needs. Type ids match Cortex v0 so imported dashboards resolve.
 */
type Loaded = typeof import("./load");
const chunk = () => import("./load");
const L = (name: keyof Loaded) =>
  lazy(() => chunk().then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

export const LISTS_WIDGETS: WidgetDef[] = [
  {
    type: "db-view",
    label: "List view",
    description: "A table, board or gallery view of a table-style list.",
    keywords: ["table","board","gallery","database"],
    minSize: { w: 3, h: 2 },
    preview: "grid",
    icon: "grid",
    defaultSize: { w: 6, h: 4 },
    defaultConfig: { databaseId: "", viewId: "" },
    Component: L("DbViewWidget"),
    ConfigForm: L("DbViewConfigForm"),
  },
  {
    type: "list",
    label: "Checklist",
    description: "Tick off rows of a table-style list, or a quick checklist of its own.",
    keywords: ["todo","checkbox","tasks"],
    minSize: { w: 2, h: 2 },
    preview: "list",
    icon: "check",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: { source: "basic", title: "", items: [], databaseId: "", viewId: "", checkPropId: "" },
    Component: L("ListWidget"),
    ConfigForm: L("ListConfigForm"),
  },
  // v0 legacy: merged into "list" (source: database); existing widgets still render.
  {
    type: "db-list",
    label: "Checklist",
    icon: "check",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: { databaseId: "", viewId: "", checkPropId: "" },
    Component: L("ListWidget"),
    ConfigForm: L("ListConfigForm"),
    hidden: true,
  },
  {
    type: "metric",
    label: "Metric",
    description: "A count, sum or average over a table-style list.",
    keywords: ["number","count","sum","kpi"],
    minSize: { w: 2, h: 1 },
    preview: "stat",
    icon: "arrow-up",
    defaultSize: { w: 3, h: 2 },
    defaultConfig: { databaseId: "", viewId: "", propId: "", op: "count", label: "" },
    Component: L("MetricWidget"),
    ConfigForm: L("MetricConfigForm"),
  },
  {
    type: "habit",
    label: "Habit tracker",
    description: "A grid of days lit by the rows dated on each, like a contribution graph.",
    keywords: ["streak","heatmap","daily","tracker"],
    minSize: { w: 2, h: 2 },
    preview: "grid",
    icon: "calendar",
    defaultSize: { w: 4, h: 3 },
    defaultConfig: { databaseId: "", datePropId: "", viewId: "", weeks: 16, label: "" },
    Component: L("HabitWidget"),
    ConfigForm: L("HabitConfigForm"),
  },
  {
    type: "chart",
    label: "Chart",
    description: "Bars, lines or a pie from a table-style list.",
    keywords: ["graph","bar","line","pie"],
    minSize: { w: 3, h: 2 },
    preview: "chart",
    icon: "arrow-up-right",
    defaultSize: { w: 6, h: 3 },
    defaultConfig: { databaseId: "", viewId: "", kind: "bar", xPropId: "", yPropId: "", yAgg: "sum", seriesPropId: "", label: "" },
    Component: L("ChartWidget"),
    ConfigForm: L("ChartConfigForm"),
  },
  {
    type: "form",
    label: "Form",
    description: "Add rows to a table-style list from the dashboard.",
    keywords: ["input","add","capture"],
    minSize: { w: 2, h: 2 },
    preview: "text",
    icon: "inbox",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: { databaseId: "", fields: [], title: "", submitLabel: "" },
    Component: L("FormWidget"),
    ConfigForm: L("FormConfigForm"),
  },
  {
    type: "button",
    label: "Action button",
    description: "One click to add a row, tick something off or switch views.",
    keywords: ["shortcut","action","quick"],
    minSize: { w: 1, h: 1 },
    preview: "stat",
    icon: "plus",
    defaultSize: { w: 2, h: 1 },
    defaultConfig: {
      label: "Button",
      icon: "",
      appearance: "icon-text",
      action: "none",
      targetWidgetId: "",
      showStatus: false,
      databaseId: "",
      defaults: [],
      swapAId: "",
      swapBId: "",
    },
    Component: L("ActionButtonWidget"),
    ConfigForm: L("ActionButtonConfigForm"),
  },
];
