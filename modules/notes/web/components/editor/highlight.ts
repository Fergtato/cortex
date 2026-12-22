import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/*
 * A small syntax highlighter for code blocks: one scanner, per-language word
 * lists. It marks comments, strings, numbers, keywords, literals, types,
 * functions and (for markup) tags and attributes, which is what makes code
 * readable; it doesn't parse. Tokens become ProseMirror decorations, so the
 * stored HTML stays plain `<pre><code>`.
 */

export const LANGUAGES: { id: string; label: string }[] = [
  { id: "", label: "Plain text" },
  { id: "bash", label: "Bash" },
  { id: "c", label: "C" },
  { id: "cpp", label: "C++" },
  { id: "csharp", label: "C#" },
  { id: "css", label: "CSS" },
  { id: "go", label: "Go" },
  { id: "html", label: "HTML" },
  { id: "java", label: "Java" },
  { id: "javascript", label: "JavaScript" },
  { id: "json", label: "JSON" },
  { id: "kotlin", label: "Kotlin" },
  { id: "markdown", label: "Markdown" },
  { id: "php", label: "PHP" },
  { id: "python", label: "Python" },
  { id: "ruby", label: "Ruby" },
  { id: "rust", label: "Rust" },
  { id: "sql", label: "SQL" },
  { id: "swift", label: "Swift" },
  { id: "typescript", label: "TypeScript" },
  { id: "xml", label: "XML" },
  { id: "yaml", label: "YAML" },
];

const ALIASES: Record<string, string> = { js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", py: "python", sh: "bash", shell: "bash", zsh: "bash", yml: "yaml", rb: "ruby", rs: "rust", "c++": "cpp", cs: "csharp", md: "markdown", htm: "html", svg: "xml", kt: "kotlin", golang: "go", postgres: "sql", mysql: "sql", sqlite: "sql" };
export const normalizeLanguage = (l: string | null | undefined) => {
  const k = (l ?? "").toLowerCase().trim();
  const id = ALIASES[k] ?? k;
  return LANGUAGES.some((x) => x.id === id) ? id : "";
};

interface Lang {
  kw: string;
  lit?: string;
  builtin?: string;
  line?: string[];
  block?: [string, string][];
  quotes?: string[];
  /** Capitalised words are types. */
  caps?: boolean;
  /** `@word` decorators / annotations. */
  at?: boolean;
  /** `$var` variables (shell, PHP). */
  dollar?: boolean;
  ci?: boolean;
}

const C_LIKE = "if else for while do switch case default break continue return goto sizeof typedef struct union enum static const extern volatile register inline void";
const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const LANGS: Record<string, Lang> = {
  javascript: { kw: "var let const function return if else for while do switch case default break continue new delete typeof instanceof in of class extends super this import export from as async await yield try catch finally throw void with static get set", lit: "true false null undefined NaN Infinity", builtin: "console window document Math JSON Object Array String Number Promise Map Set Date Error RegExp Symbol", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'", "`"], caps: true },
  typescript: { kw: "var let const function return if else for while do switch case default break continue new delete typeof instanceof in of class extends super this import export from as async await yield try catch finally throw void static get set interface type enum implements namespace declare abstract private protected public readonly keyof infer is satisfies", lit: "true false null undefined NaN Infinity", builtin: "string number boolean any unknown never object console Math JSON Object Array Promise Record Partial", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'", "`"], caps: true, at: true },
  python: { kw: "def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield global nonlocal assert del async await match case", lit: "True False None", builtin: "print len range str int float list dict set tuple open self cls super isinstance enumerate zip map filter", line: ["#"], quotes: ['"""', "'''", '"', "'"], caps: true, at: true },
  bash: { kw: "if then else elif fi for while until do done case esac in function return local export readonly declare unset shift exit source alias", lit: "true false", builtin: "echo cd ls cat grep sed awk printf read test mkdir rm cp mv chmod chown curl git npm sudo", line: ["#"], quotes: ['"', "'"], dollar: true },
  c: { kw: C_LIKE, lit: "NULL true false", builtin: "int char float double long short unsigned signed bool size_t printf malloc free", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'"] },
  cpp: { kw: `${C_LIKE} class public private protected virtual override template typename namespace using new delete this try catch throw operator friend constexpr auto nullptr`, lit: "true false nullptr", builtin: "int char float double long bool std string vector map cout cin endl", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'"], caps: true },
  csharp: { kw: "using namespace class struct interface enum public private protected internal static readonly const void return if else for foreach while do switch case default break continue new this base try catch finally throw var async await get set override virtual abstract sealed is as in out ref", lit: "true false null", builtin: "int string bool double float decimal object Console Task List", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'"], caps: true, at: false },
  java: { kw: "package import class interface enum extends implements public private protected static final abstract void return if else for while do switch case default break continue new this super try catch finally throw throws synchronized var instanceof", lit: "true false null", builtin: "int long double float boolean char byte short String System List Map", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'"], caps: true, at: true },
  kotlin: { kw: "package import class interface object fun val var return if else when for while do break continue is in as try catch finally throw data sealed open override private public internal protected suspend companion", lit: "true false null", builtin: "Int String Boolean Double List Map println", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'"], caps: true, at: true },
  go: { kw: "package import func return if else for range switch case default break continue go defer select chan map struct interface type var const fallthrough goto", lit: "true false nil iota", builtin: "int int64 string bool byte rune error float64 make len cap append new panic fmt", line: ["//"], block: [["/*", "*/"]], quotes: ['"', "'", "`"], caps: true },
  rust: { kw: "fn let mut const static if else match for while loop in return break continue struct enum impl trait pub use mod crate self super where as move ref async await dyn unsafe type", lit: "true false None Some Ok Err", builtin: "i32 i64 u8 u32 u64 usize f64 bool str String Vec Option Result Box println", line: ["//"], block: [["/*", "*/"]], quotes: ['"'], caps: true },
  swift: { kw: "func let var return if else guard for in while repeat switch case default break continue struct class enum protocol extension import init self super throw throws try catch do as is public private internal static", lit: "true false nil", builtin: "Int String Bool Double Array Dictionary print", line: ["//"], block: [["/*", "*/"]], quotes: ['"'], caps: true, at: true },
  php: { kw: "function return if else elseif for foreach while do switch case default break continue new class interface extends implements public private protected static echo use namespace try catch finally throw as fn match", lit: "true false null", builtin: "array isset empty count strlen", line: ["//", "#"], block: [["/*", "*/"]], quotes: ['"', "'"], dollar: true, caps: true },
  ruby: { kw: "def class module return if elsif else unless case when while until for in do end begin rescue ensure raise yield self super require include attr_accessor lambda", lit: "true false nil", builtin: "puts print p", line: ["#"], quotes: ['"', "'"], caps: true },
  sql: { kw: "select from where and or not insert into values update set delete create table alter drop index view join left right inner outer full on as group by order having limit offset union all distinct case when then else end primary key foreign references default unique with returning exists between like in is", lit: "null true false", builtin: "count sum avg min max coalesce integer text varchar bigint real date timestamp", line: ["--"], block: [["/*", "*/"]], quotes: ["'", '"'], ci: true },
  css: { kw: "", line: [], block: [["/*", "*/"]], quotes: ['"', "'"] },
  json: { kw: "", lit: "true false null", quotes: ['"'] },
  yaml: { kw: "", lit: "true false null yes no on off", line: ["#"], quotes: ['"', "'"] },
};

export type Tok = [from: number, to: number, cls: string];

const IDENT = /[A-Za-z_][\w$]*/y;
const NUM = /(?:0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[a-zA-Z%]*/y;

function scanGeneric(text: string, L: Lang): Tok[] {
  const out: Tok[] = [];
  const kw = words(L.kw);
  const lit = words(L.lit ?? "");
  const builtin = words(L.builtin ?? "");
  const lower = (w: string) => (L.ci ? w.toLowerCase() : w);
  let i = 0;
  const n = text.length;
  outer: while (i < n) {
    const ch = text[i];
    for (const [open, close] of L.block ?? []) {
      if (text.startsWith(open, i)) {
        const end = text.indexOf(close, i + open.length);
        const to = end < 0 ? n : end + close.length;
        out.push([i, to, "comment"]);
        i = to;
        continue outer;
      }
    }
    for (const lc of L.line ?? []) {
      if (text.startsWith(lc, i) && (lc !== "#" || i === 0 || /\s/.test(text[i - 1]))) {
        const end = text.indexOf("\n", i);
        const to = end < 0 ? n : end;
        out.push([i, to, "comment"]);
        i = to;
        continue outer;
      }
    }
    for (const q of L.quotes ?? []) {
      if (text.startsWith(q, i)) {
        const multi = q.length === 3 || q === "`";
        let j = i + q.length;
        while (j < n) {
          if (text[j] === "\\") j += 2;
          else if (text.startsWith(q, j)) {
            j += q.length;
            break;
          } else if (!multi && text[j] === "\n") break;
          else j++;
        }
        // JSON keys read as properties, values as strings.
        const cls = L === LANGS.json && /^\s*:/.test(text.slice(j, j + 8)) ? "attr" : "string";
        out.push([i, Math.min(j, n), cls]);
        i = Math.min(j, n);
        continue outer;
      }
    }
    if (L.dollar && ch === "$" && /[\w{]/.test(text[i + 1] ?? "")) {
      const m = /\$\{[^}]*\}|\$\w+/y;
      m.lastIndex = i;
      const r = m.exec(text);
      if (r) {
        out.push([i, i + r[0].length, "variable"]);
        i += r[0].length;
        continue;
      }
    }
    if (L.at && ch === "@") {
      IDENT.lastIndex = i + 1;
      const r = IDENT.exec(text);
      if (r) {
        out.push([i, i + 1 + r[0].length, "meta"]);
        i += 1 + r[0].length;
        continue;
      }
    }
    if (/\d/.test(ch) && (i === 0 || !/[\w$]/.test(text[i - 1]))) {
      NUM.lastIndex = i;
      const r = NUM.exec(text);
      if (r) {
        out.push([i, i + r[0].length, "number"]);
        i += r[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(ch)) {
      IDENT.lastIndex = i;
      const r = IDENT.exec(text)!;
      const w = r[0];
      const end = i + w.length;
      let cls = "";
      const lw = lower(w);
      if (kw.has(lw)) cls = "keyword";
      else if (lit.has(lw)) cls = "literal";
      else if (builtin.has(lw)) cls = "builtin";
      else if (/^\s*\(/.test(text.slice(end, end + 4))) cls = "function";
      else if (L.caps && /^[A-Z][a-z0-9]/.test(w)) cls = "type";
      else if (L === LANGS.yaml && /^\s*:/.test(text.slice(end, end + 3))) cls = "attr";
      if (cls) out.push([i, end, cls]);
      i = end;
      continue;
    }
    i++;
  }
  return out;
}

function scanMarkup(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /<!--[\s\S]*?(?:-->|$)|<\/?([A-Za-z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].startsWith("<!--")) {
      out.push([m.index, m.index + m[0].length, "comment"]);
      continue;
    }
    const nameStart = m.index + (m[0][1] === "/" ? 2 : 1);
    out.push([nameStart, nameStart + m[1].length, "tag"]);
    const attrs = m[2] ?? "";
    const base = nameStart + m[1].length;
    const ar = /([^\s=>/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
    let a: RegExpExecArray | null;
    while ((a = ar.exec(attrs))) {
      const s = base + a.index;
      out.push([s, s + a[1].length, "attr"]);
      if (a[2]) {
        const vs = s + a[0].length - a[2].length;
        out.push([vs, vs + a[2].length, "string"]);
      }
    }
  }
  return out;
}

function scanCss(text: string): Tok[] {
  const out = scanGeneric(text, LANGS.css);
  const taken = (i: number) => out.some(([f, t]) => i >= f && i < t);
  const re = /(@[\w-]+)|([\w-]+)(?=\s*:[^;{}]*[;}\n])|(#[\da-fA-F]{3,8})\b|(-?\d*\.?\d+)(px|em|rem|%|vh|vw|s|ms|deg|fr)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (taken(m.index)) continue;
    const cls = m[1] ? "keyword" : m[2] ? "attr" : m[3] ? "number" : "number";
    out.push([m.index, m.index + m[0].length, cls]);
  }
  return out;
}

function scanMarkdown(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /^(#{1,6} .*)$|(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\([^)\n]+\))|^(\s*(?:[-*+]|\d+\.) )/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const cls = m[1] ? "keyword" : m[2] ? "string" : m[3] ? "type" : m[4] ? "function" : "meta";
    out.push([m.index, m.index + m[0].length, cls]);
  }
  return out;
}

export function tokenize(text: string, language: string): Tok[] {
  const lang = normalizeLanguage(language);
  if (!lang || text.length > 50_000) return [];
  if (lang === "html" || lang === "xml") return scanMarkup(text);
  if (lang === "css") return scanCss(text);
  if (lang === "markdown") return scanMarkdown(text);
  const L = LANGS[lang];
  return L ? scanGeneric(text, L) : [];
}

function decorate(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    const start = pos + 1;
    for (const [f, t, cls] of tokenize(node.textContent, node.attrs.language)) {
      if (t > f) decos.push(Decoration.inline(start + f, start + t, { class: `nx-tok-${cls}` }));
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

export const highlightKey = new PluginKey<DecorationSet>("nxHighlight");

export function highlightPlugin() {
  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, { doc }) => decorate(doc),
      apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old.map(tr.mapping, tr.doc)),
    },
    props: {
      decorations: (state) => highlightKey.getState(state),
    },
  });
}
