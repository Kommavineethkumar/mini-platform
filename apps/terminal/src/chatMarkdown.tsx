// A safe subset of Markdown for the chat view: an agent's reply read as headings, lists, code and tables instead of raw
// marks. The text is parsed into plain data (`parseMarkdown`, pure, unit-tested without a DOM) and drawn as Preact nodes.
// Nothing here ever sets HTML: tags in the text show as the text they are, and only http, https and mailto links open.
// The parser never throws and stays near linear on long or hostile input; text past the cap is left out.
import { type ComponentChildren, h, type JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import { Icon, IconButton } from "@mini/kit";
import { fileRefOf, refText, splitFileRefs, type FileRef } from "@mini/kit/src/fileRefs";
import { copyToClipboard } from "./live";
import "./chatMarkdown.css";

/** One piece of a line: plain text, code, a line break, a styled run or a link. */
export type MdInline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "br" }
  | { type: "bold" | "italic" | "strike"; children: MdInline[] }
  | { type: "link"; href: string; children: MdInline[] };
/** One list item: its line, then anything under it (a nested list, a code block). */
export type MdListItem = { children: MdInline[]; blocks: MdBlock[] };
export type MdList = { type: "list"; ordered: boolean; start: number; items: MdListItem[] };
export type MdAlign = "left" | "center" | "right" | null;
export type MdTable = { type: "table"; align: MdAlign[]; head: MdInline[][]; rows: MdInline[][][] };
/** One block of the page, top to bottom. Heading levels are the written ones (1 to 4). */
export type MdBlock =
  | { type: "paragraph"; children: MdInline[] }
  | { type: "heading"; level: 1 | 2 | 3 | 4; children: MdInline[] }
  | { type: "code"; lang: string; text: string }
  | MdList
  | { type: "quote"; blocks: MdBlock[] }
  | { type: "rule" }
  | MdTable;

/** The most text read; the rest is dropped so one huge reply cannot stall the view. */
export const MD_MAX_CHARS = 200_000;
/** How deep styled runs (bold in italic in a link) and quotes may nest before the rest reads as plain text. */
const MAX_INLINE_DEPTH = 6;
const MAX_QUOTE_DEPTH = 3;
/** How far a link's target may run, in characters. */
const MAX_URL = 2000;

const SPECIAL = /[\\\n`*_~[]/g;
const PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}_]/u;
const SAFE_URL = /^(?:https?:|mailto:)/i;
// Any space or control character makes a target unsafe to open.
const BAD_URL = /[\s\p{Cc}]/u;
const isSpace = (c: string | undefined): boolean => c === undefined || c === " " || c === "\n" || c === "\t";
const isWord = (c: string | undefined): boolean => c !== undefined && WORD.test(c);

/** Add a node, joining text that touches so the tree stays small. */
const push = (out: MdInline[], node: MdInline): void => {
  const last = out[out.length - 1];
  if (node.type === "text" && last?.type === "text") last.text += node.text;
  else out.push(node);
};

/** Where the closing run of `len` marks is for the run opening at `i`, or -1. `dead` remembers marks with no closer left. */
function closeDelim(s: string, i: number, ch: string, len: number, dead: Set<string>): number {
  const key = ch.repeat(len);
  if (isSpace(s[i + len]) || dead.has(key)) return -1;
  if (ch === "_" && isWord(s[i - 1])) return -1;
  let j = i + len + 1;
  for (;;) {
    j = s.indexOf(ch, j);
    if (j < 0) {
      dead.add(key);
      return -1;
    }
    let run = 1;
    while (s[j + run] === ch) run++;
    if (!isSpace(s[j - 1]) && (ch !== "_" || !isWord(s[j + run]))) {
      if (len === 1 && (run === 1 || run === 3)) return j + run - 1;
      if (len === 2 && (run === 2 || run === 3)) return j + run - 2;
    }
    j += run;
  }
}

/** Where a run of exactly `n` backticks starts at or after `from`, or -1. */
function closeTicks(s: string, from: number, n: number, dead: Set<string>): number {
  const key = `\`${n}`;
  if (dead.has(key)) return -1;
  let j = from;
  for (;;) {
    j = s.indexOf("`", j);
    if (j < 0) {
      dead.add(key);
      return -1;
    }
    let run = 1;
    while (s[j + run] === "`") run++;
    if (run === n) return j;
    j += run;
  }
}

/** Inline code as written, less the one space of padding that lets it start or end with a backtick. */
const trimCode = (t: string): string => {
  const flat = t.replace(/\n/g, " ");
  return flat.length > 2 && flat.startsWith(" ") && flat.endsWith(" ") && flat.trim() ? flat.slice(1, -1) : flat;
};

/** Whether a link target may be opened: http, https or mailto, with no spaces or control characters. */
export const isSafeUrl = (url: string): boolean => SAFE_URL.test(url) && !BAD_URL.test(url);

function inline(s: string, depth: number): MdInline[] {
  const out: MdInline[] = [];
  const dead = new Set<string>();
  let buf = "";
  let nextClose = -2; // the next "]" at or after the last place looked from; -1 once there is none
  const flush = (): void => {
    if (buf) push(out, { type: "text", text: buf });
    buf = "";
  };
  let i = 0;
  while (i < s.length) {
    SPECIAL.lastIndex = i;
    const m = SPECIAL.exec(s);
    if (!m) {
      buf += s.slice(i);
      break;
    }
    buf += s.slice(i, m.index);
    i = m.index;
    const c = s[i] as string;
    if (c === "\\") {
      const n = s[i + 1];
      if (n !== undefined && PUNCT.test(n)) {
        buf += n;
        i += 2;
      } else {
        buf += c;
        i++;
      }
      continue;
    }
    if (c === "\n") {
      flush();
      out.push({ type: "br" });
      i++;
      continue;
    }
    if (c === "`") {
      let n = 1;
      while (s[i + n] === "`") n++;
      const end = closeTicks(s, i + n, n, dead);
      if (end < 0) {
        buf += s.slice(i, i + n);
        i += n;
        continue;
      }
      flush();
      out.push({ type: "code", text: trimCode(s.slice(i + n, end)) });
      i = end + n;
      continue;
    }
    if (c === "[") {
      if (nextClose !== -1 && nextClose <= i) nextClose = s.indexOf("]", i + 1);
      const close = nextClose;
      let end = -1;
      if (depth < MAX_INLINE_DEPTH && close > i && s[close + 1] === "(") {
        let open = 0;
        const stop = Math.min(s.length, close + 2 + MAX_URL);
        for (let k = close + 2; k < stop; k++) {
          const ch = s[k];
          if (ch === "\n") break;
          if (ch === "(") open++;
          else if (ch === ")") {
            if (open === 0) {
              end = k;
              break;
            }
            open--;
          }
        }
      }
      const dest = end < 0 ? "" : s.slice(close + 2, end).trim();
      const angled = dest.startsWith("<") && dest.indexOf(">") > 0;
      const url = angled ? dest.slice(1, dest.indexOf(">")).trim() : (dest.split(/\s/, 1)[0] ?? "");
      if (!url) {
        buf += c;
        i++;
        continue;
      }
      flush();
      const label = s.slice(i + 1, close);
      const children = label.trim() ? inline(label, depth + 1) : [{ type: "text" as const, text: url }];
      if (isSafeUrl(url)) out.push({ type: "link", href: url, children });
      else {
        // Not a link we open: show what was written, target included, as plain text.
        for (const node of children) push(out, node);
        push(out, { type: "text", text: ` (${url})` });
      }
      i = end + 1;
      continue;
    }
    let n = 1;
    while (s[i + n] === c) n++;
    const want = c === "~" ? (n === 2 ? 2 : 0) : n === 1 ? 1 : n <= 3 ? 2 : 0;
    const end = want && depth < MAX_INLINE_DEPTH ? closeDelim(s, i, c, want, dead) : -1;
    if (end < 0) {
      buf += s.slice(i, i + n);
      i += n;
      continue;
    }
    flush();
    out.push({ type: c === "~" ? "strike" : want === 2 ? "bold" : "italic", children: inline(s.slice(i + want, end), depth + 1) });
    i = end + want;
  }
  flush();
  return out;
}

/** The inline pieces of one run of text (a paragraph, a heading, a cell). Exported for tests. */
export function parseInline(text: string): MdInline[] {
  try {
    return inline(String(text ?? "").slice(0, MD_MAX_CHARS), 0);
  } catch {
    return [{ type: "text", text: String(text ?? "") }];
  }
}

const indentOf = (line: string): number => {
  let n = 0;
  for (const c of line) {
    if (c === " ") n++;
    else if (c === "\t") n += 4;
    else break;
  }
  return n;
};
const isBlank = (line: string): boolean => line.trim() === "";

/** `---`, `***` or `___` (spaces between allowed) alone on a line. */
const isRule = (line: string): boolean => {
  if (indentOf(line) > 3) return false;
  const t = line.replace(/[ \t]/g, "");
  if (t.length < 3) return false;
  const c = t[0];
  if (c !== "-" && c !== "*" && c !== "_") return false;
  for (const x of t) if (x !== c) return false;
  return true;
};

const HEADING = /^ {0,3}(#{1,4})[ \t]+(\S.*)$/;
const FENCE = /^( *)(`{3,})[ \t]*([^`]*)$/;
const MARKER = /^[ \t]*([-*+]|(\d{1,9})[.)])[ \t]+(\S.*)$/;
const QUOTE = /^ {0,3}>/;

type Marker = { indent: number; ordered: boolean; start: number; text: string };
const markerOf = (line: string): Marker | null => {
  const m = MARKER.exec(line);
  if (!m) return null;
  return { indent: indentOf(line), ordered: m[2] !== undefined, start: m[2] !== undefined ? Number(m[2]) : 1, text: m[3] as string };
};

/** A fenced code block opening at `i`: the block and the line after it. An unclosed fence runs to the end. */
function readFence(lines: string[], i: number): { block: MdBlock; next: number } | null {
  const m = FENCE.exec(lines[i] as string);
  if (!m) return null;
  const pad = (m[1] as string).length;
  const ticks = (m[2] as string).length;
  const lang = ((m[3] as string).trim().split(/\s/, 1)[0] ?? "").replace(/[^\w+#.-]/g, "").slice(0, 32);
  const body: string[] = [];
  let k = i + 1;
  for (; k < lines.length; k++) {
    const line = lines[k] as string;
    const t = line.trim();
    if (t.length >= ticks && t.startsWith("```") && t.replace(/`/g, "") === "") {
      k++;
      break;
    }
    let cut = 0;
    while (cut < pad && line[cut] === " ") cut++;
    body.push(line.slice(cut));
  }
  return { block: { type: "code", lang, text: body.join("\n") }, next: k };
}

/** The cells of one table row: outer pipes dropped, `\|` kept as a pipe. */
const splitRow = (line: string): string[] => {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
};
const SEP_CELL = /^:?-+:?$/;
/** The column alignments of a `|---|:-:|` line, or null when it is not one. */
const alignsOf = (line: string): MdAlign[] | null => {
  if (!line.includes("-")) return null;
  const cells = splitRow(line);
  const out: MdAlign[] = [];
  for (const c of cells) {
    if (!SEP_CELL.test(c)) return null;
    const l = c.startsWith(":");
    const r = c.endsWith(":");
    out.push(l && r ? "center" : r ? "right" : l ? "left" : null);
  }
  return out;
};
const tableAt = (lines: string[], i: number): MdAlign[] | null => {
  const head = lines[i] as string;
  const sep = lines[i + 1];
  if (sep === undefined || !head.includes("|")) return null;
  const align = alignsOf(sep);
  return align && align.length === splitRow(head).length ? align : null;
};

/** Whether the line at `i` opens a block that ends the paragraph before it. */
const opensBlock = (lines: string[], i: number): boolean => {
  const line = lines[i] as string;
  return FENCE.test(line) || HEADING.test(line) || QUOTE.test(line) || isRule(line) || MARKER.test(line) || tableAt(lines, i) !== null;
};

type RawItem = { text: string; blocks: (MdBlock | RawList)[] };
type RawList = { raw: true; ordered: boolean; start: number; items: RawItem[] };
const bake = (list: RawList): MdList => ({
  type: "list",
  ordered: list.ordered,
  start: list.start,
  items: list.items.map((it) => ({ children: inline(it.text, 0), blocks: it.blocks.map((b) => ("raw" in b ? bake(b) : b)) })),
});

/** A list opening at `i`. Items indented two or more spaces past the first form one nested list; deeper ones join it. */
function readList(lines: string[], i: number, first: Marker): { block: MdList; next: number } {
  const base = first.indent;
  const list: RawList = { raw: true, ordered: first.ordered, start: first.start, items: [] };
  let cur: RawItem | null = null;
  let k = i;
  while (k < lines.length) {
    const line = lines[k] as string;
    if (isBlank(line)) {
      let n = k + 1;
      while (n < lines.length && isBlank(lines[n] as string)) n++;
      if (n >= lines.length) break;
      const next = lines[n] as string;
      const m = isRule(next) ? null : markerOf(next);
      const stays = m ? m.indent >= base + 2 || (m.indent >= base && m.ordered === list.ordered) : indentOf(next) >= base + 2;
      if (!stays) break;
      k = n;
      continue;
    }
    if (isRule(line)) break;
    const m = markerOf(line);
    if (m) {
      const item: RawItem = { text: m.text, blocks: [] };
      if (m.indent >= base + 2 && list.items.length > 0) {
        const parent = list.items[list.items.length - 1] as RawItem;
        const last = parent.blocks[parent.blocks.length - 1];
        if (last && "raw" in last) last.items.push(item);
        else parent.blocks.push({ raw: true, ordered: m.ordered, start: m.start, items: [item] });
      } else if (m.indent < base || m.ordered !== list.ordered) break;
      else list.items.push(item);
      cur = item;
      k++;
      continue;
    }
    const deep = indentOf(line) >= base + 2;
    if (deep && cur && FENCE.test(line)) {
      const fence = readFence(lines, k);
      if (fence) {
        cur.blocks.push(fence.block);
        k = fence.next;
        continue;
      }
    }
    if (!deep && opensBlock(lines, k)) break;
    if (!cur) break;
    cur.text += `\n${line.trim()}`;
    k++;
  }
  return { block: bake(list), next: k };
}

function blocks(lines: string[], depth: number): MdBlock[] {
  const out: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (isBlank(line)) {
      i++;
      continue;
    }
    const fence = readFence(lines, i);
    if (fence) {
      out.push(fence.block);
      i = fence.next;
      continue;
    }
    const hd = HEADING.exec(line);
    if (hd) {
      const text = (hd[2] as string).replace(/[ \t]+#+[ \t]*$/, "").trim();
      out.push({ type: "heading", level: (hd[1] as string).length as 1 | 2 | 3 | 4, children: inline(text, 0) });
      i++;
      continue;
    }
    if (isRule(line)) {
      out.push({ type: "rule" });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] as string)) {
        inner.push((lines[i] as string).replace(/^ {0,3}> ?/, ""));
        i++;
      }
      out.push({ type: "quote", blocks: depth < MAX_QUOTE_DEPTH ? blocks(inner, depth + 1) : [{ type: "paragraph", children: inline(inner.join("\n"), 0) }] });
      continue;
    }
    const marker = markerOf(line);
    if (marker) {
      const list = readList(lines, i, marker);
      out.push(list.block);
      i = list.next;
      continue;
    }
    const align = tableAt(lines, i);
    if (align) {
      const cellsOf = (cells: string[]): MdInline[][] => align.map((_, c) => inline(cells[c] ?? "", 0));
      const head = cellsOf(splitRow(line));
      const rows: MdInline[][][] = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i] as string) && (lines[i] as string).includes("|")) {
        rows.push(cellsOf(splitRow(lines[i] as string)));
        i++;
      }
      out.push({ type: "table", align, head, rows });
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i] as string) && !opensBlock(lines, i)) {
      para.push((lines[i] as string).trim());
      i++;
    }
    out.push({ type: "paragraph", children: inline(para.join("\n"), 0) });
  }
  return out;
}

/** Read Markdown into blocks. Never throws: anything it cannot read comes back as one plain paragraph. */
export function parseMarkdown(text: string): MdBlock[] {
  const src = typeof text === "string" ? text.slice(0, MD_MAX_CHARS) : "";
  try {
    return blocks(src.replace(/\r\n?/g, "\n").split("\n"), 0);
  } catch {
    return src ? [{ type: "paragraph", children: [{ type: "text", text: src }] }] : [];
  }
}

/** A file named in the reply. The whole place is in `data-file` and read again on the press, by the one listener on the reply. */
const fileLink = (at: FileRef, shown: ComponentChildren, key?: number): JSX.Element => (
  // biome-ignore lint/a11y/useSemanticElements: an anchor needs an address, and this opens a file through the shell
  <span key={key} class="md-file" role="link" tabIndex={0} title={`Open ${at.path} in the Editor${at.line ? ` at line ${at.line}` : ""}`} data-file={`${refText(at)}${at.line && at.column ? `:${at.column}` : ""}`}>{shown}</span>
);
const textWithFiles = (text: string): ComponentChildren => splitFileRefs(text)?.map((p, i) => (typeof p === "string" ? p : fileLink(p.ref, p.text, i))) ?? text;
const codeWithFile = (text: string): ComponentChildren => {
  const at = fileRefOf(text);
  return <code>{at ? fileLink(at, text) : text}</code>;
};

/** `files`: something opens the files named here, so their names are links (never inside a link). */
const drawInline = (nodes: MdInline[], files: boolean): ComponentChildren =>
  nodes.map((n) => {
    switch (n.type) {
      case "text":
        return files ? textWithFiles(n.text) : n.text;
      case "code":
        return files ? codeWithFile(n.text) : <code>{n.text}</code>;
      case "br":
        return <br />;
      case "bold":
        return <strong>{drawInline(n.children, files)}</strong>;
      case "italic":
        return <em>{drawInline(n.children, files)}</em>;
      case "strike":
        return <del>{drawInline(n.children, files)}</del>;
      case "link":
        return (
          <a href={n.href} target="_blank" rel="noreferrer noopener">
            {drawInline(n.children, false)}
          </a>
        );
      default:
        return null;
    }
  });

/** `- [x] Fix it`: a task's state and its words without the marker. `null` for an ordinary item. */
export function taskOf(it: MdListItem): { done: boolean; children: MdInline[] } | null {
  const first = it.children[0];
  const m = first?.type === "text" ? /^\[([ xX])\](?:\s+|$)/.exec(first.text) : null;
  if (!m || first?.type !== "text") return null;
  return { done: m[1] !== " ", children: [{ type: "text", text: first.text.slice(m[0].length) }, ...it.children.slice(1)] };
}

/** A block of code with a button that copies it. */
function Code(p: { lang?: string | null; text: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void copyToClipboard(p.text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div class="md-codewrap">
      <pre class="md-code">
        {p.lang ? <span class="md-lang">{p.lang}</span> : null}
        <code>{p.text}</code>
      </pre>
      <span class="md-codecopy">
        <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy this code"} size={14} onClick={copy} />
      </span>
    </div>
  );
}

const drawList = (b: MdList, files: boolean): JSX.Element => {
  const items = b.items.map((it) => {
    const task = taskOf(it);
    return task ? (
      <li class="md-task">
        <span class="md-box" role="img" aria-label={task.done ? "Done" : "To do"} data-done={task.done ? "" : undefined}>
          {task.done ? <Icon name="check" size={10} /> : null}
        </span>
        {drawInline(task.children, files)}
        {drawBlocks(it.blocks, files)}
      </li>
    ) : (
      <li>
        {drawInline(it.children, files)}
        {drawBlocks(it.blocks, files)}
      </li>
    );
  });
  return b.ordered ? <ol start={b.start}>{items}</ol> : <ul>{items}</ul>;
};

const drawBlocks = (list: MdBlock[], files: boolean): ComponentChildren =>
  list.map((b) => {
    switch (b.type) {
      case "paragraph":
        return <p>{drawInline(b.children, files)}</p>;
      case "heading":
        // The view already owns h2, so written levels 1 to 4 sit under it as h3 to h6.
        return h(`h${b.level + 2}`, null, drawInline(b.children, files));
      case "code":
        return <Code lang={b.lang} text={b.text} />;
      case "list":
        return drawList(b, files);
      case "quote":
        return <blockquote>{drawBlocks(b.blocks, files)}</blockquote>;
      case "rule":
        return <hr />;
      case "table":
        return (
          <div class="md-tablewrap">
            <table class="md-table">
              <thead>
                <tr>
                  {b.head.map((cell, c) => (
                    <th style={b.align[c] ? { textAlign: b.align[c] } : undefined}>{drawInline(cell, files)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row) => (
                  <tr>
                    {row.map((cell, c) => (
                      <td style={b.align[c] ? { textAlign: b.align[c] } : undefined}>{drawInline(cell, files)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      default:
        return null;
    }
  });

/** The file a click or key on a reply means, or null: another button, a modifier, the end of selecting text. */
function fileAt(e: MouseEvent | KeyboardEvent): FileRef | null {
  if (e.defaultPrevented || e.altKey || e.shiftKey || ("key" in e ? e.key !== "Enter" || e.repeat || e.isComposing : e.button !== 0)) return null;
  const el = e.target instanceof Element ? e.target.closest("[data-file]") : null;
  if (!el) return null;
  const sel = "key" in e ? null : document.getSelection();
  if (sel && !sel.isCollapsed && String(sel) && sel.containsNode(el, true)) return null;
  return fileRefOf(el.getAttribute("data-file") ?? "") ?? null;
}

/** Draw Markdown text as safe Preact nodes inside `<div class="md">`. `onFile`: opens a file named in it; without it names are plain words. */
export function Markdown(p: { text: string; onFile?: (file: FileRef) => void }): JSX.Element {
  const parsed = useMemo(() => parseMarkdown(p.text), [p.text]);
  const files = !!p.onFile;
  const press = (e: MouseEvent | KeyboardEvent) => {
    const at = fileAt(e);
    if (!at) return;
    e.preventDefault();
    p.onFile?.(at);
  };
  // The links in it are the controls; this only hears their presses, as one listener for a long reply.
  return <div class="md" {...(files ? { onClick: press, onKeyDown: press } : {})}>{drawBlocks(parsed, files)}</div>;
}
