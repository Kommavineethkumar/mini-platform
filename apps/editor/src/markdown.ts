// Markdown preview: text → blocks → Preact vnodes. Nothing is ever injected as HTML: raw HTML in the source is shown as
// text, and a link is only made for http, https and mailto addresses, and in a file's preview to other files of the workspace. Covers what READMEs and notes use: headings,
// emphasis, code, links, lists (nested, task items), quotes, rules, fenced code and pipe tables.

import { h, type ComponentChildren, type VNode } from "preact";
import { localHref } from "./previewLinks";
import { PagePicture } from "./writing/PagePicture";
import { showStain, stainParts, stainPressWords, stainWords, type StainMark } from "./stainMarks";

/** `h` for a tag name chosen at run time, with whatever attributes it takes. */
const el = h as unknown as (type: string, props: Record<string, unknown> | null, ...children: ComponentChildren[]) => VNode;

export type Inline =
  | string
  | { t: "code"; text: string }
  | { t: "br" }
  | { t: "strong" | "em" | "del"; children: Inline[] }
  | { t: "link"; href: string; /** Stands in for a picture (`![…](…)`), which is not loaded. */ image?: true; children: Inline[] }
  | { t: "file"; /** To a file of the workspace, or a heading ("#dates"). */ href: string; children: Inline[] }
  | { t: "image"; /** Where it is in the workspace, for one that is. */ src?: string; children: Inline[] };

/** The source lines a block came from, the first and the last, counted from 1. Only `parseMarkdown(src, true)` fills them in. */
interface FromLines { line?: number; end?: number }
export interface ListItem extends FromLines { /** Set for a task item (`- [ ]`, `- [x]`). */ checked?: boolean; children: Block[] }
export type Block = FromLines & (
  | { t: "heading"; level: number; children: Inline[] }
  | { t: "para"; children: Inline[] }
  | { t: "code"; lang: string; text: string }
  | { t: "quote"; children: Block[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "rule" }
  | { t: "table"; head: Inline[][]; rows: Inline[][][]; /** From the line under the head (`:-:`, `--:`), by column. */ align?: (Align | undefined)[] });
type Align = "left" | "center" | "right";

/** The address when it is safe to make a link of, else null (`javascript:`, `data:`, relative paths and the rest stay text). */
export function safeHref(href: string): string | null {
  const s = href.trim();
  return /^(https?:\/\/|mailto:)/i.test(s) ? s : null;
}

const ALNUM = /[A-Za-z0-9]/;
const SPACE = /\s/;
/** What follows the words of a link: its address, which can hold spaces between < and >, and a title that is not shown. */
const ADDRESS = /^\(\s*(?:<([^<>\n]*)>|([^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
/** A line that gives an address its name ("[docs]: https://…"), for links written "[the guide][docs]" or "[docs]". Not a footnote. */
const NAMED = /^ {0,3}\[(?!\^)((?:[^[\]\\]|\\.)+)\]:\s*<?(?=[^\s<>]*[/.#:])([^\s<>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*$/;
/** The addresses a page names, by their names in lower case. */
type Named = ReadonlyMap<string, string>;
const NONE: Named = new Map();
const nameKey = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Where the "]" is that goes with the "[" at `i`, or -1. The words of a link can hold a picture, code or brackets of their own. */
function bracketEnd(src: string, i: number): number {
  let deep = 0;
  for (let k = i; k < src.length && k < i + 2000; k++) {
    const c = src[k];
    if (c === "\\") k++;
    else if (c === "`") { const end = src.indexOf("`", k + 1); if (end > 0) k = end; }
    else if (c === "[") deep++;
    else if (c === "]" && --deep === 0) return k;
  }
  return -1;
}
/** The words and the address of the link that begins with the "[" at `i`, and where it ends; null when it is not one. */
function linkAt(src: string, i: number, named: Named): { words: string; to: string; end: number } | null {
  const close = bracketEnd(src, i);
  if (close < 0) return null;
  const words = src.slice(i + 1, close), m = src[close + 1] === "(" ? ADDRESS.exec(src.slice(close + 1, close + 2000)) : null;
  if (m) return { words, to: m[1] ?? m[2] ?? "", end: close + 1 + m[0].length };
  if (!named.size) return null;
  const ref = /^\[([^[\]]*)\]/.exec(src.slice(close + 1, close + 500)), to = named.get(nameKey(ref?.[1] || words));
  return to === undefined ? null : { words, to, end: close + 1 + (ref?.[0].length ?? 0) };
}

const SIGNS: Record<string, string> = { nbsp: "\u00a0", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", copy: "©", reg: "®", trade: "™", mdash: "—", ndash: "–", hellip: "…", bull: "•", middot: "·", times: "×", deg: "°", larr: "←", rarr: "→", check: "✓" };
/** The letter an "&…;" stands for, or undefined. */
function signOf(name: string): string | undefined {
  if (name[0] !== "#") return Object.hasOwn(SIGNS, name) ? SIGNS[name] : undefined;
  const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return n > 31 && n < 0x110000 && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : undefined;
}

/** Nothing after it closes it, nor any later one like it. */
const NEVER = -2;
/** Where the emphasis opened at `i` with `marker` closes, or -1 when nothing is opened there. */
function closeOf(src: string, i: number, marker: string): number {
  const c = marker[0], len = marker.length;
  const after = src[i + len];
  if (after === undefined || SPACE.test(after)) return -1;
  if (c === "_" && i > 0 && ALNUM.test(src[i - 1])) return -1;
  let k = src.indexOf(marker, i + len);
  while (k >= 0) {
    if (len === 1 && src[k + 1] === c) { k = src.indexOf(marker, k + 2); continue; } // a `**` inside `*…*`
    if (len === 2 && src[k + 2] === c) k++; // `***` at the end: the last two close
    const closes = k > i + len && !SPACE.test(src[k - 1]) && !(c === "_" && src[k + len] !== undefined && ALNUM.test(src[k + len]));
    if (closes) return k;
    k = src.indexOf(marker, k + 1);
  }
  return NEVER;
}

/** Bare URLs often end beside prose punctuation. Keep matched delimiters that belong to the URL. */
function bareUrlOf(raw: string): string {
  let parens = 0, brackets = 0;
  for (const ch of raw) {
    if (ch === "(") parens++;
    else if (ch === ")") parens--;
    else if (ch === "[") brackets++;
    else if (ch === "]") brackets--;
  }
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (ch === ")" && parens < 0) parens++;
    else if (ch === "]" && brackets < 0) brackets++;
    else if (!/[.,;:!?'"]/.test(ch)) break;
    end--;
  }
  return raw.slice(0, end);
}

export function parseInline(src: string, named: Named = NONE): Inline[] {
  const out: Inline[] = [];
  let buf = "", i = 0;
  /** Marks that nothing closes from here on: not looked for again at every one of them, which took minutes in a long text. */
  const open = new Set<string>();
  const flush = () => { if (buf) { out.push(buf); buf = ""; } };
  const emit = (...nodes: Inline[]) => { flush(); out.push(...nodes); };
  while (i < src.length) {
    const c = src[i];
    if (c === "\\" && i + 1 < src.length && /[\\`*_{}[\]()#+\-.!~|<>]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    // A line break asked for: two spaces or a "\\" at the end of a line, or <br>.
    const cut = c === "\\" && src[i + 1] === "\n" ? 2 : c === " " && src[i + 1] === " " ? /^ {2,}\n/.exec(src.slice(i))?.[0].length : c === "<" ? /^<br\s*\/?>\n?/i.exec(src.slice(i, i + 12))?.[0].length : undefined;
    if (cut) { emit({ t: "br" }); i += cut; continue; }
    if (c === "&") {
      const m = /^&(#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-z]{2,6});/.exec(src.slice(i, i + 12)), sign = m?.[1] && signOf(m[1]);
      if (m && sign) { buf += sign; i += m[0].length; continue; }
    }
    if (c === "`") {
      let n = 1;
      while (src[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      let k = src.indexOf(ticks, i + n);
      while (k >= 0 && (src[k + n] === "`" || src[k - 1] === "`")) { while (src[k] === "`") k++; k = src.indexOf(ticks, k); }
      if (k < 0) { buf += ticks; i += n; continue; }
      let text = src.slice(i + n, k).replace(/\n/g, " ");
      if (text.length > 2 && text.startsWith(" ") && text.endsWith(" ") && text.trim()) text = text.slice(1, -1);
      emit({ t: "code", text });
      i = k + n;
      continue;
    }
    if (c === "*" || c === "_" || (c === "~" && src[i + 1] === "~")) {
      const marker = src[i + 1] === c ? c + c : c;
      const k = open.has(marker) ? -1 : closeOf(src, i, marker);
      if (k === NEVER) open.add(marker);
      if (k < 0) { buf += marker; i += marker.length; continue; }
      emit({ t: c === "~" ? "del" : marker.length === 2 ? "strong" : "em", children: parseInline(src.slice(i + marker.length, k), named) });
      i = k + marker.length;
      continue;
    }
    if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      const at = c === "!" ? i + 1 : i; // an image is shown as a link to it: the preview loads nothing from the network
      const link = linkAt(src, at, named);
      if (link) {
        const { words, to, end } = link, href = safeHref(to);
        i = end;
        if (c === "!") {
          // Named by its own words, or its file's name when it has none.
          const children = parseInline(words.trim() || (/^data:/i.test(to) ? "picture" : to.split(/[?#]/)[0]?.split("/").pop() || "picture"));
          const src = href || /^data:/i.test(to) ? null : localHref(to);
          emit(href ? { t: "link", href, image: true, children } : { t: "image", ...(src ? { src } : {}), children });
          continue;
        }
        const inner = parseInline(words, named), file = href ? null : localHref(to);
        // A picture that is itself a link (a badge) goes where the link goes; one link never stands in another.
        const children = inner.flatMap((n) => (typeof n !== "string" && (n.t === "link" || n.t === "file") ? n.children : [n]));
        if (href) emit({ t: "link", href, children }); else if (file) emit({ t: "file", href: file, children }); else emit(...inner);
        continue;
      }
    }
    if (c === "<") {
      const m = /^<(https?:\/\/[^\s<>]+)>/.exec(src.slice(i, i + 2000));
      if (m) { emit({ t: "link", href: m[1], children: [m[1]] }); i += m[0].length; continue; }
    }
    if (c === "h" && (i === 0 || /[\s(]/.test(src[i - 1])) && (src.startsWith("http://", i) || src.startsWith("https://", i))) {
      const url = bareUrlOf(/^https?:\/\/[^\s<>]+/.exec(src.slice(i, i + 2000))?.[0] ?? "");
      if (url.length > 8) { emit({ t: "link", href: url, children: [url] }); i += url.length; continue; }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +)(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const SETEXT = /^ {0,3}(=+|-{2,})\s*$/;
/** The line under a table's heading row. */
export const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** The start of a note to whoever reads the source (`<!-- toc -->`): a page does not show it. */
const NOTE = /^ {0,3}<!--/;
const MAX_DEPTH = 8;

const blank = (l: string | undefined): boolean => l !== undefined && !l.trim();
const indentOf = (l: string): number => l.length - l.trimStart().length;
/** A line that ends the paragraph before it. An ordered list only does when it starts at 1, so "…in\n2019. Then" stays a paragraph. */
function startsBlock(l: string): boolean {
  if (FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || NOTE.test(l)) return true;
  const m = ITEM.exec(l);
  return !!m && (!/\d/.test(m[2]) || /^1[.)]$/.test(m[2]));
}

/** The cells of a table's line, each without the spaces around it. */
export function rowCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cur += "|"; i++; }
    else if (s[i] === "|") { out.push(cur.trim()); cur = ""; }
    else cur += s[i];
  }
  out.push(cur.trim());
  return out;
}

/** A line of a paragraph. Two spaces at its end ask for a line break, so they stay. */
const words = (l: string): string => l.trim() + (/\S {2,}$/.test(l) ? "  " : "");

/** Tabs a line begins with, as spaces up to the next fourth column, so an item set in by Tabs is as far in as it looks. `most`: only up to this column (code keeps its own Tabs). */
function untabbed(line: string, most = Infinity): string {
  if (!/^ *\t/.test(line)) return line;
  let at = 0, i = 0;
  for (; i < line.length && at < most; i++) { if (line[i] === "\t") at += 4 - (at % 4); else if (line[i] === " ") at++; else break; }
  return " ".repeat(at) + line.slice(i);
}
/** The lines of a page made ready to read, and the addresses it names. */
function readyLines(src: string): { lines: string[]; named: Named } {
  const named = new Map<string, string>();
  let shut: RegExp | null = null, inset = 0;
  const lines = src.replace(/\r\n?/g, "\n").split("\n").map((raw) => {
    if (shut) { const line = untabbed(raw, inset); if (shut.test(line)) shut = null; return line; }
    const line = untabbed(raw), fence = /^(?: *(?:[-*+]|\d{1,9}[.)]|>) )* *(`{3,}|~{3,})[^`]*$/.exec(line)?.[1];
    if (fence) { shut = new RegExp(`^[ >]*${fence[0]}{${fence.length},}\\s*$`); inset = line.indexOf(fence); return line; }
    const m = NAMED.exec(line), key = m?.[1] && nameKey(m[1]);
    if (key && m[2] && !named.has(key)) named.set(key, m[2]); // the first one counts
    return line;
  });
  return { lines, named };
}

/** `from`: the source line `lines[0]` is, to note on each block where it came from; 0 notes nothing. */
function blocks(lines: string[], depth: number, from: number, named: Named): Block[] {
  const inlineOf = (text: string) => parseInline(text, named);
  const out: Block[] = [];
  let i = 0, began = 0;
  /** The block that began at `began` and has just been read, up to line `i`. */
  const add = (b: Block) => { out.push(from ? { ...b, line: from + began, end: from + i - 1 } : b); };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    began = i;
    let m: RegExpExecArray | null;

    if (NAMED.test(line)) { i++; continue; } // for the links alone; a page does not show it
    // Code set in by four spaces.
    if (indentOf(line) >= 4) {
      const body: string[] = [];
      for (; i < lines.length && (blank(lines[i]) || indentOf(lines[i]) >= 4); i++) body.push(lines[i].slice(4));
      while (blank(body.at(-1))) { body.pop(); i--; }
      add({ t: "code", lang: "", text: body.join("\n") });
      continue;
    }
    if (NOTE.test(line)) {
      let end = i;
      while (end < lines.length && !lines[end].includes("-->")) end++;
      // One that never ends, or has words after it, is shown as it is written.
      if (end < lines.length && !lines[end].slice(lines[end].indexOf("-->") + 3).trim()) { i = end + 1; continue; }
    }
    if ((m = FENCE.exec(line))) {
      const close = new RegExp(`^ {0,3}${m[1][0] === "`" ? "`" : "~"}{${m[1].length},}\\s*$`);
      const body: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i].slice(Math.min(indentOf(line), indentOf(lines[i])))); // set in as far as its fence is
      i++; // the closing fence (or the end of the text: an unclosed fence runs to the end)
      if (i > lines.length) i = lines.length;
      add({ t: "code", lang: m[2], text: body.join("\n") });
      continue;
    }
    if ((m = HEADING.exec(line))) { i++; add({ t: "heading", level: m[1].length, children: inlineOf(m[2] ?? "") }); continue; }
    if (RULE.test(line)) { i++; add({ t: "rule" }); continue; }

    if (depth < MAX_DEPTH && QUOTE.test(line)) {
      const inner: string[] = [];
      for (; i < lines.length && (m = QUOTE.exec(lines[i])); i++) inner.push(m[1]);
      add({ t: "quote", children: blocks(inner, depth + 1, from && from + began, named) });
      continue;
    }

    if (depth < MAX_DEPTH && (m = ITEM.exec(line)) && m[1].length <= 3) {
      const base = m[1].length, ordered = /\d/.test(m[2]);
      const list: Block & { t: "list" } = { t: "list", ordered, start: ordered ? parseInt(m[2], 10) : 1, items: [] };
      for (;;) {
        const content = base + m[2].length + (m[3].length > 4 ? 1 : m[3].length);
        const at = i; // every line read adds one to `body`, so line k of it is line at + k of these
        const body: string[] = [lines[i].slice(content)];
        for (i++; i < lines.length; i++) {
          const l = lines[i];
          if (!l.trim()) {
            let k = i;
            while (blank(lines[k])) k++;
            if (k < lines.length && indentOf(lines[k]) >= content) { body.push(""); continue; }
            break;
          }
          const ind = indentOf(l);
          if (ind >= content) { body.push(l.slice(content)); continue; }
          if (ITEM.test(l)) { if (ind > base) { body.push(l.slice(ind)); continue; } break; }
          if (startsBlock(l)) break;
          body.push(words(l)); // a paragraph line that was not indented
        }
        const item: ListItem = { children: [] };
        const task = /^\[([ xX])\]\s+(.*)$/.exec(body[0]);
        if (task) { item.checked = task[1] !== " "; body[0] = task[2]; }
        item.children = blocks(body, depth + 1, from && from + at, named);
        if (from) { item.line = from + at; item.end = from + i - 1; }
        list.items.push(item);
        let k = i;
        while (blank(lines[k])) k++;
        const next = k < lines.length ? ITEM.exec(lines[k]) : null;
        if (!next || next[1].length > base + 1 || /\d/.test(next[2]) !== ordered || RULE.test(lines[k])) break;
        m = next;
        i = k;
      }
      add(list);
      continue;
    }

    if (line.includes("|") && lines[i + 1] !== undefined && lines[i + 1].includes("-") && TABLE_SEP.test(lines[i + 1]) && rowCells(lines[i + 1]).length === rowCells(line).length) {
      const head = rowCells(line).map(inlineOf);
      const align = rowCells(lines[i + 1]).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : c.startsWith(":") ? "left" : undefined) as Align | undefined);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
        const row = rowCells(lines[i]).slice(0, head.length);
        while (row.length < head.length) row.push("");
        rows.push(row.map(inlineOf));
      }
      add({ t: "table", head, rows, ...(align.some(Boolean) ? { align } : {}) });
      continue;
    }

    const para: string[] = [words(line)];
    let heading = 0;
    for (i++; i < lines.length && lines[i].trim(); i++) {
      const l = lines[i];
      if ((m = SETEXT.exec(l))) { heading = m[1][0] === "=" ? 1 : 2; i++; break; }
      if (startsBlock(l)) break;
      para.push(words(l));
    }
    const children = inlineOf(para.join("\n").trimEnd());
    add(heading ? { t: "heading", level: heading, children } : { t: "para", children });
  }
  return out;
}

/** `lines`: also note on each block and list item the source lines it came from. */
export function parseMarkdown(src: string, lines = false): Block[] {
  const page = readyLines(src);
  return blocks(page.lines, 0, lines ? 1 : 0, page.named);
}

export interface RenderOptions {
  /** Called instead of following the link (the app opens it outside the webview). */
  onLink?: (href: string) => void;
  /** A link to another file or a heading was pressed (previewLinks.ts). Without it such a link is its words alone. */
  onFile?: (href: string) => void;
  /**
   * Stain (Labs, round seventy-nine): values the Agent wrote into this file from web pages. Each whole copy in the text gets
   * a quiet mark that says where it came from (./stainMarks.ts); the text itself is never changed. Without it nothing is marked.
   */
  stain?: readonly StainMark[];
  /** Mark each block, list item and table row with the source line it came from (`data-line`, `data-end`; beside/BesidePane.tsx). */
  lines?: boolean;
  /** With `lines`: a task's checkbox can be pressed, and this is told its source line and what it was pressed to. */
  onTick?: (line: number, checked: boolean, box: HTMLInputElement) => void;
  /** What stands beside a code block (Copy and Put in Terminal on a shell's: commandsout/PreviewCommands.tsx); null for none. */
  block?: (code: string, lang: string) => ComponentChildren;
}

/** Inside a link, whose press opens the link: a mark there is not pressed on its own. */
type Inner = RenderOptions & { inLink?: boolean };

/**
 * Plain text, with each whole copy of a Stain value marked; the text is shown exactly as it is. Outside a link a mark is a
 * button (round eighty): a press asks Mini's window to show what Stain kept, focused on that value.
 */
function marked(text: string, o: Inner): ComponentChildren {
  if (!o.stain?.length || !text) return text;
  const parts = stainParts(text, o.stain);
  if (parts.length === 1 && typeof parts[0] === "string") return text;
  return parts.map((p) => {
    if (typeof p === "string") return p;
    if (o.inLink) {
      const words = stainWords(p.origin);
      return el("mark", { class: "md-stain", title: words, "aria-description": words, "data-stain-origin": p.origin }, p.text);
    }
    // A real button: the keyboard reaches it, and Enter or Space presses it.
    const words = stainPressWords(p.origin);
    return el("button", {
      type: "button", class: "md-stain", title: words, "aria-description": words, "data-stain-origin": p.origin,
      onClick: () => { showStain(p.value, p.origin); },
    }, p.text);
  });
}

export function renderInline(nodes: Inline[], o: Inner = {}): ComponentChildren[] {
  return nodes.flatMap((n): ComponentChildren | ComponentChildren[] => {
    if (typeof n === "string") return marked(n, o);
    if (n.t === "br") return el("br", null);
    if (n.t === "code") return el("code", null, marked(n.text, o));
    if (n.t === "link") {
      const { href } = n, { onLink } = o;
      return el("a", { href, class: n.image ? "md-pic" : undefined, target: "_blank", rel: "noopener noreferrer", onClick: onLink ? (e: Event) => { e.preventDefault(); onLink(href); } : undefined }, renderInline(n.children, { ...o, inLink: true }));
    }
    if (n.t === "file") {
      const { onFile } = o;
      if (!onFile) return renderInline(n.children, o);
      // The address is not this page's to follow: Mini opens the file, so a middle press has nowhere to go.
      return el("a", { href: "#", title: n.href, onClick: (e: Event) => { e.preventDefault(); onFile(n.href); }, onAuxClick: (e: Event) => { e.preventDefault(); } }, renderInline(n.children, { ...o, inLink: true }));
    }
    if (n.t === "image" && n.src && o.onFile) return h(PagePicture, { key: n.src, href: n.src, words: wordsOf(n.children) });
    if (n.t === "image") return el("span", { class: "md-pic", title: "Pictures are not shown here" }, renderInline(n.children, o));
    return el(n.t, null, renderInline(n.children, o));
  });
}

/** The words of `nodes` alone, for a name read out. */
export const wordsOf = (nodes: Inline[]): string => nodes.map((n) => (typeof n === "string" ? n : n.t === "code" ? n.text : n.t === "br" ? " " : wordsOf(n.children))).join("");

/** Where `b` came from, as attributes, or nothing when the lines were not asked for. */
const cameFrom = (b: FromLines): Record<string, unknown> | null => (b.line === undefined ? null : { "data-line": b.line, "data-end": b.end });

function renderItem(item: ListItem, o: RenderOptions): VNode {
  const body = item.children.map((b, i) => (i === 0 && b.t === "para" ? renderInline(b.children, o) : renderBlock(b, o)));
  const { onTick } = o, { line } = item, first = item.children[0];
  const box = item.checked === undefined ? null : onTick && line !== undefined ? el("input", {
    type: "checkbox", checked: item.checked, "aria-label": (first?.t === "para" && wordsOf(first.children).trim()) || "Task",
    onChange: (e: Event) => { const at = e.currentTarget as HTMLInputElement; onTick(line, at.checked, at); },
  }) : el("input", { type: "checkbox", checked: item.checked, disabled: true, "aria-label": item.checked ? "Done" : "Not done" });
  return el("li", item.checked === undefined ? cameFrom(item) : { class: "task", ...cameFrom(item) }, box, body);
}

export function renderBlock(b: Block, o: RenderOptions = {}): VNode {
  const at = cameFrom(b);
  switch (b.t) {
    case "heading": return el(`h${b.level}`, at, renderInline(b.children, o));
    case "para": return el("p", at, renderInline(b.children, o));
    case "code": {
      const pre = el("pre", b.lang ? { "data-lang": b.lang, ...at } : at, el("code", null, marked(b.text, o))), beside = o.block?.(b.text, b.lang);
      return beside ? el("div", { class: "mk-shell" }, pre, beside) : pre;
    }
    case "quote": return el("blockquote", at, b.children.map((c) => renderBlock(c, o)));
    case "rule": return el("hr", at);
    case "list": return el(b.ordered ? "ol" : "ul", b.ordered && b.start !== 1 ? { start: b.start, ...at } : at, b.items.map((it) => renderItem(it, o)));
    case "table": {
      const side = (i: number) => (b.align?.[i] ? { textAlign: b.align[i] } : undefined);
      return el("table", at,
        el("thead", null, el("tr", null, b.head.map((c, i) => el("th", { scope: "col", style: side(i) }, renderInline(c, o))))),
        el("tbody", null, b.rows.map((r, n) => el("tr", b.line === undefined ? null : { "data-line": b.line + 2 + n, "data-end": b.line + 2 + n }, r.map((c, i) => el("td", { style: side(i) }, renderInline(c, o)))))));
    }
  }
}

/** The preview as vnodes, ready to place inside an element. */
export function renderMarkdown(src: string, o: RenderOptions = {}): VNode[] {
  return parseMarkdown(src, o.lines).map((b) => renderBlock(b, o));
}
