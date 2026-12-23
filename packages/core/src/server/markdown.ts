/*
 * Markdown ⇄ Notes HTML for the API. Small on purpose: headings, paragraphs,
 * bullet, numbered and task lists, quotes, code, bold, italic and web links.
 * Everything else in markdown is text: HTML is escaped, never passed through,
 * images become their alt text and links need http(s) or mailto. Reading
 * goes the other way, and anything the API can't write (embeds, mentions,
 * colours) reads as its text or a placeholder.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(md: string): string {
  const codes: string[] = [];
  let s = esc(md).replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(c);
    return `\u0001${codes.length - 1}\u0001`;
  });
  s = s.replace(/!\[([^\]]*)\]\([^)\s]*\)/g, (_m, alt: string) => alt);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => (/^(https?:\/\/|mailto:)[^"'<>\s]*$/i.test(url) ? `<a href="${url}">${text}</a>` : text));
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>");
  return s.replace(/\u0001(\d+)\u0001/g, (_m, i: string) => `<code>${codes[Number(i)]}</code>`);
}

type ListKind = "ul" | "ol" | "task";

export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let list: { kind: ListKind; items: string[] } | null = null;
  let quote: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    if (list.kind === "task") out.push(`<ul data-type="taskList">${list.items.join("")}</ul>`);
    else out.push(`<${list.kind}>${list.items.join("")}</${list.kind}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${quote.map((q) => `<p>${inline(q)}</p>`).join("")}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };
  const addItem = (kind: ListKind, html: string) => {
    flushPara();
    flushQuote();
    if (list && list.kind !== kind) flushList();
    list ??= { kind, items: [] };
    list.items.push(html);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      flushAll();
      const code: string[] = [];
      while (++i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flushAll();
      out.push(`<h${h[1].length}>${inline(h[2].trim())}</h${h[1].length}>`);
      continue;
    }
    const task = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (task) {
      addItem("task", `<li data-type="taskItem" data-checked="${task[1] !== " "}"><p>${inline(task[2])}</p></li>`);
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      addItem("ul", `<li><p>${inline(bullet[1])}</p></li>`);
      continue;
    }
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (num) {
      addItem("ol", `<li><p>${inline(num[1])}</p></li>`);
      continue;
    }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) {
      flushPara();
      flushList();
      quote.push(q[1]);
      continue;
    }
    flushList();
    flushQuote();
    para.push(line.trim());
  }
  flushAll();
  return out.join("");
}

// ---- HTML → markdown ----

type HNode = { tag: string; attrs: string; children: HNode[] } | string;

const VOID = new Set(["br", "img", "hr", "input", "source", "col", "wbr", "meta", "link"]);
const EMBED = new Set(["iframe", "video", "audio", "embed", "object", "svg", "canvas"]);

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_m, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    if (k === "nbsp") return " ";
    const code = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });
}

function parse(html: string): HNode[] {
  const root: { tag: string; attrs: string; children: HNode[] } = { tag: "#root", attrs: "", children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[0].startsWith("<!--")) continue;
    if (m[3] !== undefined || m[0] === "<") {
      top.children.push(m[3] ?? "<");
      continue;
    }
    const tag = m[1].toLowerCase();
    if (m[0].startsWith("</")) {
      const at = stack.map((n) => n.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const node = { tag, attrs: m[2] ?? "", children: [] as HNode[] };
    top.children.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(node.attrs)) stack.push(node);
  }
  return root.children;
}

const attr = (attrs: string, name: string) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attrs);
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? "") : null;
};

function inlineMd(nodes: HNode[], plain: boolean): string {
  let s = "";
  for (const n of nodes) {
    if (typeof n === "string") {
      s += decode(n).replace(/\s+/g, " ");
      continue;
    }
    const inner = () => inlineMd(n.children, plain);
    switch (n.tag) {
      case "br":
        s += "\n";
        break;
      case "strong":
      case "b":
        s += plain ? inner() : `**${inner()}**`;
        break;
      case "em":
      case "i":
        s += plain ? inner() : `*${inner()}*`;
        break;
      case "code":
        s += plain ? inner() : `\`${textOf(n.children)}\``;
        break;
      case "a": {
        const href = attr(n.attrs, "href");
        const text = inner();
        s += !plain && href && /^(https?:\/\/|mailto:)/i.test(href) ? `[${text}](${href})` : text;
        break;
      }
      case "img":
        s += "[image]";
        break;
      case "input":
        break;
      default:
        s += EMBED.has(n.tag) ? "[embed]" : inner();
    }
  }
  return s;
}

const textOf = (nodes: HNode[]): string => nodes.map((n) => (typeof n === "string" ? decode(n) : n.tag === "br" ? "\n" : textOf(n.children))).join("");

const BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "div", "section", "article", "table", "tr", "img", "hr", "figure", ...EMBED]);

function blocks(nodes: HNode[], plain: boolean): string[] {
  const out: string[] = [];
  let run: HNode[] = [];
  const flush = () => {
    const t = inlineMd(run, plain).trim();
    if (t) out.push(t);
    run = [];
  };
  for (const n of nodes) {
    if (typeof n === "string" || !BLOCK.has(n.tag)) {
      run.push(n);
      continue;
    }
    flush();
    const dataType = attr(n.attrs, "data-type");
    if (/^h[1-6]$/.test(n.tag)) {
      const t = inlineMd(n.children, plain).trim();
      if (t) out.push(plain ? t : `${"#".repeat(Math.min(3, Number(n.tag[1])))} ${t}`);
    } else if (n.tag === "p") {
      const t = inlineMd(n.children, plain).trim();
      if (t) out.push(t);
    } else if (n.tag === "ul" || n.tag === "ol") {
      const items = n.children.filter((c): c is Exclude<HNode, string> => typeof c !== "string" && c.tag === "li");
      const lines = items.map((li, i) => {
        const text = blocks(li.children, plain).join(" ").replace(/\n/g, " ").trim();
        if (dataType === "taskList" || attr(li.attrs, "data-type") === "taskItem") return `- [${attr(li.attrs, "data-checked") === "true" ? "x" : " "}] ${text}`;
        return n.tag === "ol" ? `${i + 1}. ${text}` : `- ${text}`;
      });
      if (lines.length) out.push(lines.join("\n"));
    } else if (n.tag === "blockquote") {
      const inner = blocks(n.children, plain);
      if (inner.length) out.push(inner.map((b) => b.split("\n").map((l) => (plain ? l : `> ${l}`)).join("\n")).join("\n"));
    } else if (n.tag === "pre") {
      const t = textOf(n.children).replace(/\n$/, "");
      out.push(plain ? t : "```\n" + t + "\n```");
    } else if (n.tag === "img") {
      out.push("[image]");
    } else if (n.tag === "hr") {
      out.push(plain ? "" : "---");
    } else if (EMBED.has(n.tag) || (dataType && /embed|video|database|bookmark|canvas/i.test(dataType))) {
      out.push("[embed]");
    } else {
      out.push(...blocks(n.children, plain));
    }
  }
  flush();
  return out.filter(Boolean);
}

/** Notes HTML as markdown (or plain text with `plain`). */
export function htmlToMarkdown(html: string, opts: { plain?: boolean } = {}): string {
  return blocks(parse(html ?? ""), !!opts.plain).join("\n\n");
}
