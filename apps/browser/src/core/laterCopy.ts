// Read later: the saved copy of a page's article, so it can be read without the internet. The pure part: what is kept of an article,
// how a stored copy is read back, and the reading place. The store is in ../laterCopies.ts, the reading view in ui/LaterReading.tsx.
//
// One copy per row, under a key of its own (`browser.readLater.copy.<row id>`), so the list itself stays small and is read quickly.
// Only words are kept: no pictures (they are the page's, and large), no scripts, no HTML. What comes back from storage is checked
// again block by block, because Reader draws it.
import type { Article, Block } from "./reader";
import type { TextLink } from "./readerLinks";
import { isWebUrl } from "./url";

export const LATER_COPY_PREFIX = "browser.readLater.copy.";
export const laterCopyKey = (id: string): string => `${LATER_COPY_PREFIX}${id}`;
/** The most text one copy holds, in characters. A longer page keeps its beginning, and says so. */
export const LATER_COPY_CHARS = 300_000;
const BLOCKS_MAX = 5_000;
const LINE_MAX = 300;
const LINKS_MAX = 200;
const WORDS_PER_MINUTE = 230;

export interface LaterCopy {
  v: 1; url: string; title: string; byline: string; siteName: string; savedAt: number; blocks: Block[];
  /** Only the beginning was kept. */
  cut?: true;
}

const line = (v: unknown): string => (typeof v === "string" ? v.slice(0, LINE_MAX) : "");
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function linksOf(raw: unknown, length: number): TextLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.slice(0, LINKS_MAX).filter((l): l is TextLink => !!l && typeof l === "object" && num(l.start) && num(l.end) && l.start >= 0 && l.start < l.end && l.end <= length && typeof l.url === "string" && l.url.length <= 4096 && isWebUrl(l.url))
    .map(({ start, end, url }) => ({ start, end, url }));
  return out.length ? out : undefined;
}

/** One block as a copy keeps it; null for a kind Reader does not draw from a copy (a picture), or anything malformed. */
function cleanBlock(raw: unknown): Block | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const text = typeof b.text === "string" ? b.text : "";
  if (!text) return null;
  const links = linksOf(b.links, text.length), more = links ? { links } : {};
  switch (b.t) {
    case "p": case "quote": return { t: b.t, text, ...more };
    case "code": return { t: "code", text };
    case "h": return { t: "h", level: num(b.level) ? Math.min(6, Math.max(1, Math.round(b.level))) : 2, text, ...more };
    case "li": return { t: "li", text, ordered: b.ordered === true, ...(b.listStart === true ? { listStart: true as const } : {}), ...more };
    case "table": {
      if (!Array.isArray(b.rows) || !b.rows.length || !b.rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string"))) return null;
      const rows = b.rows as string[][];
      const cells = Array.isArray(b.cellLinks) ? rows.map((r, i) => r.map((c, k) => linksOf((b.cellLinks as unknown[][])[i]?.[k], c.length) ?? [])) : undefined;
      return { t: "table", text, rows, head: b.head === true, ...(cells?.some((r) => r.some((c) => c.length)) ? { cellLinks: cells } : {}) };
    }
    default: return null;
  }
}

const sizeOf = (b: Block): number => (b.t === "table" ? b.text.length * 2 : b.text.length);

/** The copy to keep of an article just read, or null when nothing of it is text. */
export function laterCopyOf(article: Pick<Article, "title" | "byline" | "siteName" | "blocks">, url: string, savedAt: number, max = LATER_COPY_CHARS): LaterCopy | null {
  const blocks: Block[] = [];
  let size = 0, cut = false;
  for (const raw of article.blocks) {
    const b = cleanBlock(raw);
    if (!b) continue;
    size += sizeOf(b);
    if (size > max || blocks.length >= BLOCKS_MAX) { cut = true; break; }
    blocks.push(b);
  }
  if (!blocks.length) return null;
  return { v: 1, url, title: line(article.title), byline: line(article.byline), siteName: line(article.siteName), savedAt, blocks, ...(cut ? { cut: true as const } : {}) };
}

/** A stored copy, read back. Null when it is missing or not one this Mini knows. */
export function readLaterCopy(raw: unknown): LaterCopy | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.url !== "string" || !isWebUrl(r.url) || !num(r.savedAt) || !Array.isArray(r.blocks)) return null;
  const blocks = r.blocks.slice(0, BLOCKS_MAX).map(cleanBlock).filter((b): b is Block => !!b);
  if (!blocks.length) return null;
  return { v: 1, url: r.url, title: line(r.title), byline: line(r.byline), siteName: line(r.siteName), savedAt: r.savedAt, blocks, ...(r.cut === true ? { cut: true as const } : {}) };
}

/** The copy as the article Reader draws. */
export function laterArticle(copy: LaterCopy, name: string): Article & { url: string } {
  const text = copy.blocks.map((b) => b.text).join("\n\n");
  const words = text.split(/\s+/).filter(Boolean).length;
  return { url: copy.url, title: copy.title || name, byline: copy.byline, siteName: copy.siteName, blocks: copy.blocks, text, words, minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE)) };
}

// ---------------------------------------------------------------- where the person is in it

/**
 * Where reading stopped: the block at the top of the view and how much of it had gone past (0 to 1), which holds at any text size
 * and window width, and how far through the whole article that is (0 to 1), for the list.
 */
export interface LaterPlace { block: number; into: number; done: number }
/** Past this the article counts as read to the end. */
export const LATER_END = 0.97;

const share = (v: unknown): number | null => (num(v) && v >= 0 && v <= 1 ? Math.round(v * 1000) / 1000 : null);
export function cleanPlace(raw: unknown): LaterPlace | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Record<string, unknown>;
  const into = share(p.into), done = share(p.done);
  return num(p.block) && Number.isInteger(p.block) && p.block >= 0 && p.block < BLOCKS_MAX && into !== null && done !== null ? { block: p.block, into, done } : undefined;
}

/** Minutes left of a page the person has started; undefined when it has not been started or its length is not known. */
export function minutesLeftOf(x: { minutes?: number; place?: LaterPlace }): number | undefined {
  return x.minutes && x.place && x.place.done > 0 ? Math.max(1, Math.ceil(Math.round(x.minutes * (1 - x.place.done) * 100) / 100)) : undefined;
}
