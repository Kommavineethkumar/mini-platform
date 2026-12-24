// `kept.items` v1, the provider side: what the Browser keeps (bookmarks, and with Labs' Gathered highlights on, the pages
// a person marked passages on, and the pages waiting on Read later) as rows another app (Notes) can list and open in the Browser. The actions are
// `browser.kept.list.v1`, `browser.kept.about.v1` and `browser.kept.item.v1` in ../worker.ts; this file is the pure part they share.
//
// Pure: no SDK, no DOM and no `URL` (the worker runs in QuickJS, which has none). Address rules follow Notes'
// `about/match.ts` `parseAddress`, so a page is "the same page" here exactly when Notes would say so.
//
// What may leave: a bookmark's title, the host it is on (as the Bookmarks page shows it), its folder name, when it was
// added and its address (only in `open.params`, re-checked); a highlighted page's title, the first highlight's text (also in
// `open.params.quote`, so the row opens at the passage) and how many there are; a page waiting on Read later: its title, host, address and when it was saved. Only when asked for by its words (`query`): the line of a
// highlight, of the person's own note beside it or of a page's saved copy where those words stand (`match`). Only when one
// highlight is asked for (`item`): its whole text and that note. Never: history, open tabs, where a page came from, a
// bookmark made in a private tab (`Bookmark.private`), any address that is not a plain http(s) address.
import {
  keptHashId as hashId,
  keptHasAll,
  keptMatchIn,
  keptPlain as plain,
  keptQueryWords,
  keptUtf8Length as utf8Length,
  MAX_KEPT_ADDRESS as MAX_ADDRESS,
  parseKeptAddress as parseAddress,
  sameKeptPage as samePage,
  sameKeptSite as sameSite,
  type KeptAddress as Address,
  type KeptDetail,
  type KeptItem,
  type KeptList,
  type KeptSection,
  type KeptSource,
} from "@mini/sdk/kept";
import type { Bookmark, BookmarksState } from "./types";
import { inReadingOrder, quoteOf, type Highlight, type HighlightPart } from "./highlights";

export { MAX_ADDRESS, parseAddress, plain, samePage, sameSite, type Address, type KeptItem, type KeptList, type KeptSection, type KeptSource };

// ---------------------------------------------------------------- limits (the spec's)

export const KEPT_LIMITS = { id: 128, title: 200, snippet: 300, badge: 24, label: 40, params: 1024 } as const;
export const LIST_DEFAULT = 50;
export const LIST_MAX = 100;
export const ABOUT_DEFAULT = 10;
export const ABOUT_MAX = 50;
/** "Bookmarks from this site" shows at most this many rows, with the true total. */
export const SITE_CAP = 5;

/** The Browser's main view: `{ url, quote? }` opens that address (or shows the tab already on it), at the quoted words when given. */
export const KEPT_VIEW = "main";

/** The most of a highlight's words a row carries: enough to find the passage, small enough for the 1 KB of params. */
const QUOTE_MAX = 300;

/** The start of a passage as one line of whole words, at most `max` characters: words to look for, so nothing is added at a cut. */
function quoteStart(text: string, max: number): string {
  // `plain` folds the text but ends a cut with an ellipsis, which the page does not have: it is given room, and cut here.
  const one = plain(text.slice(0, max * 8), max * 8);
  if (one.length <= max) return one;
  const cut = one.slice(0, max), at = cut.lastIndexOf(" ");
  return (at > 0 ? cut.slice(0, at) : cut.replace(/[\ud800-\udbff]$/, "")).trim();
}

/**
 * Where a row opens: the Browser's main view with the stored address, only when it is a plain http(s) address
 * (`parseAddress`) and the params fit the spec's 1 KB. Null otherwise, and the row is left out. With `quote` (a highlight's
 * words) the page opens at the passage; what does not fit is cut, and an address that leaves no room opens the page alone.
 */
export function openAt(url: string, quote = ""): KeptItem["open"] | null {
  if (!/^https?:\/\//i.test(url) || !parseAddress(url)) return null;
  const fits = (params: Record<string, string>) => utf8Length(JSON.stringify(params)) <= KEPT_LIMITS.params;
  for (let max = QUOTE_MAX; quote && max >= 24; max = Math.floor(max / 2)) {
    const words = quoteStart(quote, max);
    if (!words) break;
    if (fits({ url, quote: words })) return { view: KEPT_VIEW, params: { url, quote: words } };
  }
  return fits({ url }) ? { view: KEPT_VIEW, params: { url } } : null;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- what may be listed

/** A row with the address it is about (kept here for matching; never sent except as `open.params.url`). */
interface Row { item: KeptItem; address: Address; at: number }

/** The address as a search looks in it. */
const placeWords = (a: Address): string => `${a.origin}${a.path}${a.query ? `?${a.query}` : ""}`;

/** A highlighted page as stored, read leniently: the store's own reader needs `URL`, which the worker does not have. */
interface PageRow { url: string; title: string; highlights: Highlight[]; updatedAt: number }

/** Bookmarks that may leave the Browser: a plain http(s) address, an id within the limit, not made in a private tab. */
export function bookmarkRows(state: BookmarksState | null | undefined): Row[] {
  const folders = new Map((Array.isArray(state?.folders) ? state.folders : []).map((f) => [f?.id, f?.name]));
  const rows: Row[] = [];
  for (const b of Array.isArray(state?.items) ? state.items : []) {
    const row = bookmarkRow(b, folders);
    if (row) rows.push(row);
  }
  return rows;
}

function bookmarkRow(b: Bookmark | null | undefined, folders: Map<unknown, unknown>): Row | null {
  if (!b || typeof b !== "object" || b.private) return null;
  if (typeof b.id !== "string" || !b.id || b.id.length > KEPT_LIMITS.id || typeof b.url !== "string") return null;
  const address = parseAddress(b.url);
  const open = address && openAt(b.url);
  if (!address || !open) return null;
  const shown = address.authority.replace(/^www\./, "");
  const folder = b.folder ? plain(folders.get(b.folder), KEPT_LIMITS.badge) : "";
  const at = typeof b.addedAt === "number" && Number.isFinite(b.addedAt) ? b.addedAt : 0;
  // A bookmark saved without a name is named by its address (core/bookmarks.ts); the row shows the host instead.
  const named = typeof b.title === "string" && b.title.trim() !== b.url.trim() ? plain(b.title, KEPT_LIMITS.title) : "";
  const item: KeptItem = {
    id: b.id, source: "bookmarks", title: named || plain(shown, KEPT_LIMITS.title),
    snippet: plain(shown, KEPT_LIMITS.snippet), ...(folder ? { badge: folder } : {}), ...(at ? { updatedAt: at } : {}), open,
  };
  return { item, address, at };
}

function readPages(raw: unknown): PageRow[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const out: PageRow[] = [];
  for (const v of Object.values(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const p = v as Record<string, unknown>;
    if (typeof p.url !== "string" || !Array.isArray(p.items)) continue;
    const highlights = (p.items as unknown[]).filter((h): h is Highlight => {
      const x = h as Partial<Highlight> | null;
      return !!x && typeof x === "object" && typeof x.id === "string" && Array.isArray(x.parts) && x.parts.length > 0
        && x.parts.every((part: Partial<HighlightPart>) => !!part && typeof part.text === "string" && Number.isInteger(part.block) && Number.isInteger(part.start));
    });
    if (!highlights.length) continue;
    out.push({ url: p.url, title: typeof p.title === "string" ? p.title : "", highlights, updatedAt: typeof p.updatedAt === "number" && Number.isFinite(p.updatedAt) ? p.updatedAt : 0 });
  }
  return out;
}

const pageId = (address: Address) => `hl-${hashId(address.query ? `${address.key}?${address.query}` : address.key)}`;

/** Highlighted pages as rows: one per page, the title, the first passage in reading order, and how many there are. */
export function highlightRows(raw: unknown): Row[] {
  const rows: Row[] = [];
  for (const p of readPages(raw)) {
    const address = parseAddress(p.url);
    const first = inReadingOrder(p.highlights)[0];
    const open = address && openAt(p.url, first && quoteOf(first));
    if (!address || !open) continue;
    const snippet = first ? plain(quoteOf(first), KEPT_LIMITS.snippet) : "";
    rows.push({
      item: {
        id: pageId(address), source: "highlights", title: plain(p.title, KEPT_LIMITS.title) || plain(address.authority.replace(/^www\./, ""), KEPT_LIMITS.title),
        ...(snippet ? { snippet } : {}), badge: plural(p.highlights.length, "highlight"), ...(p.updatedAt ? { updatedAt: p.updatedAt } : {}), open,
      },
      address, at: p.updatedAt,
    });
  }
  return rows;
}

/** The stored Read later list, read leniently (its own reader needs `URL`): the pages still waiting to be read. */
export interface WaitingPage { id: string; url: string; title: string; addedAt: number; profile?: string; /** Its words are kept too (core/laterCopy.ts). */ copied?: true }
export function waitingPages(raw: unknown): WaitingPage[] {
  const list = raw && typeof raw === "object" && (raw as { v?: unknown }).v === 1 ? (raw as { items?: unknown }).items : undefined;
  return (Array.isArray(list) ? list : []).flatMap((x: unknown) => {
    const r = x && typeof x === "object" ? x as Record<string, unknown> : {};
    if (typeof r.id !== "string" || !r.id || r.id.length > KEPT_LIMITS.id || typeof r.url !== "string" || r.readAt !== undefined) return [];
    return [{
      id: r.id, url: r.url, title: typeof r.title === "string" ? r.title : "", addedAt: typeof r.addedAt === "number" && Number.isFinite(r.addedAt) ? r.addedAt : 0,
      ...(typeof r.profile === "string" ? { profile: r.profile } : {}), ...(typeof r.copyAt === "number" ? { copied: true as const } : {}),
    }];
  });
}

/** Pages waiting on Read later as rows. */
export function laterRows(raw: unknown): Row[] {
  return waitingPages(raw).flatMap((p) => {
    const address = parseAddress(p.url), open = address && openAt(p.url);
    if (!address || !open) return [];
    const shown = plain(address.authority.replace(/^www\./, ""), KEPT_LIMITS.title);
    return [{ item: { id: p.id, source: "later", title: plain(p.title, KEPT_LIMITS.title) || shown, snippet: shown, ...(p.addedAt ? { updatedAt: p.addedAt } : {}), open }, address, at: p.addedAt }];
  });
}

/** One highlight as a row of its own: its words, and the page's title beside them. */
interface Passage { item: KeptItem; quote: string; note: string; address: Address; page: string }
function passagesOf(p: PageRow, address: Address): Passage[] {
  const page = plain(p.title, KEPT_LIMITS.snippet);
  return inReadingOrder(p.highlights).flatMap((h) => {
    const quote = quoteOf(h), title = plain(quote, KEPT_LIMITS.title), open = openAt(p.url, quote);
    if (!title || !open) return [];
    const item: KeptItem = { id: `${pageId(address)}-${hashId(h.id)}`, source: "highlights", title, ...(page ? { snippet: page } : {}), ...(h.at ? { updatedAt: h.at } : {}), open };
    return [{ item, quote, note: typeof h.note === "string" ? h.note : "", address, page }];
  });
}
const allPassages = (raw: unknown): Passage[] => readPages(raw).flatMap((p) => { const address = parseAddress(p.url); return address ? passagesOf(p, address) : []; });

/** Each highlight on the pages that are `subject`, as its own row (for "Highlights on this page"), in reading order. */
const highlightsOn = (raw: unknown, subject: Address): KeptItem[] =>
  readPages(raw).sort((a, b) => b.updatedAt - a.updatedAt).flatMap((p) => { const address = parseAddress(p.url); return address && samePage(address, subject) ? passagesOf(p, address).map((x) => x.item) : []; });

/** The highlights a search finds by their own words or the person's note on them, with the line where the words stand. */
function passagesWith(raw: unknown, words: readonly string[]): Row[] {
  return allPassages(raw).flatMap(({ item, quote, note, address, page }) => {
    const own = `${quote} ${note}`.toLowerCase();
    if (!words.some((w) => own.includes(w)) || !keptHasAll(`${own} ${page} ${placeWords(address)}`, words)) return [];
    const match = keptMatchIn(`${item.title} ${item.snippet ?? ""}`, words, [{ text: quote }, { text: note, label: "Your note" }]);
    return [{ item: { ...item, ...(match ? { match } : {}) }, address, at: item.updatedAt ?? 0 }];
  });
}

// ---------------------------------------------------------------- the answers

export interface KeptInputs {
  bookmarks: BookmarksState | null | undefined;
  /** The stored `browser.highlights`, or undefined when highlights may not be shown (Labs off, or a caller that may not see them). */
  highlights?: unknown;
  /** The stored Read later list, or undefined for a caller that may not see it. */
  later?: unknown;
  /** By the id of a page on Read later: the line of its saved copy where the words searched for stand (../keptCopies.ts). */
  copies?: ReadonlyMap<string, string>;
}

const newestFirst = (a: Row, b: Row) => b.at - a.at || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0);

/** The sources: Bookmarks always; Highlights and Read later only when they may be shown and there is at least one page. */
export function keptSources(bookmarks: Row[], highlights: Row[] | null, later: Row[] = []): KeptSource[] {
  const out: KeptSource[] = [{ id: "bookmarks", label: "Bookmarks", icon: "bookmark", count: bookmarks.length }];
  if (highlights?.length) out.push({ id: "highlights", label: "Highlights", icon: "reader", count: highlights.length });
  if (later.length) out.push({ id: "later", label: "Read later", icon: "book", count: later.length });
  return out;
}

/** Pages waiting on Read later that have a saved copy and are not found by their title or address: their words are worth reading. */
export const copiesToSearch = (later: unknown, query: string): string[] => {
  const words = keptQueryWords(query), copied = new Set(waitingPages(later).flatMap((p) => (p.copied ? [p.id] : [])));
  return words.length ? laterRows(later).filter((r) => copied.has(r.item.id) && !byName(r, words)).sort(newestFirst).map((r) => r.item.id) : [];
};
const byName = (r: Row, words: readonly string[]): boolean => keptHasAll(`${r.item.title} ${placeWords(r.address)}`, words);

export interface ListInput { source?: string; query?: string; limit: number; offset: number }

/** `browser.kept.list.v1`'s answer for checked input. */
export function keptList(inputs: KeptInputs, input: ListInput): KeptList {
  const bm = bookmarkRows(inputs.bookmarks);
  const hl = inputs.highlights === undefined ? null : highlightRows(inputs.highlights);
  const later = inputs.later === undefined ? [] : laterRows(inputs.later);
  const sources = keptSources(bm, hl, later);
  const of: Record<string, Row[]> = { bookmarks: bm, highlights: hl ?? [], later };
  let rows = input.source ? (sources.some((s) => s.id === input.source) ? of[input.source] ?? [] : []) : [...bm, ...(hl ?? []), ...later];
  const words = keptQueryWords(input.query);
  if (words.length) {
    // By title or address; and by what is in it: each highlight as a row of its own, and a page by its saved copy.
    const inside = (r: Row): Row[] => { const match = r.item.source === "later" ? inputs.copies?.get(r.item.id) : undefined; return match ? [{ ...r, item: { ...r.item, match } }] : []; };
    rows = rows.flatMap((r) => (byName(r, words) ? [r] : inside(r)));
    if (hl && (!input.source || input.source === "highlights")) rows.push(...passagesWith(inputs.highlights, words));
  }
  rows.sort(newestFirst);
  const page = rows.slice(input.offset, input.offset + input.limit);
  const end = input.offset + page.length;
  return { sources, items: page.map((r) => r.item), total: rows.length, ...(end < rows.length ? { nextCursor: cursorAt(end) } : {}) };
}

/** `browser.kept.about.v1` for a page. Only non-empty sections; an address that is not plain http(s) has none. */
export function keptAboutPage(inputs: KeptInputs, url: unknown, limit: number): { sections: KeptSection[] } {
  const subject = parseAddress(url);
  if (!subject) return { sections: [] };
  const bm = bookmarkRows(inputs.bookmarks).sort(newestFirst);
  const here = bm.filter((r) => samePage(r.address, subject));
  const site = bm.filter((r) => sameSite(r.address, subject) && !here.includes(r));
  const sections: KeptSection[] = [];
  if (here.length) sections.push({ id: "bookmark", label: "Bookmark", total: here.length, items: here.slice(0, limit).map((r) => r.item) });
  if (site.length) sections.push({ id: "site-bookmarks", label: "Bookmarks from this site", total: site.length, items: site.slice(0, Math.min(SITE_CAP, limit)).map((r) => r.item) });
  if (inputs.highlights !== undefined) {
    const marks = highlightsOn(inputs.highlights, subject);
    if (marks.length) sections.push({ id: "highlights", label: "Highlights on this page", total: marks.length, items: marks.slice(0, limit) });
  }
  return { sections };
}

/** `browser.kept.item.v1`: the row again; for a highlight its whole words, and the person's note on it as a fact. */
export function keptItem(inputs: KeptInputs, asked: { source: string; id: string } | null): KeptDetail {
  const row = (rows: Row[]): KeptDetail => ({ item: rows.find((r) => r.item.id === asked?.id)?.item ?? null });
  if (asked?.source === "bookmarks") return row(bookmarkRows(inputs.bookmarks));
  if (asked?.source === "later" && inputs.later !== undefined) return row(laterRows(inputs.later));
  if (asked?.source !== "highlights" || inputs.highlights === undefined) return { item: null };
  const passages = allPassages(inputs.highlights), page = highlightRows(inputs.highlights).find((r) => r.item.id === asked.id);
  // A page is listed by its first highlight, so that one is what its row had to cut.
  const it = passages.find((p) => (page ? p.item.id.startsWith(`${asked.id}-`) : p.item.id === asked.id));
  if (!it) return { item: null };
  const note = plain(it.note, FACT_MAX);
  const facts = [...(it.page ? [{ label: "Page", value: plain(it.page, FACT_MAX) }] : []), ...(note ? [{ label: "Your note", value: note }] : [])];
  return { item: page?.item ?? it.item, text: it.quote, ...(facts.length ? { facts } : {}) };
}
const FACT_MAX = 200;

// ---------------------------------------------------------------- paging

/** An opaque cursor: where the next page starts. */
export const cursorAt = (offset: number) => `k1.${offset.toString(36)}`;

/** The offset a cursor this provider gave stands for, or null when it is not one. */
export function offsetOf(cursor: string): number | null {
  const m = /^k1\.([0-9a-z]{1,8})$/.exec(cursor);
  if (!m) return null;
  const n = parseInt(m[1] ?? "", 36);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
