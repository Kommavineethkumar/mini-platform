// Notebook pages (Lepiter-like): a page is a title plus snippets of prose, scripts and examples. Pure data and string work.
import { cutBoth } from "./cut";
import { isOpening, readable } from "./questions";

export type SnippetKind = "text" | "script" | "example";
export interface Snippet { id: string; kind: SnippetKind; source: string }
export interface Page { id: string; title: string; snippets: Snippet[]; updated: number; /** Kept at the top of the page list. */ pinned?: boolean }

const rid = (prefix: string): string => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

export const newSnippet = (kind: SnippetKind, source = ""): Snippet => ({ id: rid("s"), kind, source });
export const newPage = (title: string, now = Date.now()): Page => ({ id: rid("p"), title, snippets: [newSnippet("text")], updated: now });
/** The same words and scripts as a new page, apart from the one it came from. */
export const copyPage = (page: Page, title: string): Page => ({ ...newPage(title), snippets: page.snippets.map((s) => newSnippet(s.kind, s.source)) });

/** `title`, or "title 2" and on when a page has it already, so that no two read alike and a [[link]] finds the right one. */
export function freeTitle(pages: readonly Pick<Page, "title">[], title: string): string {
  const name = title.trim() || "Untitled";
  const taken = (t: string) => pages.some((p) => same(p.title, t));
  let n = 1;
  while (taken(n === 1 ? name : `${name} ${n}`)) n++;
  return n === 1 ? name : `${name} ${n}`;
}
/** The name of a new page. */
export const untitled = (pages: readonly Page[]): string => freeTitle(pages, "Untitled");

/** The name a copy of `title` takes: "Orders copy", then "Orders copy 2" and so on while that one is taken. */
export function copyTitle(pages: readonly Page[], title: string): string {
  const base = `${title.trim() || "Untitled"} copy`;
  let name = base;
  for (let n = 2; pages.some((p) => same(p.title, name)); n++) name = `${base} ${n}`;
  return name;
}

// --- links -----------------------------------------------------------------------------------------------------------------
const WIKI = /\[\[([^[\]\n]+)\]\]/g;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Distinct `[[Title]]` targets in text snippets, in order of appearance, first spelling kept. */
export function pageLinks(page: Page): string[] {
  const seen = new Map<string, string>();
  for (const s of page.snippets) {
    if (s.kind !== "text") continue;
    for (const m of s.source.matchAll(WIKI)) {
      const t = m[1].trim();
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    }
  }
  return [...seen.values()];
}

export const backlinks = (pages: Page[], title: string): Page[] =>
  pages.filter((p) => !same(p.title, title) && pageLinks(p).some((l) => same(l, title)));

export const findPage = (pages: Page[], titleOrId: string): Page | undefined =>
  pages.find((p) => p.id === titleOrId) ?? pages.find((p) => same(p.title, titleOrId));

// --- markdown to a tree the UI renders without innerHTML ---------------------------------------------------------------------
export type Inline =
  | { type: "text"; text: string } | { type: "bold"; text: string } | { type: "italic"; text: string } | { type: "code"; text: string }
  | { type: "link"; href: string; label: string } | { type: "wiki"; title: string };
export type Block =
  | { type: "heading"; level: 1 | 2 | 3; inline: Inline[] }
  | { type: "paragraph"; inline: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "quote"; inline: Inline[] }
  | { type: "codeFence"; lang: string; text: string };

// shortcut: no nested emphasis (bold inside italic), no `_italic_`, no reference links; upgrade if pages need richer prose.
const INLINE = /`([^`\n]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|\[\[([^[\]\n]+)\]\]|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** A line longer than this shows as it is: a pattern that never closes would be searched for from every one of its characters. */
const LINE_MOST = 10_000;

function parseInline(s: string): Inline[] {
  if (s.length > LINE_MOST && s.split("\n").some((l) => l.length > LINE_MOST)) return [{ type: "text", text: s }];
  const out: Inline[] = [];
  let last = 0;
  const text = (t: string) => { if (t) out.push({ type: "text", text: t }); };
  for (const m of s.matchAll(INLINE)) {
    text(s.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ type: "code", text: m[1] });
    else if (m[2] !== undefined) out.push({ type: "bold", text: m[2] });
    else if (m[3] !== undefined) out.push({ type: "italic", text: m[3] });
    else if (m[4] !== undefined) out.push({ type: "wiki", title: m[4].trim() });
    else if (/^https?:\/\//i.test(m[6])) out.push({ type: "link", href: m[6], label: m[5] });
    else text(m[5]); // javascript: and friends degrade to their label
  }
  text(s.slice(last));
  return out;
}

/** `# Title ##` without its closing marks. Read from the end: a pattern for it can take minutes on a line made of spaces. */
function headingText(raw: string): string {
  const text = raw.trimEnd();
  let end = text.length;
  while (text[end - 1] === "#") end--;
  return end > 0 && end < text.length && /\s/.test(text[end - 1]) ? text.slice(0, end).trimEnd() : text;
}

const LIST_ITEM = /^\s*(?:([-*+])|\d+[.)])\s+(.*)$/;

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```\s*(\S*)/.exec(line);
    const heading = /^(#{1,3})\s+(\S.*)?$/s.exec(line);
    const item = LIST_ITEM.exec(line);
    if (!line.trim()) { i++; continue; }
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]); i++) body.push(lines[i]);
      i++; // the closing fence (an unclosed one runs to the end of the text)
      blocks.push({ type: "codeFence", lang: fence[1], text: body.join("\n") });
    } else if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, inline: parseInline(headingText(heading[2] ?? "")) });
      i++;
    } else if (item) {
      const ordered = !item[1];
      const items: Inline[][] = [];
      for (; i < lines.length; i++) {
        const m = LIST_ITEM.exec(lines[i]);
        if (!m || !m[1] !== ordered) break;
        items.push(parseInline(m[2]));
      }
      blocks.push({ type: "list", ordered, items });
    } else if (line.startsWith(">")) {
      const body: string[] = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) body.push(lines[i].replace(/^>\s?/, ""));
      blocks.push({ type: "quote", inline: parseInline(body.join("\n")) });
    } else {
      const body: string[] = [];
      for (; i < lines.length && lines[i].trim() && !/^(```|#{1,3}\s|>)/.test(lines[i]) && !LIST_ITEM.test(lines[i]); i++) body.push(lines[i]);
      blocks.push({ type: "paragraph", inline: parseInline(body.join("\n")) });
    }
  }
  return blocks;
}

// --- markdown export / import ------------------------------------------------------------------------------------------------
/** Marks around a script that none of its own lines is: a script may write a code block itself. */
function fenceFor(source: string): string {
  const lines = new Set(source.split(/\r\n?|\n/));
  let fence = "```";
  while (lines.has(fence)) fence += "`";
  return fence;
}
/** A code block that was not closed would take in the scripts after it. */
const closed = (text: string): string => (text.split(/\r\n?|\n/).filter((l) => l.startsWith("```")).length % 2 ? `${text}\n\`\`\`` : text);

export function toMarkdown(page: Page): string {
  const parts = page.snippets
    .map((s) => { if (s.kind === "text") return closed(s.source.trim()); const fence = fenceFor(s.source); return `${fence}moldscript${s.kind === "example" ? " example" : ""}\n${s.source}\n${fence}`; })
    .filter(Boolean);
  return `${[`# ${page.title}`, ...parts].join("\n\n")}\n`;
}

// A question (core/questions.ts) is a text snippet of its own.
// shortcut: two text snippets in a row come back merged into one, and a text snippet quoting a moldscript fence is read as code.
export function fromMarkdown(md: string, now = Date.now()): Page {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const first = lines.findIndex((l) => l.trim());
  const h1 = first >= 0 ? /^#\s+(.*?)\s*$/.exec(lines[first]) : null;
  const page = newPage(h1?.[1] || "Untitled", now);
  const snippets: Snippet[] = [];
  let prose: string[] = [];
  let otherFence = false;
  const flush = () => { const t = prose.join("\n").trim(); if (t) snippets.push(newSnippet("text", t)); prose = []; };
  for (let i = h1 ? first + 1 : 0; i < lines.length; i++) {
    const open = !otherFence && /^(`{3,})moldscript(\s+example)?\s*$/.exec(lines[i]);
    const end = !otherFence && isOpening(lines[i]) ? lines.findIndex((l, j) => j > i && l.startsWith("```")) : -1;
    if (end > 0) {
      flush();
      snippets.push(newSnippet("text", lines.slice(i, end + 1).join("\n")));
      i = end;
    } else if (open) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== open[1]; i++) body.push(lines[i]);
      snippets.push(newSnippet(open[2] ? "example" : "script", body.join("\n")));
    } else {
      if (/^```/.test(lines[i])) otherFence = !otherFence;
      prose.push(lines[i]);
    }
  }
  flush();
  if (snippets.length) page.snippets = snippets;
  return page;
}

// --- search ------------------------------------------------------------------------------------------------------------------
interface SearchHit { page: Page; snippetId?: string; excerpt: string }

function excerpt(source: string, at: number, len: number): string {
  const start = Math.max(0, at - 30);
  const end = Math.min(source.length, at + len + 50);
  return (start > 0 ? "…" : "") + cutBoth(source, start, end) + (end < source.length ? "…" : "");
}

/** Title hits first, then snippet hits in page order. Whitespace is collapsed so the excerpt is one readable line. */
export function searchPages(pages: Page[], query: string): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const titles: SearchHit[] = [];
  const bodies: SearchHit[] = [];
  for (const page of pages) {
    if (page.title.toLowerCase().includes(q)) titles.push({ page, excerpt: page.title });
    for (const s of page.snippets) {
      const flat = readable(s.source).replace(/\s+/g, " ");
      const at = flat.toLowerCase().indexOf(q);
      if (at >= 0) bodies.push({ page, snippetId: s.id, excerpt: excerpt(flat, at, q.length) });
    }
  }
  return [...titles, ...bodies];
}
