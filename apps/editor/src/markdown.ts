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
const LINK = /^\[((?:[^[\]\\]|\\.)*)\]\(\s*<?([^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;

/** Where the emphasis opened at `i` with `marker` closes, or -1. */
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
  return -1;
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

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = "", i = 0;
  const flush = () => { if (buf) { out.push(buf); buf = ""; } };
  const emit = (...nodes: Inline[]) => { flush(); out.push(...nodes); };
  while (i < src.length) {
    const c = src[i];
    if (c === "\\" && i + 1 < src.length && /[\\`*_{}[\]()#+\-.!~|<>]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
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
      const k = closeOf(src, i, marker);
      if (k < 0) { buf += marker; i += marker.length; continue; }
      emit({ t: c === "~" ? "del" : marker.length === 2 ? "strong" : "em", children: parseInline(src.slice(i + marker.length, k)) });
      i = k + marker.length;
      continue;
    }
    if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      const at = c === "!" ? i + 1 : i; // an image is shown as a link to it: the preview loads nothing from the network
      const m = LINK.exec(src.slice(at, at + 2000));
      if (m) {
        const href = safeHref(m[2]);
        if (c === "!") {
          // Named by its own words, or its file's name when it has none.
          const children = parseInline(m[1].trim() || (/^data:/i.test(m[2]) ? "picture" : m[2].split(/[?#]/)[0].split("/").pop() || "picture"));
          const src = href || /^data:/i.test(m[2]) ? null : localHref(m[2]);
          emit(href ? { t: "link", href, image: true, children } : { t: "image", ...(src ? { src } : {}), children });
          i = at + m[0].length;
          continue;
        }
        const children = parseInline(m[1]);
        const file = href ? null : localHref(m[2] ?? "");
        if (href) emit({ t: "link", href, children }); else if (file) emit({ t: "file", href: file, children }); else emit(...children);
        i = at + m[0].length;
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

/** `from`: the source line `lines[0]` is, to note on each block where it came from; 0 notes nothing. */
function blocks(lines: string[], depth: number, from = 0): Block[] {
  const out: Block[] = [];
  let i = 0, began = 0;
  /** The block that began at `began` and has just been read, up to line `i`. */
  const add = (b: Block) => { out.push(from ? { ...b, line: from + began, end: from + i - 1 } : b); };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    began = i;
    let m: RegExpExecArray | null;

    if (NOTE.test(line)) {
      let end = i;
      while (end < lines.length && !lines[end].includes("-->")) end++;
      // One that never ends, or has words after it, is shown as it is written.
      if (end < lines.length && !lines[end].slice(lines[end].indexOf("-->") + 3).trim()) { i = end + 1; continue; }
    }
    if ((m = FENCE.exec(line))) {
      const close = new RegExp(`^ {0,3}${m[1][0] === "`" ? "`" : "~"}{${m[1].length},}\\s*$`);
      const body: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i]);
      i++; // the closing fence (or the end of the text: an unclosed fence runs to the end)
      if (i > lines.length) i = lines.length;
      add({ t: "code", lang: m[2], text: body.join("\n") });
      continue;
    }
    if ((m = HEADING.exec(line))) { i++; add({ t: "heading", level: m[1].length, children: parseInline(m[2] ?? "") }); continue; }
    if (RULE.test(line)) { i++; add({ t: "rule" }); continue; }

    if (depth < MAX_DEPTH && QUOTE.test(line)) {
      const inner: string[] = [];
      for (; i < lines.length && (m = QUOTE.exec(lines[i])); i++) inner.push(m[1]);
      add({ t: "quote", children: blocks(inner, depth + 1, from && from + began) });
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
          body.push(l.trim()); // a paragraph line that was not indented
        }
        const item: ListItem = { children: [] };
        const task = /^\[([ xX])\]\s+(.*)$/.exec(body[0]);
        if (task) { item.checked = task[1] !== " "; body[0] = task[2]; }
        item.children = blocks(body, depth + 1, from && from + at);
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
      const head = rowCells(line).map(parseInline);
      const align = rowCells(lines[i + 1]).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : c.startsWith(":") ? "left" : undefined) as Align | undefined);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
        const row = rowCells(lines[i]).slice(0, head.length);
        while (row.length < head.length) row.push("");
        rows.push(row.map(parseInline));
      }
      add({ t: "table", head, rows, ...(align.some(Boolean) ? { align } : {}) });
      continue;
    }

    const para: string[] = [line.trim()];
    let heading = 0;
    for (i++; i < lines.length && lines[i].trim(); i++) {
      const l = lines[i];
      if ((m = SETEXT.exec(l))) { heading = m[1][0] === "=" ? 1 : 2; i++; break; }
      if (startsBlock(l)) break;
      para.push(l.trim());
    }
    const children = parseInline(para.join("\n"));
    add(heading ? { t: "heading", level: heading, children } : { t: "para", children });
  }
  return out;
}

/** `lines`: also note on each block and list item the source lines it came from. */
export function parseMarkdown(src: string, lines = false): Block[] {
  return blocks(src.replace(/\r\n?/g, "\n").split("\n"), 0, lines ? 1 : 0);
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
export const wordsOf = (nodes: Inline[]): string => nodes.map((n) => (typeof n === "string" ? n : n.t === "code" ? n.text : wordsOf(n.children))).join("");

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
