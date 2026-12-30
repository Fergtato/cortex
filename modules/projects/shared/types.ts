/*
 * Projects: shared shapes for the server and the web. A project keeps its
 * queryable fields as columns and the rest in one JSON `data` column. Its
 * lists, pages and board belong to Lists, Notes and
 * Canvas; a project only holds their ids.
 */

export const STAGES = [
  { id: "idea", label: "Idea", icon: "sparkle" },
  { id: "planning", label: "Planning", icon: "pencil" },
  { id: "development", label: "Development", icon: "bolt" },
  { id: "deployed", label: "Deployed", icon: "check" },
] as const;
export type Stage = (typeof STAGES)[number]["id"];
export const STAGE_IDS = STAGES.map((s) => s.id) as [Stage, ...Stage[]];
export const stageLabel = (id: string) => STAGES.find((s) => s.id === id)?.label ?? id;

/** The Lists label colours (`--sel-<name>`), so categories match the rest of Cortex. */
export const COLOURS = ["gray", "red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"] as const;
export type Colour = (typeof COLOURS)[number];

export const REF_KINDS = ["link", "image", "video", "bookmark"] as const;
export type RefKind = (typeof REF_KINDS)[number];

/** Something a project draws on: a web page, a picture, a video, or a bookmark from Bookmarks. */
export interface Ref {
  id: string;
  kind: RefKind;
  /** http(s) link; for an uploaded image, empty. */
  url: string;
  title: string;
  /** `cortex-file:` ref or https picture; empty when there is none. */
  image: string;
  /** Set for kind "bookmark". */
  bookmarkId: string;
}

export interface ProjectData {
  description: string;
  /** `cortex-file:` ref or an https picture link; empty for none. */
  hero: string;
  tags: string[];
  /** Lists list ids, in the order shown. */
  listIds: string[];
  /** Canvas board id; empty for none. */
  boardId: string;
  /** Notes page ids, in the order shown. */
  pageIds: string[];
  refs: Ref[];
}

export interface Project extends ProjectData {
  id: string;
  name: string;
  stage: Stage;
  categoryId: string | null;
  /** `YYYY-MM-DD`, or null for no deadline. */
  deadline: string | null;
  /** Order inside a stage column on the board view. */
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  colour: Colour;
  position: number;
}

export interface ProjectsState {
  projects: Project[];
  categories: Category[];
}

export const blankProject = (): ProjectData => ({ description: "", hero: "", tags: [], listIds: [], boardId: "", pageIds: [], refs: [] });

/** What other apps' sidebars see through the `projects.groups` share. */
export interface ProjectGroup {
  id: string;
  name: string;
  colour: string;
  listIds: string[];
  pageIds: string[];
  boardIds: string[];
}

/** Project data as stored. Projects once had exactly a to-do and a shopping list, each in its own field. */
export function readData(stored: Partial<ProjectData> & { todoListId?: string; shoppingListId?: string }): ProjectData {
  const { todoListId, shoppingListId, ...rest } = stored;
  return { ...blankProject(), ...rest, listIds: rest.listIds ?? [todoListId, shoppingListId].filter((x): x is string => !!x) };
}

/** A YouTube watch/short/embed link's video id, for a thumbnail. */
export function youtubeId(url: string): string | null {
  const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(url);
  return m ? m[1] : null;
}

/** Bare host without www, or "" for a bad link. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
