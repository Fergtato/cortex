/*
 * Outfits: the clothes you own (items), the outfits you make from them, the
 * days you wore something (wears), what you plan to wear (plans) and trips
 * with a packing list. Wear counts, last worn and cost per wear are derived
 * from the wear log, never stored.
 */

export const CATEGORIES = [
  { id: "tops", label: "Tops", one: "Top" },
  { id: "knitwear", label: "Knitwear", one: "Knit" },
  { id: "bottoms", label: "Trousers and shorts", one: "Bottoms" },
  { id: "skirts", label: "Skirts", one: "Skirt" },
  { id: "dresses", label: "Dresses and jumpsuits", one: "Dress" },
  { id: "outerwear", label: "Coats and jackets", one: "Outerwear" },
  { id: "suits", label: "Suits and tailoring", one: "Tailoring" },
  { id: "activewear", label: "Activewear", one: "Activewear" },
  { id: "swimwear", label: "Swimwear", one: "Swimwear" },
  { id: "loungewear", label: "Sleep and lounge", one: "Loungewear" },
  { id: "underwear", label: "Underwear and socks", one: "Underwear" },
  { id: "shoes", label: "Shoes", one: "Shoes" },
  { id: "bags", label: "Bags", one: "Bag" },
  { id: "accessories", label: "Accessories", one: "Accessory" },
  { id: "jewellery", label: "Jewellery and watches", one: "Jewellery" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as [CategoryId, ...CategoryId[]];
export const categoryLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label ?? "Other";

/** Named colours with a swatch. "multi" draws as a gradient. */
export const COLOURS = [
  { id: "black", label: "Black", hex: "#1c1c1c" },
  { id: "white", label: "White", hex: "#f4f4f0" },
  { id: "grey", label: "Grey", hex: "#8f9092" },
  { id: "navy", label: "Navy", hex: "#1f2a48" },
  { id: "blue", label: "Blue", hex: "#3b6fb8" },
  { id: "light-blue", label: "Light blue", hex: "#a5c8e8" },
  { id: "green", label: "Green", hex: "#3d7c4d" },
  { id: "olive", label: "Olive", hex: "#6c6b3b" },
  { id: "brown", label: "Brown", hex: "#6f4a30" },
  { id: "tan", label: "Tan", hex: "#b88a5a" },
  { id: "beige", label: "Beige", hex: "#d9c6a3" },
  { id: "cream", label: "Cream", hex: "#efe7d2" },
  { id: "red", label: "Red", hex: "#b4312c" },
  { id: "burgundy", label: "Burgundy", hex: "#6b1f2c" },
  { id: "pink", label: "Pink", hex: "#e9a7b8" },
  { id: "purple", label: "Purple", hex: "#6e4d9c" },
  { id: "yellow", label: "Yellow", hex: "#e5c23b" },
  { id: "orange", label: "Orange", hex: "#e07b2f" },
  { id: "gold", label: "Gold", hex: "#c8a24c" },
  { id: "silver", label: "Silver", hex: "#c2c3c5" },
  { id: "multi", label: "Multicolour", hex: "" },
] as const;
export type ColourId = (typeof COLOURS)[number]["id"];
export const COLOUR_IDS = COLOURS.map((c) => c.id) as [ColourId, ...ColourId[]];

export const SEASONS = [
  { id: "spring", label: "Spring" },
  { id: "summer", label: "Summer" },
  { id: "autumn", label: "Autumn" },
  { id: "winter", label: "Winter" },
] as const;
export type Season = (typeof SEASONS)[number]["id"];
export const SEASON_IDS = SEASONS.map((s) => s.id) as [Season, ...Season[]];

/** Suggested outfit tags; any tag can be typed. */
export const SUGGESTED_TAGS = ["casual", "smart", "fancy", "date", "work", "party", "wedding", "holiday", "travel", "gym", "outdoors", "lounge"];

export const STATUSES = ["owned", "wishlist", "archived"] as const;
export type ItemStatus = (typeof STATUSES)[number];
export const ARCHIVE_REASONS = [
  { id: "sold", label: "Sold" },
  { id: "donated", label: "Donated" },
  { id: "gifted", label: "Given away" },
  { id: "worn-out", label: "Worn out" },
  { id: "lost", label: "Lost" },
] as const;
export type ArchiveReason = (typeof ARCHIVE_REASONS)[number]["id"];

export const LAUNDRY = [
  { id: "clean", label: "Clean" },
  { id: "laundry", label: "In the wash" },
  { id: "dry-cleaning", label: "At the dry cleaner" },
] as const;
export type Laundry = (typeof LAUNDRY)[number]["id"];

export interface ItemData {
  name: string;
  category: CategoryId;
  /** Free text within the category: "T-shirt", "Chelsea boots". */
  kind: string;
  brand: string;
  size: string;
  colours: ColourId[];
  /** Free text, e.g. "100% merino wool". */
  materials: string;
  /** `cortex-file:` ref or "". */
  photo: string;
  /** YYYY-MM-DD or "". */
  purchaseDate: string;
  /** Minor units (cents), or null. */
  price: number | null;
  currency: string;
  store: string;
  /** Product page (and, on the wishlist, where to buy it). */
  link: string;
  seasons: Season[];
  tags: string[];
  care: string;
  notes: string;
  status: ItemStatus;
  archivedReason: ArchiveReason | "";
  /** YYYY-MM-DD or "". */
  archivedAt: string;
  laundry: Laundry;
}

export interface Item extends ItemData {
  id: string;
  favourite: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OutfitData {
  name: string;
  itemIds: string[];
  /** Your photo of the outfit (`cortex-file:` ref) or "": then it shows its items. */
  photo: string;
  tags: string[];
  seasons: Season[];
  notes: string;
}

export interface Outfit extends OutfitData {
  id: string;
  favourite: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A day something was worn. An outfit's wear keeps the items it had then. */
export interface Wear {
  id: string;
  date: string;
  outfitId: string | null;
  itemIds: string[];
  note: string;
}

/** Something you plan to wear on a day; "Wore it" turns it into a wear. */
export interface Plan {
  id: string;
  date: string;
  outfitId: string | null;
  note: string;
}

export interface Trip {
  id: string;
  name: string;
  start: string;
  end: string;
  outfitIds: string[];
  /** Extra items besides the outfits' (a swimsuit, a charger-less list of clothes). */
  itemIds: string[];
  /** Items already in the case. */
  packed: string[];
  notes: string;
}

export interface Wardrobe {
  items: Item[];
  outfits: Outfit[];
  wears: Wear[];
  plans: Plan[];
  trips: Trip[];
}

export const blankItem = (over: Partial<ItemData> = {}): ItemData => ({
  name: "",
  category: "tops",
  kind: "",
  brand: "",
  size: "",
  colours: [],
  materials: "",
  photo: "",
  purchaseDate: "",
  price: null,
  currency: "EUR",
  store: "",
  link: "",
  seasons: [],
  tags: [],
  care: "",
  notes: "",
  status: "owned",
  archivedReason: "",
  archivedAt: "",
  laundry: "clean",
  ...over,
});

export const blankOutfit = (over: Partial<OutfitData> = {}): OutfitData => ({ name: "", itemIds: [], photo: "", tags: [], seasons: [], notes: "", ...over });

/** Days between two YYYY-MM-DD dates (b − a). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Every day from start to end inclusive (at most 60). */
export function daysOf(start: string, end: string): string[] {
  const out: string[] = [];
  const [y, m, d] = start.split("-").map(Number);
  const n = Math.min(60, Math.max(0, daysBetween(start, end)));
  for (let i = 0; i <= n; i++) {
    const t = new Date(Date.UTC(y, m - 1, d + i));
    out.push(t.toISOString().slice(0, 10));
  }
  return out;
}

export interface WearStats {
  count: number;
  last: string | null;
}

/** Wear counts and last-worn days per item and per outfit, from the wear log. */
export function wearStats(wears: Wear[]): { items: Map<string, WearStats>; outfits: Map<string, WearStats> } {
  const items = new Map<string, WearStats>();
  const outfits = new Map<string, WearStats>();
  const bump = (m: Map<string, WearStats>, id: string, date: string) => {
    const s = m.get(id) ?? { count: 0, last: null };
    s.count++;
    if (!s.last || date > s.last) s.last = date;
    m.set(id, s);
  };
  for (const w of wears) {
    for (const id of new Set(w.itemIds)) bump(items, id, w.date);
    if (w.outfitId) bump(outfits, w.outfitId, w.date);
  }
  return { items, outfits };
}

/** Everything a trip needs packed: its outfits' items plus extras, without duplicates. */
export function packingList(trip: Trip, outfits: Outfit[]): string[] {
  const byId = new Map(outfits.map((o) => [o.id, o]));
  const ids = [...trip.outfitIds.flatMap((id) => byId.get(id)?.itemIds ?? []), ...trip.itemIds];
  return [...new Set(ids)];
}
