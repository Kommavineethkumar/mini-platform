// Markdown to blocks, for the Page look. Pure, and nothing here ever makes HTML: raw HTML
// stays text, and an address only becomes a link when it is http, https, mailto, a heading on this page or a workspace file.
// Every search is over a bounded window, so one very long line cannot hold the pane.

export type Inline =
  | string
  | { t: "code"; text: string }
  | { t: "br" }
  | { t: "strong" | "em" | "del"; children: Inline[] }
  | { t: "link"; to: LinkTo; children: Inline[] }
  | { t: "image"; path: string; alt: string };

/** Where a link goes: the web, a heading on this page, or a file in the workspace (a path as written, not yet resolved). */
export type LinkTo = { web: string } | { heading: string } | { file: string };

export interface ListItem { /** Set for a task item (`- [ ]`, `- [x]`). */ checked?: boolean; /** Its 0-based line in the file; with `checked`. */ line?: number; children: Block[] }
export type Align = "left" | "center" | "right" | undefined;
export type Block =
  | { t: "heading"; level: number; children: Inline[]; /** 0-based line in the file; only for headings outside lists and quotes. */ line?: number; id?: string }
  | { t: "para"; children: Inline[] }
  | { t: "code"; lang: string; text: string }
  | { t: "quote"; children: Block[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "rule" }
  | { t: "table"; head: Inline[][]; align: Align[]; rows: Inline[][][] };

export interface OutlineEntry { id: string; text: string; level: number; line: number }

const WINDOW = 4000;
const EMPHASIS_WINDOW = 1200;
const MAX_DEPTH = 8;
const ALNUM = /[\p{L}\p{N}]/u;
const SPACE = /\s/;
const LINK = /^\[((?:[^[\]\\]|\\.|\[[^[\]]*\]\([^()]*\)|\[[^[\]]*\](?!\())*)\]\(\s*<?([^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;

/** Where `href` goes when it is safe to follow, else null (`javascript:`, `data:`, `file:`, absolute paths and the rest stay text). */
export function linkTarget(href: string): LinkTo | null {
  const s = href.trim();
  if (/^(https?:\/\/\S|mailto:\S)/i.test(s)) return { web: s };
  if (s.startsWith("#")) return s.length > 1 ? { heading: s.slice(1) } : null;
  const path = filePath(s);
  // A folder has no preview, so only a name with an extension is offered.
  return path && /[^/]\.[^./]+$/.test(path) ? { file: path } : null;
}

/** A relative path as written in a link, without its query, heading or percent codes; null when it is not one. */
function filePath(s: string): string | null {
  if (!s || /^[a-z][a-z0-9+.-]*:/i.test(s) || /^[/\\]/.test(s)) return null;
  const bare = s.replace(/[?#].*$/, "");
  try { return decodeURIComponent(bare) || null; } catch { return bare || null; }
}

/** `path`, as written in a file inside `folder`, from the workspace root. Null when it climbs out of the workspace. */
export function resolveFrom(folder: string, path: string): string | null {
  const parts = folder.split("/").filter(Boolean);
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(part);
  }
  return parts.length ? parts.join("/") : null;
}

/** Where the emphasis opened at `i` with `marker` closes; -1 when nothing closes it, -2 when nothing opens here. Nothing before `seen` closes it: an earlier search looked there. */
function closeOf(src: string, i: number, marker: string, seen = 0): number {
  const c = marker[0], len = marker.length, end = i + EMPHASIS_WINDOW;
  const after = src[i + len];
  if (after === undefined || SPACE.test(after)) return -2;
  if (c === "_" && i > 0 && ALNUM.test(src[i - 1])) return -2;
  const part = src.slice(i, end);
  let k = part.indexOf(marker, Math.max(len, seen - i));
  while (k >= 0) {
    if (len === 1 && part[k + 1] === c) { k = part.indexOf(marker, k + 2); continue; } // a `**` inside `*…*`
    if (len === 2 && part[k + 2] === c) k++; // `***` at the end: the last two close
    const next = part[k + len];
    if (k > len && !SPACE.test(part[k - 1]) && !(c === "_" && next !== undefined && ALNUM.test(next))) return i + k;
    k = part.indexOf(marker, k + 1);
  }
  return -1;
}

/** A bare address without the punctuation of the sentence around it; brackets it opened itself stay. */
function bareUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.slice(-1);
    const open = last === ")" ? "(" : last === "]" ? "[" : "";
    if (open ? url.split(last).length > url.split(open).length : /[.,;:!?'"*_~]/.test(last)) url = url.slice(0, -1);
    else return url;
  }
}

export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = "", i = 0;
  /** How far a search for each mark's end has already found none. */
  const seen: Record<string, number> = {};
  const emit = (...nodes: Inline[]) => { if (buf) { out.push(buf); buf = ""; } out.push(...nodes); };
  if (depth > MAX_DEPTH) return src ? [src] : [];
  while (i < src.length) {
    const c = src[i];
    if (c === "\\" && src[i + 1] === "\n") { emit({ t: "br" }); i += 2; continue; }
    if (c === "\\" && i + 1 < src.length && /[\\`*_{}[\]()#+\-.!~|<>]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    if (c === "`") {
      let n = 1;
      while (src[i + n] === "`") n++;
      const ticks = "`".repeat(n), part = src.slice(i + n, i + n + WINDOW);
      let k = part.indexOf(ticks);
      while (k >= 0 && part[k + n] === "`") { while (part[k] === "`") k++; k = part.indexOf(ticks, k); }
      if (k < 0) { buf += ticks; i += n; continue; }
      let text = part.slice(0, k).replace(/\n/g, " ");
      if (text.length > 2 && text.startsWith(" ") && text.endsWith(" ") && text.trim()) text = text.slice(1, -1);
      emit({ t: "code", text });
      i += k + n * 2;
      continue;
    }
    if (c === "*" || c === "_" || (c === "~" && src[i + 1] === "~")) {
      const marker = src[i + 1] === c ? c + c : c;
      const k = closeOf(src, i, marker, seen[marker]);
      if (k === -1) seen[marker] = Math.min(src.length, i + EMPHASIS_WINDOW - 2);
      if (k < 0) { buf += marker; i += marker.length; continue; }
      emit({ t: c === "~" ? "del" : marker.length === 2 ? "strong" : "em", children: parseInline(src.slice(i + marker.length, k), depth + 1) });
      i = k + marker.length;
      continue;
    }
    if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      const picture = c === "!", at = picture ? i + 1 : i;
      const m = LINK.exec(src.slice(at, at + WINDOW));
      if (m) {
        const to = linkTarget(m[2]);
        if (picture && to && "file" in to) emit({ t: "image", path: to.file, alt: m[1] });
        else {
          // A picture on the web is a link to it: the page loads nothing from the network.
          const children = parseInline(m[1] || (picture ? "Picture" : m[2]), depth + 1);
          if (to) emit({ t: "link", to, children }); else emit(...children);
        }
        i = at + m[0].length;
        continue;
      }
    }
    if (c === "<") {
      const part = src.slice(i, i + WINDOW);
      const url = /^<(https?:\/\/[^\s<>]+)>/i.exec(part);
      if (url) { emit({ t: "link", to: { web: url[1] }, children: [url[1]] }); i += url[0].length; continue; }
      const br = /^<br\s*\/?>/i.exec(part);
      if (br) { emit({ t: "br" }); i += br[0].length; continue; }
    }
    if (c === "h" && (i === 0 || /[\s(]/.test(src[i - 1]))) {
      const raw = /^https?:\/\/[^\s<>]+/.exec(src.slice(i, i + WINDOW));
      const url = raw ? bareUrl(raw[0]) : "";
      if (url.length > 8) { emit({ t: "link", to: { web: url }, children: [url] }); i += url.length; continue; }
    }
    buf += c;
    i++;
  }
  emit();
  return out;
}

/** The words of inline content, without its marks. */
export const plain = (nodes: Inline[]): string => nodes.map((n) =>
  typeof n === "string" ? n : n.t === "code" ? n.text : n.t === "br" ? " " : n.t === "image" ? n.alt : plain(n.children)).join("");

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s(.*))?$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
const CODE = /^(?: {4}| {0,3}\t)/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const SETEXT = /^ {0,3}(=+|-{2,})\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** A tab reaches to the next column that is a multiple of four, as wide as the spaces it stands for. */
const widen = (space: string): string => { let out = ""; for (const c of space) out += c === "\t" ? " ".repeat(4 - out.length % 4) : c; return out; };
const indentOf = (l: string): number => widen(l.slice(0, l.length - l.trimStart().length)).length;
/** The line without its first `n` columns of space. A tab that reaches past them leaves its rest as spaces; the ones after it stay tabs. */
function dedent(l: string, n: number): string {
  let i = 0, column = 0;
  for (; i < l.length && column < n && SPACE.test(l[i]); i++) column += l[i] === "\t" ? 4 - column % 4 : 1;
  return " ".repeat(Math.max(0, column - n)) + l.slice(i);
}
/** An item's line with spaces for the tabs around its mark, so that its places can be counted. */
const spaced = (l: string): string => l.replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/, widen);
/** A line that ends the paragraph before it. A numbered list only does when it starts at 1, so "…in\n2019. Then" stays a paragraph. */
function startsBlock(l: string): boolean {
  if (FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || l.trimStart().startsWith("<!--")) return true;
  const m = ITEM.exec(l);
  return !!m && !!m[4] && (!/\d/.test(m[2]) || /^1[.)]$/.test(m[2]));
}

function cells(line: string): string[] {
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

const alignOf = (sep: string): Align => sep.endsWith(":") ? (sep.startsWith(":") ? "center" : "right") : sep.startsWith(":") ? "left" : undefined;
/** A paragraph's line: its trailing two spaces (a line break) become the backslash form, so trimming keeps the break. */
const paraLine = (l: string): string => l.endsWith("  ") ? `${l.trim()}\\` : l.trim();

/** The file's text with the task on this line ticked, or no longer; nothing else moves, line endings included. Null where that line is no task. */
export function tickLine(text: string, line: number, done: boolean): string | null {
  const lines = text.split(/(?<=\r\n|\r(?!\n)|\n)/), task = /^(\uFEFF?[\s>*+.)\d-]*\[)[ xX](?=\](?:\s|$))/.exec(lines[line] ?? "");
  if (!task) return null;
  lines[line] = `${task[1]}${done ? "x" : " "}${lines[line].slice(task[0].length)}`;
  return lines.join("");
}

const LINES = new WeakMap<Block | ListItem, number>();
/** The 0-based line of the file a block or an item of a list begins on. */
export const lineOf = (part: Block | ListItem): number | undefined => LINES.get(part);

/** `at`: the line of the file each of `lines` came from. */
function blocks(lines: string[], depth: number, at: number[]): Block[] {
  const out: Block[] = [];
  let i = 0, began = 0;
  while (i < lines.length) {
    const line = lines[i];
    // Every way through here ends in one more block, or in none.
    const made = out.at(-1);
    if (made && !LINES.has(made)) LINES.set(made, began);
    if (!line.trim()) { i++; continue; }
    began = i < at.length ? at[i] : i;

    // Comments are notes to whoever edits the file; the Text look shows them.
    if (line.trimStart().startsWith("<!--")) {
      let k = i;
      while (k < lines.length && !lines[k].includes("-->")) k++;
      if (k < lines.length && !lines[k].slice(lines[k].indexOf("-->") + 3).trim()) { i = k + 1; continue; }
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[2][0]}{${fence[2].length},}\\s*$`), inset = fence[1].length;
      const body: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(inset ? lines[i].replace(new RegExp(`^ {0,${inset}}`), "") : lines[i]);
      i++; // the closing fence, or the end of the text: an unclosed fence runs to the end
      out.push({ t: "code", lang: fence[3], text: body.join("\n") });
      continue;
    }
    const titled = HEADING.exec(line);
    if (titled) { out.push({ t: "heading", level: titled[1].length, children: parseInline((titled[2] ?? "").trim().replace(/(^|\s)#+$/, "").trimEnd()), ...(depth ? {} : { line: i }) }); i++; continue; }
    if (RULE.test(line)) { out.push({ t: "rule" }); i++; continue; }

    if (depth < MAX_DEPTH && QUOTE.test(line)) {
      const inner: string[] = [], from: number[] = [];
      for (; i < lines.length; i++) {
        const q = QUOTE.exec(lines[i]);
        if (!q) break;
        inner.push(q[1]);
        from.push(at[i]);
      }
      out.push({ t: "quote", children: blocks(inner, depth + 1, from) });
      continue;
    }

    let m = depth < MAX_DEPTH ? ITEM.exec(spaced(line)) : null;
    if (m && m[1].length <= 3) {
      const base = m[1].length, ordered = /\d/.test(m[2]);
      const list: Block & { t: "list" } = { t: "list", ordered, start: ordered ? Number.parseInt(m[2], 10) : 1, items: [] };
      for (;;) {
        const gap = m[3].length;
        const content = base + m[2].length + (gap === 0 || gap > 4 ? 1 : gap);
        const body: string[] = [spaced(lines[i]).slice(content)], from: number[] = [at[i]];
        for (i++; i < lines.length; i++) {
          const l = lines[i], ind = indentOf(l);
          if (!l.trim()) {
            let k = i;
            while (k < lines.length && !lines[k].trim()) k++;
            if (k < lines.length && indentOf(lines[k]) >= content) { body.push(""); from.push(at[i]); continue; }
            break;
          }
          if (ind >= content) { body.push(dedent(l, content)); from.push(at[i]); continue; }
          if (ITEM.test(spaced(l))) { if (ind > base) { body.push(l.trimStart()); from.push(at[i]); continue; } break; }
          if (startsBlock(l)) break;
          from.push(at[i]);
          body.push(l.trim()); // a paragraph line that was not indented
        }
        const task = /^\[([ xX])\](?:\s+(.*))?$/.exec(body[0]);
        if (task) body[0] = task[2] ?? "";
        const one: ListItem = { ...(task ? { checked: task[1] !== " ", line: from[0] } : {}), children: blocks(body, depth + 1, from) };
        LINES.set(one, from[0]);
        list.items.push(one);
        let k = i;
        while (k < lines.length && !lines[k].trim()) k++;
        const next = k < lines.length ? ITEM.exec(spaced(lines[k])) : null;
        if (!next || next[1].length > base + 1 || /\d/.test(next[2]) !== ordered || RULE.test(lines[k])) break;
        m = next;
        i = k;
      }
      out.push(list);
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && TABLE_SEP.test(lines[i + 1]) && cells(lines[i + 1]).length === cells(line).length) {
      const head = cells(line).map((c) => parseInline(c)), align = cells(lines[i + 1]).map(alignOf);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
        const row = cells(lines[i]).slice(0, head.length);
        while (row.length < head.length) row.push("");
        rows.push(row.map((c) => parseInline(c)));
      }
      out.push({ t: "table", head, align, rows });
      continue;
    }

    if (CODE.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && (CODE.test(lines[i]) || !lines[i].trim()); i++) body.push(dedent(lines[i], 4));
      out.push({ t: "code", lang: "", text: body.join("\n").trimEnd() });
      continue;
    }

    const start = i, para: string[] = [paraLine(line)];
    let heading = 0;
    for (i++; i < lines.length && lines[i].trim(); i++) {
      const l = lines[i], under = SETEXT.exec(l);
      if (under) { heading = under[1][0] === "=" ? 1 : 2; i++; break; }
      if (startsBlock(l)) break;
      para.push(paraLine(l));
    }
    const children = parseInline(para.join("\n").replace(/\\$/, ""));
    out.push(heading ? { t: "heading", level: heading, children, ...(depth ? {} : { line: start }) } : { t: "para", children });
  }
  const made = out.at(-1);
  if (made && !LINES.has(made)) LINES.set(made, began);
  return out;
}

/** The name a heading is linked by, the way GitHub makes it: lower case, spaces as hyphens, punctuation dropped. */
export const slug = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");

/** The page's blocks and its headings in order. Every top-level heading gets an id no other heading has. */
export function parsePage(src: string): { blocks: Block[]; outline: OutlineEntry[] } {
  const lines = src.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const front: Block[] = [];
  // Settings at the top of the file (between two `---` lines) are shown as they are, not as a rule and a heading.
  if (lines[0].trimEnd() === "---") {
    const end = lines.slice(1, 200).findIndex((l) => /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0 && /^[\w-]+\s*:/.test(lines[1])) {
      front.push({ t: "code", lang: "", text: lines.slice(1, end + 1).join("\n") });
      for (let i = 0; i <= end + 1; i++) lines[i] = "";
    }
  }
  const all = [...front, ...blocks(lines, 0, lines.map((_, i) => i))], outline: OutlineEntry[] = [], used = new Map<string, number>();
  for (const b of all) {
    if (b.t !== "heading" || b.line === undefined) continue;
    const text = plain(b.children).trim(), base = slug(text) || "section";
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    b.id = n ? `${base}-${n}` : base;
    if (text) outline.push({ id: b.id, text, level: b.level, line: b.line });
  }
  return { blocks: all, outline };
}

/** The headings of a text being written, with the lines they are on. Read on every key, so it looks at the lines alone and lays nothing out. */
export function headingsOf(text: string): OutlineEntry[] {
  const out: OutlineEntry[] = [], lines = text.split("\n");
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const f = FENCE.exec(lines[i]);
    if (fence) { if (f && f[2][0] === fence[0] && f[2].length >= fence.length && !f[3]) fence = ""; continue; }
    if (f) { fence = f[2]; continue; }
    const m = lines[i].trimStart().startsWith("#") ? HEADING.exec(lines[i]) : null;
    const words = m && plain(parseInline((m[2] ?? "").trim().replace(/(^|\s)#+$/, "").trimEnd())).trim();
    if (m && words) out.push({ id: String(i), text: words, level: m[1].length, line: i });
  }
  return out;
}
