// Gathered highlights (Labs, after mymind's "highlights next to your Mind Notes"): mark passages while reading an article in
// Reader, and they gather on their own as small coloured snippets beside it, ready to copy, share, send to Notes or jump back to.
//
// This file is the pure part: what a highlight is, how it is kept, how it finds its passage again when the article is read
// a second time, and how a block's text splits into marked and unmarked runs for drawing. No DOM, no storage, no `mini`.
// The store over `storage.kv` is ../highlights.ts; the view is ui/Highlights.tsx.

import type { Block } from "./reader";

export const HIGHLIGHT_COLORS = ["yellow", "blue", "pink", "green"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/** One block's share of a highlight: offsets into that block's text, and the text they covered (to find it again). */
export interface HighlightPart { block: number; start: number; end: number; text: string }

/** A highlight: one passage, possibly over several blocks, in one colour. */
export interface Highlight { id: string; color: HighlightColor; parts: HighlightPart[]; at: number }

/** The highlights of one page, keyed by `pageKey(url)`. */
export interface PageHighlights { url: string; title: string; items: Highlight[]; updatedAt: number }

export type HighlightStore = Record<string, PageHighlights>;

export const LIMITS = {
  /** Most pages kept; the ones touched longest ago go first. */
  pages: 200,
  /** Most highlights on one page. */
  perPage: 100,
  /** Longest passage kept for one highlight, in characters. */
  quote: 1200,
  /** Most highlighted characters kept across every page, so the stored value stays small. */
  totalChars: 150_000,
};

/** The page a highlight belongs to: the address without its fragment, so `#section` links share one page. Null off the web. */
export function pageKey(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin + u.pathname + u.search;
  } catch { return null; }
}

export const isColor = (v: unknown): v is HighlightColor => typeof v === "string" && (HIGHLIGHT_COLORS as readonly string[]).includes(v);

/** The passage a highlight covers, parts joined by blank lines (one per block). */
export const quoteOf = (h: Pick<Highlight, "parts">): string => h.parts.map((p) => p.text).join("\n\n");

const charsOf = (p: PageHighlights) => p.items.reduce((n, h) => n + h.parts.reduce((m, part) => m + part.text.length, 0), 0);

/** Highlights in reading order: by first block, then by where they start in it. */
export function inReadingOrder<T extends Pick<Highlight, "parts">>(items: readonly T[]): T[] {
  const first = (h: T) => h.parts[0] ?? { block: Infinity, start: Infinity };
  return [...items].sort((a, b) => first(a).block - first(b).block || first(a).start - first(b).start);
}

function readPart(v: unknown): HighlightPart | null {
  if (!v || typeof v !== "object") return null;
  const { block, start, end, text } = v as Record<string, unknown>;
  if (!Number.isInteger(block) || !Number.isInteger(start) || !Number.isInteger(end)) return null;
  if ((block as number) < 0 || (start as number) < 0 || (end as number) <= (start as number)) return null;
  if (typeof text !== "string" || !text || text.length !== (end as number) - (start as number) || text.length > LIMITS.quote) return null;
  return { block: block as number, start: start as number, end: end as number, text };
}

function readHighlight(v: unknown): Highlight | null {
  if (!v || typeof v !== "object") return null;
  const { id, color, parts, at } = v as Record<string, unknown>;
  if (typeof id !== "string" || !id || id.length > 64 || !isColor(color) || !Array.isArray(parts) || !parts.length) return null;
  const ps = parts.map(readPart);
  if (ps.some((p) => !p)) return null;
  return { id, color, parts: ps as HighlightPart[], at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
}

/** The store as saved, checked: a corrupt or unknown value reads as no highlights, a bad entry is dropped, never a throw. */
export function readStore(raw: unknown): HighlightStore {
  const out: HighlightStore = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const p = v as Record<string, unknown>;
    if (typeof p.url !== "string" || pageKey(p.url) !== key || !Array.isArray(p.items)) continue;
    const items = p.items.map(readHighlight).filter((h): h is Highlight => !!h).slice(0, LIMITS.perPage);
    if (!items.length) continue;
    out[key] = { url: p.url, title: typeof p.title === "string" ? p.title.slice(0, 300) : "", items, updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : 0 };
  }
  return trim(out);
}

/** Keep the store inside its limits, dropping the pages touched longest ago first. */
export function trim(store: HighlightStore, limits = LIMITS): HighlightStore {
  const pages = Object.entries(store).sort(([, a], [, b]) => b.updatedAt - a.updatedAt);
  const out: HighlightStore = {};
  let chars = 0;
  let count = 0;
  for (const [key, page] of pages) {
    const c = charsOf(page);
    if (count >= limits.pages || chars + c > limits.totalChars) continue;
    out[key] = page;
    chars += c;
    count++;
  }
  return out;
}

/** The highlights on the page at `url`, in reading order (none off the web). */
export function highlightsFor(store: HighlightStore, url: string): Highlight[] {
  const key = pageKey(url);
  return key && store[key] ? inReadingOrder(store[key].items) : [];
}

const overlaps = (a: HighlightPart, b: HighlightPart) => a.block === b.block && a.start < b.end && b.start < a.end;

/** A selection, checked against the article: parts that point inside their block and carry its text. Null when there is nothing to keep. */
export function partsFrom(blocks: readonly Pick<Block, "text">[], sel: readonly { block: number; start: number; end: number }[]): HighlightPart[] | null {
  const out: HighlightPart[] = [];
  let total = 0;
  for (const s of sel) {
    const text = blocks[s.block]?.text;
    if (text === undefined) continue;
    let start = Math.max(0, Math.min(s.start, text.length));
    let end = Math.max(start, Math.min(s.end, text.length));
    // Leading and trailing spaces are not part of what was meant.
    while (start < end && /\s/.test(text.charAt(start))) start++;
    while (end > start && /\s/.test(text.charAt(end - 1))) end--;
    if (end <= start) continue;
    if (total + (end - start) > LIMITS.quote) end = start + Math.max(0, LIMITS.quote - total);
    if (end <= start) break;
    out.push({ block: s.block, start, end, text: text.slice(start, end) });
    total += end - start;
  }
  return out.length ? out : null;
}

/**
 * Add a highlight to the page at `url`. A highlight it overlaps is replaced by the new one (marking a passage again changes it,
 * it does not stack a second mark). Null when the address is not a web page, or the page is full.
 */
export function addHighlight(store: HighlightStore, page: { url: string; title: string }, h: Highlight, now = Date.now()): HighlightStore | null {
  const key = pageKey(page.url);
  if (!key || !h.parts.length) return null;
  const prev = store[key]?.items ?? [];
  const kept = prev.filter((o) => !o.parts.some((op) => h.parts.some((hp) => overlaps(op, hp))));
  if (kept.length >= LIMITS.perPage) return null;
  return trim({ ...store, [key]: { url: page.url, title: page.title.slice(0, 300), items: inReadingOrder([...kept, h]), updatedAt: now } });
}

/** Change a highlight's colour. The store is returned unchanged when it is not there. */
export function recolor(store: HighlightStore, url: string, id: string, color: HighlightColor, now = Date.now()): HighlightStore {
  const key = pageKey(url);
  const page = key ? store[key] : undefined;
  if (!key || !page?.items.some((h) => h.id === id)) return store;
  return { ...store, [key]: { ...page, items: page.items.map((h) => (h.id === id ? { ...h, color } : h)), updatedAt: now } };
}

/** Take a highlight away; a page left with none is forgotten. */
export function removeHighlight(store: HighlightStore, url: string, id: string): HighlightStore {
  const key = pageKey(url);
  const page = key ? store[key] : undefined;
  if (!key || !page) return store;
  const items = page.items.filter((h) => h.id !== id);
  if (items.length === page.items.length) return store;
  const { [key]: _gone, ...rest } = store;
  return items.length ? { ...rest, [key]: { ...page, items } } : rest;
}

/** Forget every highlight on the page at `url`. */
export function clearPage(store: HighlightStore, url: string): HighlightStore {
  const key = pageKey(url);
  if (!key || !store[key]) return store;
  const { [key]: _gone, ...rest } = store;
  return rest;
}

/**
 * Find a part again in an article that may have changed since it was marked: where it was, else the same words elsewhere in
 * that block, else the same words in the nearest block that has them. Null when the words are gone.
 */
export function anchorPart(blocks: readonly Pick<Block, "text">[], part: HighlightPart): HighlightPart | null {
  const at = blocks[part.block]?.text;
  if (at !== undefined && at.slice(part.start, part.end) === part.text) return part;
  const near = (text: string | undefined, block: number): HighlightPart | null => {
    if (text === undefined) return null;
    let best = -1;
    for (let i = text.indexOf(part.text); i >= 0; i = text.indexOf(part.text, i + 1)) {
      if (best < 0 || Math.abs(i - part.start) < Math.abs(best - part.start)) best = i;
    }
    return best < 0 ? null : { block, start: best, end: best + part.text.length, text: part.text };
  };
  const same = near(at, part.block);
  if (same) return same;
  for (let d = 1; d < blocks.length; d++) {
    for (const b of [part.block - d, part.block + d]) {
      if (b < 0 || b >= blocks.length) continue;
      const hit = near(blocks[b]?.text, b);
      if (hit) return hit;
    }
  }
  return null;
}

/** Each highlight with its parts found again in this article; `found` is false when none of its words are there any more. */
export function anchorAll(blocks: readonly Pick<Block, "text">[], items: readonly Highlight[]): { highlight: Highlight; parts: HighlightPart[]; found: boolean }[] {
  return items.map((h) => {
    const parts = h.parts.map((p) => anchorPart(blocks, p)).filter((p): p is HighlightPart => !!p);
    return { highlight: h, parts, found: parts.length > 0 };
  });
}

/** A piece of a block's text, marked by a highlight or not. */
export interface Run { text: string; id?: string; color?: HighlightColor }

/**
 * A block's text split into runs for drawing. Marks are the found parts of this block; where two would overlap (only possible
 * after re-anchoring a changed article) the earlier one wins the overlap.
 */
export function runsOf(text: string, marks: readonly { start: number; end: number; id: string; color: HighlightColor }[]): Run[] {
  const sorted = [...marks].filter((m) => m.end > m.start).sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Run[] = [];
  let pos = 0;
  for (const m of sorted) {
    const start = Math.max(m.start, pos);
    const end = Math.min(m.end, text.length);
    if (end <= start) continue;
    if (start > pos) out.push({ text: text.slice(pos, start) });
    out.push({ text: text.slice(start, end), id: m.id, color: m.color });
    pos = end;
  }
  if (pos < text.length || !out.length) out.push({ text: text.slice(pos) });
  return out;
}

/** The marks of every block of an article, from its anchored highlights. */
export function marksByBlock(anchored: ReturnType<typeof anchorAll>): Map<number, { start: number; end: number; id: string; color: HighlightColor }[]> {
  const out = new Map<number, { start: number; end: number; id: string; color: HighlightColor }[]>();
  for (const { highlight, parts } of anchored) {
    for (const p of parts) {
      const list = out.get(p.block) ?? [];
      list.push({ start: p.start, end: p.end, id: highlight.id, color: highlight.color });
      out.set(p.block, list);
    }
  }
  return out;
}

const quoteLines = (text: string) => text.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");

/** One highlight as Markdown, ready to paste: the passage as a quote. */
export const highlightMarkdown = (h: Pick<Highlight, "parts">): string => quoteLines(quoteOf(h));

/** Every highlight of a page as one note: its passages as quotes in reading order. The source is cited by Notes itself. */
export function gatheredMarkdown(items: readonly Pick<Highlight, "parts">[]): string {
  return inReadingOrder(items).map(highlightMarkdown).join("\n\n");
}

/** A new highlight id. */
export function highlightId(now = Date.now(), rnd = Math.random): string {
  return `h${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
}
