import type { IconName } from "@cortex/ui";

/*
 * Starter dashboards. Widgets whose app is off (or missing) are left out when
 * a template is applied; the rest keep their places on a 12 × 8 fit grid.
 */

export interface TemplateWidget {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config?: Record<string, unknown>;
}

export interface DashTemplate {
  id: string;
  name: string;
  description: string;
  icon: IconName;
  widgets: TemplateWidget[];
}

export const TEMPLATES: DashTemplate[] = [
  {
    id: "today",
    name: "Today",
    description: "Greeting, weather, your agenda and what's due.",
    icon: "home",
    widgets: [
      { type: "home.greeting", x: 0, y: 0, w: 8, h: 2 },
      { type: "home.weather", x: 8, y: 0, w: 4, h: 2 },
      { type: "calendar.agenda", x: 0, y: 2, w: 4, h: 6 },
      { type: "lists.today", x: 4, y: 2, w: 4, h: 6 },
      { type: "finance.upcoming", x: 8, y: 2, w: 4, h: 3 },
      { type: "books.reading", x: 8, y: 5, w: 4, h: 3 },
    ],
  },
  {
    id: "money",
    name: "Money",
    description: "Net worth, this month's spending, budgets and bills.",
    icon: "wallet",
    widgets: [
      { type: "finance.balance", x: 0, y: 0, w: 3, h: 2 },
      { type: "finance.spending", x: 3, y: 0, w: 3, h: 2 },
      { type: "finance.networth", x: 6, y: 0, w: 6, h: 2 },
      { type: "finance.trend", x: 0, y: 2, w: 7, h: 3 },
      { type: "finance.budgets", x: 7, y: 2, w: 5, h: 6 },
      { type: "finance.upcoming", x: 0, y: 5, w: 4, h: 3 },
      { type: "finance.recent", x: 4, y: 5, w: 3, h: 3 },
    ],
  },
  {
    id: "media",
    name: "Watching and reading",
    description: "Continue watching, what's next and your books.",
    icon: "film",
    widgets: [
      { type: "watchlist.continue", x: 0, y: 0, w: 8, h: 3 },
      { type: "watchlist.upcoming", x: 8, y: 0, w: 4, h: 3 },
      { type: "watchlist.upnext", x: 0, y: 3, w: 8, h: 3 },
      { type: "books.reading", x: 8, y: 3, w: 4, h: 3 },
      { type: "watchlist.stats", x: 0, y: 6, w: 4, h: 2 },
      { type: "books.goal", x: 4, y: 6, w: 4, h: 2 },
      { type: "home.countdown", x: 8, y: 6, w: 4, h: 2 },
    ],
  },
  {
    id: "kitchen",
    name: "Kitchen",
    description: "Tonight's dinner, the week's plan, a timer.",
    icon: "pot",
    widgets: [
      { type: "recipes.tonight", x: 0, y: 0, w: 6, h: 4 },
      { type: "recipes.week", x: 6, y: 0, w: 6, h: 4 },
      { type: "lists.items", x: 0, y: 4, w: 4, h: 4 },
      { type: "timer", x: 4, y: 4, w: 4, h: 4, config: { mode: "countdown" } },
      { type: "notes.capture", x: 8, y: 4, w: 4, h: 4 },
    ],
  },
  {
    id: "desk",
    name: "Focus",
    description: "Clock, a focus timer, today's tasks and quick notes.",
    icon: "clock",
    widgets: [
      { type: "clock", x: 0, y: 0, w: 4, h: 2 },
      { type: "timer", x: 4, y: 0, w: 4, h: 2, config: { mode: "focus" } },
      { type: "home.quote", x: 8, y: 0, w: 4, h: 2 },
      { type: "lists.today", x: 0, y: 2, w: 6, h: 6 },
      { type: "notes.capture", x: 6, y: 2, w: 6, h: 3 },
      { type: "notes.recent", x: 6, y: 5, w: 6, h: 3 },
    ],
  },
];
