// `kept.items` v1, the provider side: what the Browser keeps (bookmarks, and with Labs' Gathered highlights on, the pages
// a person marked passages on) as rows another app (Notes) can list and open in the Browser. The actions are
// `browser.kept.list.v1` and `browser.kept.about.v1` in ../worker.ts; this file is the pure part they share.
//
// Pure: no SDK, no DOM and no `URL` (the worker runs in QuickJS, which has none). Address rules follow Notes'
// `about/match.ts` `parseAddress`, so a page is "the same page" here exactly when Notes would say so.
//
// What may leave: a bookmark's title, the host it is on (as the Bookmarks page shows it), its folder name, when it was
// added and its address (only in `open.params`, re-checked); a highlighted page's title, the first highlight's text and
// how many there are. Never: history, open tabs, a reader's own note beside a highlight, where a page came from, a
// bookmark made in a private tab (`Bookmark.private`), any address that is not a plain http(s) address.
import type { Bookmark, BookmarksState } from "./types";
import { inReadingOrder, quoteOf, type Highlight, type HighlightPart } from "./highlights";

// ---------------------------------------------------------------- limits (the spec's)

export const KEPT_LIMITS = { id: 128, title: 200, snippet: 300, badge: 24, label: 40, params: 1024 } as const;
export const LIST_DEFAULT = 50;
export const LIST_MAX = 100;
export const ABOUT_DEFAULT = 10;
export const ABOUT_MAX = 50;
/** "Bookmarks from this site" shows at most this many rows, with the true total. */
export const SITE_CAP = 5;

/** The Browser's main view: `{ url }` opens that address (or shows the tab already on it), as any app's hand-off does. */
export const KEPT_VIEW = "main";

export interface KeptSource { id: string; label: string; icon?: string; count?: number; private?: boolean }
export interface KeptItem {
  id: string; source: string; title: string; snippet?: string; badge?: string; scope?: string;
  updatedAt?: number; pinned?: boolean; open: { view: string; params?: Record<string, unknown> };
}
export interface KeptList { sources: KeptSource[]; items: KeptItem[]; total?: number; nextCursor?: string }
export interface KeptSection { id: string; label: string; total: number; items: KeptItem[] }

// ---------------------------------------------------------------- addresses (Notes' rules)

/** A web address taken apart for comparing (the same fields and rules as Notes' `Address`). */
export interface Address {
  /** `scheme://host[:port]`, lower case, default port dropped. */
  origin: string;
  /** The path, `/` when empty, no trailing slash otherwise, percent escapes in upper case. Case is kept. */
  path: string;
  /** `origin + path`. */
  key: string;
  /** The query with tracking parameters dropped and the rest sorted; "" for none. */
  query: string;
  /** The host alone, lower case, no port. */
  host: string;
  /** `host[:port]` as shown: no scheme, no default port. */
  authority: string;
}

export const MAX_ADDRESS = 2048;
const TRACKING = /^(utm_[a-z0-9_]*|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;
const DEFAULT_PORT: Readonly<Record<string, string>> = { http: "80", https: "443" };

const normalQuery = (raw: string) => raw.split("&").filter((p) => p && !TRACKING.test(p.split("=")[0] ?? "")).sort().join("&");

/**
 * An http(s) address, normalised as Notes does: scheme and host lower case, a default port (80, 443) and a trailing dot on
 * the host dropped, an empty path read as `/`, trailing slashes dropped, percent escapes upper-cased (`%28`/`%29` read as
 * parentheses), the fragment dropped. Null for anything else: another scheme (javascript:, data:, file:, mini:), user info
 * (`https://github.com@evil.example/`), white space, control characters or a backslash, no host, a port that is not a
 * number, or more than `MAX_ADDRESS` characters. `www.` is another host and http another origin than https.
 */
export function parseAddress(raw: unknown): Address | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (!s || s.length > MAX_ADDRESS || /[\s\u0000-\u001f\u007f-\u009f\\]/.test(s)) return null;
  const m = /^(https?):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(s);
  if (!m) return null;
  const scheme = (m[1] ?? "").toLowerCase();
  const raw2 = m[2] ?? "";
  if (!raw2 || raw2.includes("@")) return null;
  let host = raw2;
  let port = "";
  const v6 = raw2.startsWith("[");
  if (v6 && !raw2.includes("]")) return null;
  const colon = v6 ? raw2.indexOf("]:") + 1 : raw2.lastIndexOf(":");
  if (colon > 0) { host = raw2.slice(0, colon); port = raw2.slice(colon + 1); }
  if (!/^\d{0,5}$/.test(port)) return null;
  host = host.toLowerCase().replace(/\.$/, "");
  if (!host || (!v6 && !/^[^\s:/?#[\]@]+$/.test(host))) return null;
  port = port.replace(/^0+(?=\d)/, "");
  const authority = `${host}${port && port !== DEFAULT_PORT[scheme] ? `:${port}` : ""}`;
  const origin = `${scheme}://${authority}`;
  const path = (m[3] || "/").replace(/\/+$/, "").replace(/%[0-9a-f]{2}/gi, (e) => (/^%2[89]$/.test(e) ? (e === "%28" ? "(" : ")") : e.toUpperCase())) || "/";
  return { origin, path, key: origin + path, query: normalQuery(m[4] ?? ""), host, authority };
}

/**
 * The same page: equal origin and path (after `parseAddress`), and the query equal (tracking parameters aside, in any
 * order) or absent on either side. The fragment never counts. So `/watch?v=a` and `/watch?v=b` are two pages, and `/watch`
 * is the same page as either. A host is never matched by substring: `github.com.evil.example` is another host, and an
 * address inside a query (`evil.example/?u=https://github.com/x`) is that page's query, nothing more.
 */
export function samePage(a: Address, b: Address): boolean {
  return a.key === b.key && (!a.query || !b.query || a.query === b.query);
}

/** The same site: equal origin (scheme, host and port after `parseAddress`). */
export const sameSite = (a: Address, b: Address): boolean => a.origin === b.origin;

// ---------------------------------------------------------------- plain text

/** Plain text on one line: control and direction-override characters out, white space folded, cut to `max` with "…". */
export function plain(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let cut = t.slice(0, max - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** How many bytes `s` takes as UTF-8 (QuickJS has no TextEncoder). */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/**
 * Where a row opens: the Browser's main view with the stored address, only when it is a plain http(s) address
 * (`parseAddress`) and the params fit the spec's 1 KB. Null otherwise, and the row is left out.
 */
export function openAt(url: string): KeptItem["open"] | null {
  if (!/^https?:\/\//i.test(url) || !parseAddress(url)) return null;
  const params = { url };
  return utf8Length(JSON.stringify(params)) <= KEPT_LIMITS.params ? { view: KEPT_VIEW, params } : null;
}

/** A stable id from text (two FNV-1a passes, 16 hex digits). */
function hashId(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- what may be listed

/** A row with the address it is about (kept here for matching; never sent except as `open.params.url`). */
interface Row { item: KeptItem; address: Address; at: number }

/** A highlighted page as stored, read leniently: the store's own reader needs `URL`, which the worker does not have. */
interface PageRow { url: string; title: string; highlights: Highlight[]; updatedAt: number }

/** Bookmarks that may leave the Browser: a plain http(s) address, an id within the limit, not made in a private tab. */
export function bookmarkRows(state: BookmarksState | null | undefined): Row[] {
  const folders = new Map((Array.isArray(state?.folders) ? state!.folders : []).map((f) => [f?.id, f?.name]));
  const rows: Row[] = [];
  for (const b of Array.isArray(state?.items) ? state!.items : []) {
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
    const open = address && openAt(p.url);
    if (!address || !open) continue;
    const first = inReadingOrder(p.highlights)[0];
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

/** Each highlight on the pages that are `subject`, as its own row (for "Highlights on this page"), in reading order. */
function highlightsOn(raw: unknown, subject: Address): KeptItem[] {
  const out: KeptItem[] = [];
  const pages = readPages(raw).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const p of pages) {
    const address = parseAddress(p.url);
    const open = address && samePage(address, subject) ? openAt(p.url) : null;
    if (!address || !open) continue;
    const pageTitle = plain(p.title, KEPT_LIMITS.snippet);
    for (const h of inReadingOrder(p.highlights)) {
      const title = plain(quoteOf(h), KEPT_LIMITS.title);
      const id = `${pageId(address)}-${hashId(h.id)}`;
      if (!title) continue;
      out.push({ id, source: "highlights", title, ...(pageTitle ? { snippet: pageTitle } : {}), ...(h.at ? { updatedAt: h.at } : {}), open });
    }
  }
  return out;
}

// ---------------------------------------------------------------- the two answers

export interface KeptInputs {
  bookmarks: BookmarksState | null | undefined;
  /** The stored `browser.highlights`, or undefined when highlights may not be shown (Labs off, or a caller that may not see them). */
  highlights?: unknown;
}

const newestFirst = (a: Row, b: Row) => b.at - a.at || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0);

/** The sources: Bookmarks always; Highlights only when they may be shown and there is at least one page. */
export function keptSources(bookmarks: Row[], highlights: Row[] | null): KeptSource[] {
  const out: KeptSource[] = [{ id: "bookmarks", label: "Bookmarks", icon: "bookmark", count: bookmarks.length }];
  if (highlights && highlights.length) out.push({ id: "highlights", label: "Highlights", icon: "reader", count: highlights.length });
  return out;
}

/** The words of a query, lower case; a row matches when every word is in its title or its address. */
const wordsOf = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

export interface ListInput { source?: string; query?: string; limit: number; offset: number }

/** `browser.kept.list.v1`'s answer for checked input. */
export function keptList(inputs: KeptInputs, input: ListInput): KeptList {
  const bm = bookmarkRows(inputs.bookmarks);
  const hl = inputs.highlights === undefined ? null : highlightRows(inputs.highlights);
  const sources = keptSources(bm, hl);
  const known = new Set(sources.map((s) => s.id));
  let rows = input.source ? (known.has(input.source) ? (input.source === "bookmarks" ? bm : hl ?? []) : []) : [...bm, ...(hl ?? [])];
  const words = wordsOf(input.query ?? "");
  if (words.length) {
    rows = rows.filter((r) => {
      const hay = `${r.item.title} ${r.address.origin}${r.address.path}${r.address.query ? `?${r.address.query}` : ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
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

// ---------------------------------------------------------------- paging

/** An opaque cursor: where the next page starts. */
export const cursorAt = (offset: number) => `k1.${offset.toString(36)}`;

/** The offset a cursor this provider gave stands for, or null when it is not one. */
export function offsetOf(cursor: string): number | null {
  const m = /^k1\.([0-9a-z]{1,8})$/.exec(cursor);
  if (!m) return null;
  const n = parseInt(m[1]!, 36);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
