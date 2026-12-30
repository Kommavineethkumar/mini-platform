// Questions the agent, Notes and the UI ask of a reading model. Pure functions over `ReadingModel`: the same answers
// feed the sidebar outline, the find bar and the typed Mini actions, so what the agent cites is what the person sees.
import type { Block, ReadingModel } from "./model";

export interface OutlineItem { title: string; page: number; level: number; source: "pdf" | "inferred" }
export interface PdfOutlineNode { title: string; page: number | null; items?: PdfOutlineNode[] }

/** The PDF's own bookmarks when it has them (resolved to pages), otherwise the headings the reading model found. */
export function buildOutline(model: ReadingModel | null, pdfOutline: PdfOutlineNode[] = [], limit = 400): OutlineItem[] {
  const own: OutlineItem[] = [];
  const walk = (nodes: PdfOutlineNode[], level: number) => {
    for (const n of nodes) {
      if (own.length >= limit) return;
      if (n.page && n.title.trim()) own.push({ title: n.title.trim().replace(/\s+/g, " ").slice(0, 160), page: n.page, level, source: "pdf" });
      if (n.items?.length) walk(n.items, Math.min(level + 1, 5));
    }
  };
  walk(pdfOutline, 1);
  if (own.length) return own;
  return (model?.headings ?? []).slice(0, limit).map((h) => ({ title: h.text.slice(0, 160), page: h.page, level: h.level, source: "inferred" as const }));
}

/** The closest bookmark on or before `page`, taking the last listed entry on ties. A PDF's authored order needn't be page order. */
export function chapterAt(outline: OutlineItem[], page: number): OutlineItem | null {
  let current: OutlineItem | null = null;
  for (const item of outline) {
    if (item.page <= page && (!current || item.page >= current.page)) current = item;
  }
  return current;
}

export interface PageText { page: number; label: string; text: string }
export interface TextSlice {
  pages: PageText[];
  totalPages: number;
  /** True when pages were left out or the first page was cut to fit `maxChars`. */
  truncated: boolean;
  /** The next page to ask for to continue, or null at the end of the requested range. */
  nextPage: number | null;
  chars: number;
}

/** Text of pages `from..to` (1-based, inclusive) with a character budget; says where to continue when it is cut. */
export function textSlice(model: ReadingModel, from = 1, to = model.pages.length, maxChars = 20_000): TextSlice {
  const total = model.pages.length;
  const start = Math.min(Math.max(1, Math.floor(from) || 1), Math.max(1, total));
  const end = Math.min(Math.max(start, Math.floor(to) || total), total);
  const budget = Math.min(Math.max(500, Math.floor(maxChars) || 20_000), 200_000);
  const pages: PageText[] = [];
  let chars = 0, nextPage: number | null = null, cut = false;
  for (let p = start; p <= end; p++) {
    const page = model.pages[p - 1];
    if (!page) break;
    const room = budget - chars;
    if (page.text.length <= room) { pages.push({ page: p, label: page.label, text: page.text }); chars += page.text.length; continue; }
    if (!pages.length) {
      // One page alone is over budget: return its start rather than nothing, and continue after it.
      pages.push({ page: p, label: page.label, text: page.text.slice(0, room) });
      chars += room; cut = true;
      nextPage = p < end ? p + 1 : null;
    } else nextPage = p;
    break;
  }
  return { pages, totalPages: total, truncated: cut || nextPage !== null, nextPage, chars };
}

export interface SearchHit { page: number; label: string; blockId: string; blockType: Block["type"]; snippet: string; index: number }

/** Case- and accent-insensitive search over the blocks, with a snippet around the first match in each block. */
export function searchModel(model: ReadingModel, query: string, limit = 50): { hits: SearchHit[]; total: number; truncated: boolean } {
  const q = fold(query.trim());
  if (!q) return { hits: [], total: 0, truncated: false };
  const hits: SearchHit[] = [];
  let total = 0;
  for (const page of model.pages) {
    for (const block of page.blocks) {
      const hay = fold(block.text);
      let at = hay.indexOf(q);
      if (at < 0) continue;
      while (at >= 0) {
        total++;
        if (hits.length < limit) {
          const from = Math.max(0, at - 60), to = Math.min(block.text.length, at + q.length + 100);
          hits.push({ page: page.pageNumber, label: page.label, blockId: block.id, blockType: block.type, snippet: `${from > 0 ? "…" : ""}${block.text.slice(from, to).replace(/\s+/g, " ")}${to < block.text.length ? "…" : ""}`, index: at });
        }
        at = hay.indexOf(q, at + q.length);
      }
    }
  }
  return { hits, total, truncated: total > hits.length };
}

/** The combining marks (U+0300–U+036F) that accents decompose into. */
const ACCENT_MARKS = /[\u0300-\u036f]/g;

/** Whether code point `cp` is one of the combining marks that accents decompose into. */
export const isAccentMark = (cp: number): boolean => cp >= 0x300 && cp <= 0x36f;

/**
 * Strip accents, keeping letter case. Works per character: a character whose stripped form has a different length
 * is kept as it is, so every character keeps its length and offsets carry over.
 */
export function stripAccents(s: string): string {
  let out = "";
  for (const ch of s) {
    const f = ch.normalize("NFD").replace(ACCENT_MARKS, "");
    out += f.length === ch.length ? f : ch;
  }
  return out;
}

/** Lower-case and strip accents. NFD only ever lengthens, so offsets are kept by folding per character. */
export function fold(s: string): string {
  let out = "";
  for (const ch of s) {
    const f = stripAccents(ch).toLowerCase();
    // Both lowercase sigmas have the same uppercase form; use one form without shifting source offsets.
    out += f === "ς" ? "σ" : f.length === ch.length ? f : ch.toLowerCase();
  }
  return out;
}

export interface Citation { label: string; text: string; page: number; blockId?: string }

/** `[Title, p. 12] “quote”`: stable, human-readable, and carries the page the Reader can reopen. */
export function citation(title: string, model: ReadingModel, page: number, quote?: string, to?: number): Citation {
  const inside = (n: number) => Math.min(Math.max(1, Math.floor(n) || 1), Math.max(1, model.pages.length));
  const p = inside(page), last = to === undefined ? p : Math.max(p, inside(to));
  const entry = model.pages[p - 1];
  const labelOf = (n: number) => { const l = model.pages[n - 1]?.label; return l && l !== String(n) ? `${l} (pdf ${n})` : String(n); };
  const where = last > p ? `pages ${labelOf(p)} to ${labelOf(last)}` : `p. ${labelOf(p)}`;
  const all = quote ? quote.replace(/\s+/g, " ").trim() : "", q = all.slice(0, MAX_CITED).replace(/[\uD800-\uDBFF]$/, "");
  const block = q ? entry?.blocks.find((b) => fold(b.text).includes(fold(q))) : undefined;
  return { label: `${title}, ${where}`, page: p, ...(block ? { blockId: block.id } : {}), text: `[${title}, ${where}]${q ? ` “${q}${q.length < all.length ? "…" : ""}”` : ""}` };
}
/** Letters of the quote in a citation. A longer one ends in "…". */
const MAX_CITED = 400;

/** Estimated reading time in minutes for a text length (230 words a minute, 5.7 characters a word). */
export const readingMinutes = (chars: number) => Math.max(1, Math.round(chars / 5.7 / 230));

/** A heading that names one part of a document: "Chapter 1. How soil begins", "2.1 Method", "Contents". */
const PART = /^(?:(?:chapter|part|section|unit|lesson|appendix)\s+(?:\d+|[ivxlc]+|[a-z]|one|two|three|four|five)\b|\d{1,2}(?:\.\d{1,2})+\s|\d{1,2}[.)]\s|(?:\d{1,2}\s+)?(?:(?:table of )?contents|abstract|introduction|preface|foreword|(?:executive )?summary|acknowledge?ments?|list of (?:figures|tables))$)/i;

/** First lines of a document: a title guess for files whose PDF metadata has none. A heading of one part says less than the file's name. */
export function guessTitle(model: ReadingModel | null, fallback: string): string {
  const h = model?.headings.find((x) => x.level === 1 && x.page <= 3) ?? model?.headings.find((x) => x.page <= 2);
  return h && h.text.length >= 3 && !PART.test(h.text.trim()) ? h.text.slice(0, 120) : fallback;
}

/** A PDF's metadata title, or "" when it is the placeholder an authoring tool left behind ("untitled", "Microsoft Word - a.docx", a file name). */
export function usableTitle(raw: string): string {
  const t = raw.replace(/\s+/g, " ").trim();
  if (t.length < 3 || t.length > 200) return "";
  if (/^(untitled|unknown|no title|title|document\d*|slide \d+|new document|presentation\d*)(\.\w+)?$/i.test(t)) return "";
  if (/^(microsoft (word|powerpoint|excel) - )/i.test(t) || /\.(docx?|pptx?|xlsx?|tex|indd|odt|rtf|pdf|pages|key)$/i.test(t)) return "";
  return t;
}
