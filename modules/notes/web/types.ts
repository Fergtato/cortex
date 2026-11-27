export interface Page {
  id: string;
  title: string;
  /** Tiptap HTML content for the page body. */
  content: string;
  /** null for top-level projects, otherwise the parent page id. */
  parentId: string | null;
  /** Optional icon name (see ICON_REGISTRY) shown before the title. */
  icon?: string;
  /** Palette colour for the icon; unset renders in the text colour. */
  iconColor?: SelectColor;
  /** Optional cover image (data URL, or `cortex-file:` Storage ref) shown above the title. */
  cover?: string;
  /** Sort position among siblings (same parentId). Lower shows first. */
  order?: number;
  /** Use the full width of the canvas instead of the reading column. */
  fullWidth?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type PageMap = Record<string, Page>;

/** Named colours (shared palette, see @cortex/icons). */
export { SELECT_COLORS, type SelectColor } from "@cortex/icons/colors";
import type { SelectColor } from "@cortex/icons/colors";
