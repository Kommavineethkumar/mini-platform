// Gathered highlights (Labs, after mymind's "highlights next to your Mind Notes"): mark passages while reading an article in
// Reader, and they gather on their own as small coloured snippets beside it, ready to copy, share, send to Notes or jump back to.
//
// This file is the pure part: what a highlight is, how it is kept, how it finds its passage again when the article is read
// a second time, and how a block's text splits into marked and unmarked runs for drawing. No DOM, no storage, no `mini`.
// The store over `storage.kv` is ../highlights.ts; the view is ui/Highlights.tsx.

import { oddRows, unread } from "./unread";
import type { Block } from "./reader";
import { hostOf } from "./url";

export const HIGHLIGHT_COLORS = ["yellow", "blue", "pink", "green"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/** One block's share of a highlight: offsets into that block's text, and the text they covered (to find it again). */
export interface HighlightPart { block: number; start: number; end: number; text: string }

/** A highlight: one passage, possibly over several blocks, in one colour, with the reader's own thought beside it if they wrote one. */
export interface Highlight { id: string; color: HighlightColor; parts: HighlightPart[]; at: number; note?: string }

/**
 * Where a page came from (Kin): the tab that opened the page's tab, as it was when the page was first marked. Kept only when
 * that opener was known, a web page and neither tab was private; it stays after the opener closes. Never leaves this device.
 */
export interface PageSource { url: string; title: string }

/** The highlights of one page, keyed by `pageKey(url)`. `from` says where the page came from, when that was known. */
export interface PageHighlights { url: string; title: string; items: Highlight[]; updatedAt: number; from?: PageSource }

export type HighlightStore = Record<string, PageHighlights>;

export const LIMITS = {
  /** Most pages kept; the ones touched longest ago go first. */
  pages: 200,
  /** Most highlights on one page. */
  perPage: 100,
  /** Longest passage kept for one highlight, in characters. */
  quote: 1200,
  /** Longest thought kept beside one highlight, in characters. */
  note: 500,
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

/**
 * A highlight's colour moved by the keyboard: a digit 1 to 4 picks that colour (in `HIGHLIGHT_COLORS` order), C moves to the
 * next one and Shift+C back, round the end. Null for any other key, or a key with Ctrl, Alt or Meta held (those are shortcuts).
 */
export function colorForKey(current: HighlightColor, e: { key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): HighlightColor | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  const n = HIGHLIGHT_COLORS.length;
  if (/^[1-9]$/.test(e.key)) return HIGHLIGHT_COLORS[Number(e.key) - 1] ?? null;
  if (e.key === "c" || e.key === "C") {
    const i = HIGHLIGHT_COLORS.indexOf(current);
    const back = !!e.shiftKey;
    return HIGHLIGHT_COLORS[(i + (back ? n - 1 : 1)) % n] ?? null;
  }
  return null;
}

/** A page source as kept: an http(s) address (at most 2000 characters) that is not the page itself, and a short title. Else none. */
export function cleanSource(v: unknown, pageUrl?: string): PageSource | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { url, title } = v as Record<string, unknown>;
  if (typeof url !== "string" || url.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(url)) return undefined;
  const key = pageKey(url);
  if (!key || (pageUrl !== undefined && key === pageKey(pageUrl))) return undefined;
  return { url, title: typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 300) : "" };
}

/** The passage a highlight covers, parts joined by blank lines (one per block). */
export const quoteOf = (h: Pick<Highlight, "parts">): string => h.parts.map((p) => p.text).join("\n\n");

const charsOf = (p: PageHighlights) => (p.from ? p.from.url.length + p.from.title.length : 0)
  + p.items.reduce((n, h) => n + (h.note?.length ?? 0) + h.parts.reduce((m, part) => m + part.text.length, 0), 0);

/** A thought as kept: trimmed, at most `LIMITS.note` characters, and absent when empty. */
export function cleanNote(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\r\n?/g, "\n").trim().slice(0, LIMITS.note).trim();
  return t || undefined;
}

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
  const { id, color, parts, at, note } = v as Record<string, unknown>;
  if (typeof id !== "string" || !id || id.length > 64 || !isColor(color) || !Array.isArray(parts) || !parts.length) return null;
  const ps = parts.map(readPart);
  if (ps.some((p) => !p)) return null;
  const n = cleanNote(note);
  return { id, color, parts: ps as HighlightPart[], at: typeof at === "number" && Number.isFinite(at) ? at : 0, ...(n ? { note: n } : {}) };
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
    const from = cleanSource(p.from, p.url);
    out[key] = { url: p.url, title: typeof p.title === "string" ? p.title.slice(0, 300) : "", items, updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : 0, ...(from ? { from } : {}) };
  }
  return trim(out);
}

/**
 * `next` with what of the stored value `readStore` leaves out for being unreadable: whole pages, and passages of a page. Throws when the
 * value is no store at all, or when the page being changed cannot be read, so neither is written over.
 */
export function storeOver(raw: unknown, next: HighlightStore): HighlightStore {
  if (raw === undefined || raw === null) return next;
  if (typeof raw !== "object" || Array.isArray(raw)) throw unread("Your highlights");
  const out: Record<string, unknown> = { ...next };
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null) continue;
    const p = v as Record<string, unknown>;
    if (typeof v !== "object" || typeof p.url !== "string" || pageKey(p.url) !== key || !Array.isArray(p.items)) {
      if (next[key]) throw unread("The highlights on this page");
      out[key] = v;
      continue;
    }
    const odd = oddRows(p.items, (h) => !!readHighlight(h), "Your highlights");
    if (odd.length) out[key] = next[key] ? { ...next[key], items: [...next[key].items, ...odd] } : { ...p, items: odd };
  }
  return out as HighlightStore;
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
 * it does not stack a second mark), and the thoughts written beside the ones it replaces move to it, so re-marking a passage
 * never loses what was written about it. `page.from` (where the page came from) is kept when the page has none yet: the first
 * known source stays. Null when the address is not a web page, or the page is full.
 */
export function addHighlight(store: HighlightStore, page: { url: string; title: string; from?: PageSource }, h: Highlight, now = Date.now()): HighlightStore | null {
  const key = pageKey(page.url);
  if (!key || !h.parts.length) return null;
  const prev = store[key]?.items ?? [];
  const hit = (o: Highlight) => o.parts.some((op) => h.parts.some((hp) => overlaps(op, hp)));
  const kept = prev.filter((o) => !hit(o));
  if (kept.length >= LIMITS.perPage) return null;
  const note = cleanNote([h.note, ...inReadingOrder(prev.filter(hit)).map((o) => o.note)].filter(Boolean).join("\n"));
  const added: Highlight = { ...h, ...(note ? { note } : {}) };
  if (!note) delete added.note;
  const from = store[key]?.from ?? cleanSource(page.from, page.url);
  return trim({ ...store, [key]: { url: page.url, title: page.title.slice(0, 300), items: inReadingOrder([...kept, added]), updatedAt: now, ...(from ? { from } : {}) } });
}

/** Write, change or clear (empty text) the thought beside a highlight. The store is returned unchanged when it is not there. */
export function setNote(store: HighlightStore, url: string, id: string, note: string, now = Date.now()): HighlightStore {
  const key = pageKey(url);
  const page = key ? store[key] : undefined;
  const before = page?.items.find((h) => h.id === id);
  if (!key || !page || !before) return store;
  const n = cleanNote(note);
  if (n === before.note) return store;
  const items = page.items.map((h) => {
    if (h.id !== id) return h;
    const { note: _old, ...rest } = h;
    return n ? { ...rest, note: n } : rest;
  });
  return trim({ ...store, [key]: { ...page, items, updatedAt: now } });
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

/**
 * The mark a passage's colour gets at the start of its quote in a note sent to Notes, so Stream (in the Agent app) can draw it
 * in that colour and a person reading the note in Notes still sees which colour it was. Only notes carry it: copies and the
 * Agent hand-off do not. Stream keeps a copy of this table (apps/agent/src/core/stream/highlights.ts); apps cannot import
 * each other, so a test there holds the same marks.
 */
export const NOTE_MARKS: Record<HighlightColor, string> = { yellow: "\u{1F7E1}", blue: "\u{1F535}", pink: "\u{1FA77}", green: "\u{1F7E2}" };

/** What the Markdown of highlights carries: `marks` puts each passage's colour mark at the start of its quote (notes only). */
export interface MarkdownOptions { marks?: boolean }

/** One highlight as Markdown, ready to paste: the passage as a quote, and the thought beside it under it as plain text. */
export const highlightMarkdown = (h: Pick<Highlight, "parts" | "note"> & { color?: HighlightColor }, o: MarkdownOptions = {}): string => {
  const mark = o.marks && h.color ? `${NOTE_MARKS[h.color]} ` : "";
  return quoteLines(mark + quoteOf(h)) + (h.note ? `\n\n${h.note}` : "");
};

/** Every highlight of a page as one note: its passages as quotes in reading order. The source is cited by Notes itself. */
export function gatheredMarkdown(items: readonly (Pick<Highlight, "parts" | "note"> & { color?: HighlightColor })[], o: MarkdownOptions = {}): string {
  return inReadingOrder(items).map((h) => highlightMarkdown(h, o)).join("\n\n");
}

/**
 * The tag a note of highlights carries when it goes to Notes. Notes reads #tags, and Stream (in the Agent app) shows each tag
 * as a list, so every set of highlights sent to Notes also gathers in Stream under "highlights" with no new link between apps.
 */
export const NOTES_TAG = "#highlights";

/** What "Send to Notes" writes: the passages (and thoughts) as Markdown, then the tag on its own line. */
export const forNotes = (markdown: string): string => `${markdown}\n\n${NOTES_TAG}`;

// ---------------------------------------------------------------- across your reading

/** One page in the gathered view: its highlights in reading order, the ones that match a search when there is one. */
export interface GatheredPage { key: string; url: string; title: string; updatedAt: number; items: Highlight[]; from?: PageSource }

const searchWords = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Every page's highlights, the page touched most recently first. With a search, only the highlights whose passage, thought,
 * page title or site hold every word of it (so `#tag` finds the thoughts that carry that tag), and only the pages left with one.
 */
export function gatheredPages(store: HighlightStore, query = ""): GatheredPage[] {
  const words = searchWords(query);
  const out: GatheredPage[] = [];
  for (const [key, page] of Object.entries(store)) {
    const about = `${page.title} ${hostOf(page.url)}`.toLowerCase();
    const items = inReadingOrder(page.items).filter((h) => {
      if (!words.length) return true;
      const hay = `${quoteOf(h)} ${h.note ?? ""} ${about}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (items.length) out.push({ key, url: page.url, title: page.title, updatedAt: page.updatedAt, items, ...(page.from ? { from: page.from } : {}) });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The heading a page gets when highlights from several pages are put together: its title (or site) and its address. */
const pageHeading = (p: Pick<GatheredPage, "url" | "title">) => `## ${p.title || hostOf(p.url) || p.url}\n${p.url}`;

/**
 * Highlights from several pages as one piece of Markdown, each page under a heading with its address so every passage keeps
 * its source. `max` (characters) stops before the highlight that would pass it; `cut` says how many were left out.
 */
export function readingMarkdown(pages: readonly Pick<GatheredPage, "url" | "title" | "items">[], max = Infinity, o: MarkdownOptions = {}): { text: string; count: number; cut: number } {
  const out: string[] = [];
  let len = 0, count = 0, cut = 0;
  for (const p of pages) {
    const head = pageHeading(p);
    let started = false;
    for (const h of p.items) {
      const md = highlightMarkdown(h, o);
      const add = (started ? 0 : head.length + 2) + md.length + 2;
      if (len + add > max) { cut++; continue; }
      if (!started) { out.push(head); started = true; }
      out.push(md);
      len += add;
      count++;
    }
  }
  return { text: out.join("\n\n"), count, cut };
}

/** How long ago a page was last marked, in the words the rail uses ("just now", "5 min ago", "3 h ago", "2 days ago"). */
export function ago(at: number, now = Date.now()): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

// ---------------------------------------------------------------- echoes: your older highlights that this article touches

/** Words too common to say two passages are about the same thing. Words under four letters are never counted. */
const STOP = new Set(("about above after again against also although always among another anything around away back because been before being "
  + "below between both cannot could does doing done down during each else even ever every everything first from further gets give given goes "
  + "going good great have having here however into itself just keep know last less like little made make makes making many maybe might more most "
  + "much must never next nothing often once only onto other others ought over perhaps quite rather really right said same says seem seems should "
  + "since some something still such take than that their theirs them then there these they thing things think this those though through thus "
  + "together under until upon used using very want wants well were what whatever when where whether which while whom whose will with within "
  + "without would year years your yours yourself").split(" "));

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

/** The words of a text that can tie it to another: lower-cased, four letters or more, not too common, plurals folded. */
export function termsOf(text: string): Map<string, number> {
  const out = new Map<string, number>();
  if (isAscii(text)) {
    const lower = text.toLowerCase();
    const len = lower.length;
    let i = 0;
    while (i < len) {
      let c = lower.charCodeAt(i);
      if (!((c >= 97 && c <= 122) || (c >= 48 && c <= 57))) { i++; continue; }
      const start = i;
      let hasLetter = c >= 97;
      i++;
      while (i < len) {
        c = lower.charCodeAt(i);
        if (c >= 97 && c <= 122) { hasLetter = true; i++; }
        else if (c >= 48 && c <= 57) { i++; }
        else break;
      }
      const wlen = i - start;
      if (wlen < 4 || !hasLetter) continue;
      let w = lower.slice(start, i);
      if (STOP.has(w)) continue;
      if (wlen > 5 && w.charCodeAt(wlen - 3) === 105 && w.charCodeAt(wlen - 2) === 101 && w.charCodeAt(wlen - 1) === 115) {
        w = `${w.slice(0, -3)}y`;
        if (STOP.has(w)) continue;
      } else if (wlen > 4 && w.charCodeAt(wlen - 1) === 115) {
        const prev = w.charCodeAt(wlen - 2);
        if (prev !== 115 && prev !== 117 && prev !== 105) {
          w = w.slice(0, -1);
          if (STOP.has(w)) continue;
        }
      }
      out.set(w, (out.get(w) ?? 0) + 1);
    }
    return out;
  }
  for (const m of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    let w = m[0];
    if (w.length < 4 || /^\p{N}+$/u.test(w) || STOP.has(w)) continue;
    if (w.length > 5 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
    else if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
    if (STOP.has(w)) continue;
    out.set(w, (out.get(w) ?? 0) + 1);
  }
  return out;
}

/** The words of an article, for `echoesFor`: its title and every block. */
export const articleTerms = (a: { title: string; blocks: readonly Pick<Block, "text">[] }): Map<string, number> =>
  termsOf([a.title, ...a.blocks.map((b) => b.text)].join("\n"));

/** A highlight from another page that this article echoes, and the words they share (the strongest first). */
export interface Echo { url: string; title: string; highlight: Highlight; shared: string[] }

/**
 * Highlights kept on other pages that the article in front of you touches: they share at least three uncommon words, or two
 * when the article comes back to one of them. Rarer words across everything kept count for more, and words the article keeps
 * using count a little more. At most two from one page, so one long-ago article does not fill the list. Pure and local:
 * nothing leaves this device to find them.
 */
const highlightWordsCache = new WeakMap<Highlight, Set<string>>();

function highlightWordsOf(h: Highlight): Set<string> {
  let words = highlightWordsCache.get(h);
  if (!words) {
    words = new Set(termsOf(`${quoteOf(h)}\n${h.note ?? ""}`).keys());
    highlightWordsCache.set(h, words);
  }
  return words;
}

interface EchoDoc {
  url: string;
  title: string;
  key: string;
  h: Highlight;
  sqrtWords: number;
}

interface EchoIndex {
  docs: EchoDoc[];
  postings: Map<string, number[]>;
  scoreSum: Float64Array;
  matchCount: Uint32Array;
  hasRepeat: Uint8Array;
  top0: Int32Array;
  top1: Int32Array;
  top2: Int32Array;
  touched: Int32Array;
}

const echoIndexCache = new WeakMap<HighlightStore, EchoIndex>();

function echoIndexOf(store: HighlightStore): EchoIndex {
  let ix = echoIndexCache.get(store);
  if (ix) return ix;
  const docs: EchoDoc[] = [];
  const postings = new Map<string, number[]>();
  for (const key in store) {
    if (!Object.hasOwn(store, key)) continue;
    const page = store[key];
    const items = page.items;
    for (let j = 0; j < items.length; j++) {
      const h = items[j];
      const words = highlightWordsOf(h);
      const docId = docs.length;
      docs.push({ url: page.url, title: page.title, key, h, sqrtWords: Math.sqrt(words.size) });
      for (const w of words) {
        let list = postings.get(w);
        if (!list) { list = []; postings.set(w, list); }
        list.push(docId);
      }
    }
  }
  const n = docs.length;
  ix = {
    docs,
    postings,
    scoreSum: new Float64Array(n),
    matchCount: new Uint32Array(n),
    hasRepeat: new Uint8Array(n),
    top0: new Int32Array(n),
    top1: new Int32Array(n),
    top2: new Int32Array(n),
    touched: new Int32Array(n),
  };
  echoIndexCache.set(store, ix);
  return ix;
}

export function echoesFor(store: HighlightStore, articleUrl: string, terms: Map<string, number>, limit = 3): Echo[] {
  const here = pageKey(articleUrl);
  if (!terms.size || limit <= 0) return [];
  const ix = echoIndexOf(store);
  const n = ix.docs.length;
  if (!n) return [];

  // Precompute and pre-sort matching query terms once: every document then receives matches in exact weight/lex order.
  const qTerms: { w: string; tf: number; weight: number; list: number[] }[] = [];
  for (const [w, tf] of terms) {
    if (!tf) continue;
    const list = ix.postings.get(w);
    if (!list) continue;
    qTerms.push({ w, tf, weight: Math.log(1 + n / list.length) * (1 + Math.log(tf)), list });
  }
  if (qTerms.length < 2) return [];
  qTerms.sort((a, b) => b.weight - a.weight || a.w.localeCompare(b.w));

  const { docs, scoreSum, matchCount, hasRepeat, top0, top1, top2, touched } = ix;
  let touchedLen = 0;

  for (let qi = 0; qi < qTerms.length; qi++) {
    const q = qTerms[qi];
    const weight = q.weight;
    const repeat = q.tf >= 2 ? 1 : 0;
    const list = q.list;
    for (let j = 0; j < list.length; j++) {
      const docId = list[j];
      const c = matchCount[docId];
      if (c === 0) {
        if (here !== null && docs[docId].key === here) continue;
        touched[touchedLen++] = docId;
        top0[docId] = qi;
        scoreSum[docId] = weight;
        matchCount[docId] = 1;
        hasRepeat[docId] = repeat;
      } else {
        scoreSum[docId] = scoreSum[docId] + weight;
        if (c === 1) top1[docId] = qi;
        else if (c === 2) top2[docId] = qi;
        matchCount[docId] = c + 1;
        if (repeat) hasRepeat[docId] = 1;
      }
    }
  }

  const out: Echo[] = [];
  if (limit <= 16) {
    // Exact top-K with max 2 per page in O(touched * limit), avoiding O(N log N) sort over hundreds of candidates.
    const bestIds = new Int32Array(limit);
    const bestScores = new Float64Array(limit);
    const bestAts = new Float64Array(limit);
    let bestLen = 0;
    for (let i = 0; i < touchedLen; i++) {
      const docId = touched[i];
      const c = matchCount[docId];
      if (c < 2 || (c === 2 && !hasRepeat[docId])) continue;
      const d = docs[docId];
      const score = scoreSum[docId] / d.sqrtWords;
      const at = d.h.at;
      if (bestLen === limit) {
        const minS = bestScores[bestLen - 1];
        if (score < minS || (score === minS && at <= bestAts[bestLen - 1])) continue;
      }
      // Enforce max 2 per page: if this page already holds 2 slots, this doc must beat the weaker of the two.
      let sameCount = 0;
      let secondSameIdx = -1;
      for (let k = 0; k < bestLen; k++) {
        if (docs[bestIds[k]].key === d.key) {
          sameCount++;
          if (sameCount === 2) { secondSameIdx = k; break; }
        }
      }
      let insertLimit = bestLen;
      if (secondSameIdx >= 0) {
        const s2 = bestScores[secondSameIdx];
        if (score < s2 || (score === s2 && at <= bestAts[secondSameIdx])) continue;
        // Drop the weaker slot for this page and shift left before inserting.
        for (let k = secondSameIdx; k < bestLen - 1; k++) {
          bestIds[k] = bestIds[k + 1];
          bestScores[k] = bestScores[k + 1];
          bestAts[k] = bestAts[k + 1];
        }
        insertLimit = bestLen - 1;
      } else if (bestLen === limit) {
        insertLimit = limit - 1;
      } else {
        bestLen++;
      }
      let pos = insertLimit;
      while (pos > 0) {
        const ps = bestScores[pos - 1];
        if (score < ps || (score === ps && at <= bestAts[pos - 1])) break;
        bestIds[pos] = bestIds[pos - 1];
        bestScores[pos] = ps;
        bestAts[pos] = bestAts[pos - 1];
        pos--;
      }
      bestIds[pos] = docId;
      bestScores[pos] = score;
      bestAts[pos] = at;
    }
    for (let i = 0; i < bestLen; i++) {
      const docId = bestIds[i];
      const d = docs[docId];
      const mc = matchCount[docId];
      const shared = mc >= 3
        ? [qTerms[top0[docId]].w, qTerms[top1[docId]].w, qTerms[top2[docId]].w]
        : [qTerms[top0[docId]].w, qTerms[top1[docId]].w];
      out.push({ url: d.url, title: d.title, highlight: d.h, shared });
    }
  } else {
    const candIds: number[] = [];
    const candScores: number[] = [];
    for (let i = 0; i < touchedLen; i++) {
      const docId = touched[i];
      const c = matchCount[docId];
      if (c >= 3 || (c === 2 && hasRepeat[docId])) {
        candIds.push(docId);
        candScores.push(scoreSum[docId] / docs[docId].sqrtWords);
      }
    }
    if (candIds.length > 0) {
      const order = new Array<number>(candIds.length);
      for (let i = 0; i < candIds.length; i++) order[i] = i;
      order.sort((a, b) => candScores[b] - candScores[a] || docs[candIds[b]].h.at - docs[candIds[a]].h.at);
      const perPage = new Map<string, number>();
      for (let i = 0; i < order.length; i++) {
        if (out.length >= limit) break;
        const docId = candIds[order[i]];
        const d = docs[docId];
        const c = perPage.get(d.key) ?? 0;
        if (c >= 2) continue;
        perPage.set(d.key, c + 1);
        const mc = matchCount[docId];
        const shared = mc >= 3
          ? [qTerms[top0[docId]].w, qTerms[top1[docId]].w, qTerms[top2[docId]].w]
          : [qTerms[top0[docId]].w, qTerms[top1[docId]].w];
        out.push({ url: d.url, title: d.title, highlight: d.h, shared });
      }
    }
  }

  // Sparse reset so typed arrays stay clean with zero allocation.
  for (let i = 0; i < touchedLen; i++) {
    const docId = touched[i];
    matchCount[docId] = 0;
    scoreSum[docId] = 0;
    hasRepeat[docId] = 0;
  }
  return out;
}

/** A new highlight id. */
export function highlightId(now = Date.now(), rnd = Math.random): string {
  return `h${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
}
