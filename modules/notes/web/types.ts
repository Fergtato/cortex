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
  /** Shown under Favourites in the sidebar. */
  favourite?: boolean;
  /** Offered when making a new page (its content, icon and cover are copied). */
  template?: boolean;
  /** Sidebar folder; only top-level pages (parentId null) use it. */
  folderId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type PageMap = Record<string, Page>;

/** A sidebar folder grouping top-level pages (one level; not a page itself). */
export interface Folder {
  id: string;
  name: string;
  order: number;
  createdAt: number;
}

export type FolderMap = Record<string, Folder>;

/** Named colours (shared palette, see @cortex/icons). */
export { SELECT_COLORS, type SelectColor } from "@cortex/icons/colors";
import type { SelectColor } from "@cortex/icons/colors";
