import type { SimpleLayout } from "./types";

/** Starter simple lists. Icons are names from the shared catalogue (@cortex/icons). */
export interface ListTemplate {
  id: string;
  name: string;
  hint: string;
  icon: string;
  layout: SimpleLayout;
  sections: { name: string; icon: string }[];
}

export const TEMPLATES: ListTemplate[] = [
  {
    id: "todo",
    name: "To-do",
    hint: "Tasks with dates and priorities",
    icon: "list-todo",
    layout: "checklist",
    sections: [],
  },
  {
    id: "shopping",
    name: "Shopping",
    hint: "Grouped by aisle",
    icon: "shopping-cart",
    layout: "checklist",
    sections: [
      { name: "Fruit and veg", icon: "carrot" },
      { name: "Bakery", icon: "croissant" },
      { name: "Meat and fish", icon: "fish" },
      { name: "Dairy and eggs", icon: "milk" },
      { name: "Cupboard", icon: "wheat" },
      { name: "Frozen", icon: "snowflake" },
      { name: "Drinks", icon: "cup-soda" },
      { name: "Household", icon: "spray-can" },
    ],
  },
  {
    id: "packing",
    name: "Packing",
    hint: "Untick and reuse for every trip",
    icon: "luggage",
    layout: "checklist",
    sections: [
      { name: "Documents", icon: "file-text" },
      { name: "Clothes", icon: "shirt" },
      { name: "Toiletries", icon: "bath" },
      { name: "Electronics", icon: "plug" },
      { name: "Health", icon: "pill" },
    ],
  },
  {
    id: "wishlist",
    name: "Wishlist",
    hint: "Things to buy or be given, no tick boxes",
    icon: "gift",
    layout: "plain",
    sections: [
      { name: "Want", icon: "heart" },
      { name: "Gift ideas", icon: "gift" },
    ],
  },
];
