/** One thing waiting in the inbox. */
export interface Capture {
  id: string;
  text: string;
  /** Where it came from: the app, or a token (an iPhone Shortcut, an agent). */
  source: "app" | "api";
  createdAt: string;
  updatedAt: string;
}

export const MAX_TEXT = 20_000;
