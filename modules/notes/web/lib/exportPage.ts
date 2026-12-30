import type { Page } from "../types";

/* A page as a file. The converter is only loaded when something is exported. */

const title = (p: Page) => p.title || "Untitled";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function pageMarkdown(p: Page, level = 1): Promise<string> {
  const { htmlToMarkdown } = await import("@cortex/core/markdown");
  return `${"#".repeat(level)} ${title(p)}\n\n${htmlToMarkdown(p.content ?? "").trim()}\n`;
}

const dataUrl = (b: Blob) =>
  new Promise<string>((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => bad(r.error);
    r.readAsDataURL(b);
  });

/** One HTML file that opens anywhere, with the page's uploaded pictures inside it. */
export async function pageHtml(p: Page): Promise<string> {
  const doc = new DOMParser().parseFromString(p.content ?? "", "text/html");
  for (const el of doc.querySelectorAll("script, style, iframe, object, embed, form")) el.remove();
  for (const el of doc.querySelectorAll("*")) for (const a of [...el.attributes]) if (/^on/i.test(a.name) || (/^(href|src)$/i.test(a.name) && /^\s*(javascript|data):/i.test(a.value))) el.removeAttribute(a.name);
  await Promise.all(
    [...doc.querySelectorAll("img")].map(async (img) => {
      const ref = img.getAttribute("data-src") ?? img.getAttribute("src") ?? "";
      const id = /^cortex-file:([\w-]+)$/.exec(ref)?.[1];
      try {
        if (id) img.src = await dataUrl(await (await fetch(`/api/files/${id}`)).blob());
        else if (/^https:/.test(ref)) img.src = ref;
        else img.remove();
      } catch {
        img.remove();
      }
      img.removeAttribute("data-src");
    }),
  );
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title(p))}</title>\n<style>body{max-width:720px;margin:48px auto;padding:0 20px;font:16px/1.6 system-ui,sans-serif;color:#1a1a1a}img{max-width:100%;height:auto}pre{overflow:auto;padding:12px;background:#f4f4f4}blockquote{margin-left:0;padding-left:16px;border-left:3px solid #ccc}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 10px}</style></head>\n<body><h1>${esc(title(p))}</h1>\n${doc.body.innerHTML}\n</body></html>\n`;
}
