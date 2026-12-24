/* Pure helpers for a capture's text. */

/** Trimmed, non-empty lines. */
export const lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** The first http(s) link and the rest of the text around it. Trailing punctuation stays out of the link. */
export function firstLink(text: string): { url: string; rest: string } | null {
  const m = /https?:\/\/[^\s<>"']+/i.exec(text);
  if (!m) return null;
  const url = m[0].replace(/[.,;:!?)\]}]+$/, "");
  const rest = (text.slice(0, m.index) + text.slice(m.index + url.length)).replace(/\s+/g, " ").trim();
  return { url, rest };
}

export function firstLine(text: string, max = 60): string {
  const l = lines(text)[0] ?? "";
  return l.length > max ? `${l.slice(0, max - 1)}…` : l;
}

/** A new Notes page from a capture: the first line is the title, the rest the body. */
export function newPageFrom(text: string): { title: string; body: string[] } {
  const [first = "", ...body] = lines(text);
  return { title: first.slice(0, 200), body };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Each line as a paragraph, escaped. */
export const paragraphsHtml = (ls: string[]): string => ls.map((l) => `<p>${esc(l)}</p>`).join("");
