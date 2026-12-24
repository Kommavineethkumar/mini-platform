// Notebook pages (Lepiter-like): a page is a title plus snippets of prose, scripts and examples. Pure data and string work.
export type SnippetKind = "text" | "script" | "example";
export interface Snippet { id: string; kind: SnippetKind; source: string }
export interface Page { id: string; title: string; snippets: Snippet[]; updated: number; /** Kept at the top of the page list. */ pinned?: boolean }

const rid = (prefix: string): string => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

export const newSnippet = (kind: SnippetKind, source = ""): Snippet => ({ id: rid("s"), kind, source });
export const newPage = (title: string, now = Date.now()): Page => ({ id: rid("p"), title, snippets: [newSnippet("text")], updated: now });

/** The name of a new page: "Untitled", then "Untitled 2" and on, so that no two read alike and a [[link]] finds the right one. */
export function untitled(pages: readonly Page[]): string {
  const taken = (title: string) => pages.some((p) => same(p.title, title));
  let n = 1;
  while (taken(n === 1 ? "Untitled" : `Untitled ${n}`)) n++;
  return n === 1 ? "Untitled" : `Untitled ${n}`;
}

/** The name a copy of `title` takes: "Orders copy", then "Orders copy 2" and so on while that one is taken. */
export function copyTitle(pages: readonly Page[], title: string): string {
  const base = `${title.trim() || "Untitled"} copy`;
  let name = base;
  for (let n = 2; pages.some((p) => same(p.title, name)); n++) name = `${base} ${n}`;
  return name;
}

// --- links -----------------------------------------------------------------------------------------------------------------
const WIKI = /\[\[([^\[\]\n]+)\]\]/g;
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
const INLINE = /`([^`\n]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|\[\[([^\[\]\n]+)\]\]|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function parseInline(s: string): Inline[] {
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

const LIST_ITEM = /^\s*(?:([-*+])|\d+[.)])\s+(.*)$/;

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```\s*(\S*)/.exec(line);
    const heading = /^(#{1,3})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    const item = LIST_ITEM.exec(line);
    if (!line.trim()) { i++; continue; }
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]); i++) body.push(lines[i]);
      i++; // the closing fence (an unclosed one runs to the end of the text)
      blocks.push({ type: "codeFence", lang: fence[1], text: body.join("\n") });
    } else if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, inline: parseInline(heading[2]) });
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
const OPEN = { script: "```moldscript", example: "```moldscript example" } as const;

export function toMarkdown(page: Page): string {
  const parts = page.snippets
    .map((s) => (s.kind === "text" ? s.source.trim() : `${OPEN[s.kind]}\n${s.source}\n\`\`\``))
    .filter(Boolean);
  return [`# ${page.title}`, ...parts].join("\n\n") + "\n";
}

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
    const open = !otherFence && /^```moldscript(\s+example)?\s*$/.exec(lines[i]);
    if (open) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== "```"; i++) body.push(lines[i]);
      snippets.push(newSnippet(open[1] ? "example" : "script", body.join("\n")));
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
  return (start > 0 ? "…" : "") + source.slice(start, end) + (end < source.length ? "…" : "");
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
      const flat = s.source.replace(/\s+/g, " ");
      const at = flat.toLowerCase().indexOf(q);
      if (at >= 0) bodies.push({ page, snippetId: s.id, excerpt: excerpt(flat, at, q.length) });
    }
  }
  return [...titles, ...bodies];
}
