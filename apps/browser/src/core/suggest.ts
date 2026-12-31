// Omnibox suggestions: open tabs, bookmarks, history, search. One ranked list.
import { looksLikeJob } from "./jobs";
import type { SiteScope } from "./siteSearch";
import type { TeamFind } from "./teamFind";
import type { Bookmark, HistoryEntry, SearchChoice, Tab } from "./types";
import { hostOf, parseInput, parseUrl, readableAddress, readableUrl, searchName, searchUrl, unicodeHost, urlKey } from "./url";

export type SuggestKind = "tab" | "bookmark" | "history" | "url" | "search" | "ask" | "job" | "site" | "team";
export interface Suggestion {
  kind: SuggestKind;
  title: string;
  url: string;
  /** Right-aligned label: "Open tab", "History", "Bookmark", "Search Google" (the engine's name), "Go", "Ask Mini", "In the background", "Press Tab" */
  label: string;
  /** Secondary text after the title (host, folder, time) */
  sub?: string;
  score: number;
  top?: boolean;
  tabId?: string;
  /** On a "site" row: picking it keeps the field open and searches this site (core/siteSearch.ts). */
  site?: SiteScope;
  /** On a "team" row: it is the page of the very "go/name" that was typed, so Enter opens it (core/teamLinks.ts). */
  link?: true;
}

export interface SuggestInput {
  tabs: Tab[];
  history: HistoryEntry[];
  bookmarks: Bookmark[];
  engine: SearchChoice;
  /** Pages the team collected (core/teamFind.ts), offered under the person's own. */
  team?: readonly TeamFind[];
  now?: number;
  /** current tab id: excluded from "switch to tab" rows */
  currentTab?: string | null;
  /** private browsing: only offer open private tabs from this mode; history is not offered */
  limit?: number;
  /** Mini can do a job from here while the person keeps browsing (not in a private or an agent's tab): offered under words that read as one. */
  jobs?: boolean;
}

/** At most this many of the team's pages under what was typed. */
export const TEAM_FINDS = 3;
const KIND_BASE: { tab: number; bookmark: number; history: number } = { tab: 70, bookmark: 60, history: 40 };

function tokens(q: string) { return q.toLowerCase().split(/\s+/).filter(Boolean); }

/** How well a title/url matches; -1 when not all tokens match. */
export function matchScore(q: string, title: string, url: string): number {
  const toks = tokens(q);
  if (!toks.length) return 0;
  return scoreOf(toks, q.trim().toLowerCase(), title.toLowerCase(), urlKey(url), hostOf(url).toLowerCase());
}

function isWordSep(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 45 || code === 95 || code === 47 || code === 46 || code === 58;
}

/** `matchScore` on a query split once and a page parsed once: `t` is the lowercased title, `host` the lowercased host. */
function scoreOf(toks: string[], joined: string, t: string, key: string, host: string, hay?: string): number {
  const n = toks.length;
  const [firstTok] = toks;
  if (n === 1 && firstTok !== undefined) {
    const tok = firstTok;
    if (hay !== undefined && hay.indexOf(tok) < 0) return -1;
    const inTitle = t.indexOf(tok);
    const inUrl = key.indexOf(tok);
    if (inTitle < 0 && inUrl < 0) return -1;
    let score = 0;
    if (host.startsWith(tok)) score += 30;
    else if (host.indexOf(tok) >= 0) score += 14;
    if (inTitle === 0) score += 24;
    else if (inTitle > 0 && isWordSep(t.charCodeAt(inTitle - 1))) score += 14;
    else if (inTitle > 0) score += 5;
    if (inUrl === 0) score += 12;
    else if (inUrl > 0) score += 4;
    if (key.startsWith(joined)) score += 30;
    if (t.startsWith(joined)) score += 15;
    return score;
  }
  // Reject non-matching pages from last token first (most recently typed / most selective) before scoring host or boundaries.
  if (hay !== undefined) {
    for (let i = n - 1; i >= 0; i--) {
      const tok = toks[i];
      if (tok !== undefined && hay.indexOf(tok) < 0) return -1;
    }
  } else {
    for (let i = n - 1; i >= 0; i--) {
      const tok = toks[i];
      if (tok !== undefined && t.indexOf(tok) < 0 && key.indexOf(tok) < 0) return -1;
    }
  }
  let score = 0;
  for (let i = 0; i < n; i++) {
    const tok = toks[i];
    const inTitle = t.indexOf(tok);
    const inUrl = key.indexOf(tok);
    if (inTitle < 0 && inUrl < 0) return -1;
    if (host.startsWith(tok)) score += 30;
    else if (host.indexOf(tok) >= 0) score += 14;
    if (inTitle === 0) score += 24;
    else if (inTitle > 0 && isWordSep(t.charCodeAt(inTitle - 1))) score += 14;
    else if (inTitle > 0) score += 5;
    if (inUrl === 0) score += 12;
    else if (inUrl > 0) score += 4;
  }
  // The whole query as a prefix of the URL is the strongest sign of intent ("tauri v2" -> v2.tauri.app/..).
  if (key.startsWith(joined)) score += 30;
  if (t.startsWith(joined)) score += 15;
  return score;
}

/**
 * The best `limit` of `rows` (already in order), with at most half of them from one site while other sites match too: forty tabs
 * of one site never push the page that was meant out of the list. Order is kept, and one site alone still fills it.
 */
function mixSites(rows: readonly Suggestion[], limit: number): Suggestion[] {
  if (limit <= 0 || rows.length <= limit) return rows.slice(0, Math.max(0, limit));
  const most = Math.ceil(limit / 2), seen = new Map<string, number>(), over: number[] = [], kept: number[] = [];
  for (let i = 0; i < rows.length && kept.length < limit; i++) {
    const site = rows[i]?.sub ?? "", n = seen.get(site) ?? 0;
    if (site && n >= most) { over.push(i); continue; }
    seen.set(site, n + 1);
    kept.push(i);
  }
  return [...kept, ...over.slice(0, limit - kept.length)].sort((a, b) => a - b).flatMap((i) => rows[i] ?? []);
}

function rel(h: HistoryEntry, now: number): number {
  const days = Math.max(0, (now - h.visitedAt) / 86_400_000);
  return 10 * Math.exp(-days / 7);
}

/** At most this many of the newest visits are searched per keystroke (the Browser keeps `HISTORY_CAP`, 5,000). */
export const HISTORY_SCAN_MAX = 5000;

/** Keep page keys case-sensitive in the path and query; ranking can still ignore case. */
export interface Addr { key: string; matchKey: string; host: string; lowHost: string }
// Keep repeated keystrokes cheap without retaining closed tabs, removed bookmarks or typed queries.
// The history index already owns the addresses for its current list.
const addrs = new WeakMap<Tab | Bookmark, { url: string; addr: Addr; title: string; lowTitle: string; hay: string }>();
export function addrOf(url: string, owner?: Tab | Bookmark): Addr {
  const cached = owner && addrs.get(owner);
  if (cached && cached.url === url) return cached.addr;
  const parsed = parseUrl(url);
  const host = parsed ? (parsed.host.startsWith("www.") ? parsed.host.slice(4) : parsed.host) : "";
  const lowHost = host.toLowerCase();
  const path = parsed ? (parsed.pathname.endsWith("/") ? parsed.pathname.slice(0, -1) : parsed.pathname) : "";
  const key = parsed ? lowHost + path + parsed.search : url;
  // Matched as it is read and typed ("bücher.de/straße"); `key` stays as the engine writes it.
  const addr = { key, matchKey: readableAddress(key).toLowerCase(), host, lowHost: unicodeHost(lowHost) };
  if (owner) {
    const lowTitle = owner.title.toLowerCase();
    addrs.set(owner, { url, addr, title: owner.title, lowTitle, hay: `${lowTitle}\0${addr.matchKey}` });
  }
  return addr;
}

function ownerMetaOf(owner: Tab | Bookmark): { lowTitle: string; hay: string } {
  const cached = addrs.get(owner)!;
  if (cached.title === owner.title) return cached;
  const lowTitle = owner.title.toLowerCase();
  cached.title = owner.title;
  cached.lowTitle = lowTitle;
  cached.hay = `${lowTitle}\0${cached.addr.matchKey}`;
  return cached;
}

/** One page of history: its newest visit, how many visits it has, and its parsed address. */
export interface Page { h: HistoryEntry; n: number; a: Addr; t: string; hay?: string }

/**
 * History grouped by page for the last list seen. `byKey` is in order of each page's newest visit, oldest first (so a
 * revisit moves its page to the end); `pages` is that order reversed, made when asked.
 */
interface PageIndex { list: readonly HistoryEntry[]; window: readonly HistoryEntry[]; byKey: Map<string, Page>; pages: Page[] | null }
let index: PageIndex | null = null;

const windowOf = (list: readonly HistoryEntry[]) => list.length > HISTORY_SCAN_MAX ? list.slice(-HISTORY_SCAN_MAX) : list;

function buildIndex(list: readonly HistoryEntry[]): PageIndex {
  const window = windowOf(list);
  const byKey = new Map<string, Page>();
  // Deduplicate repeated visits only during this build. The finished index keeps one row per page.
  const byUrl = new Map<string, Addr>();
  // Oldest first: a revisit moves its page to the end, so the map ends in order of each page's newest visit.
  for (const h of window) {
    let a = byUrl.get(h.url);
    if (!a) {
      a = addrOf(h.url);
      byUrl.set(h.url, a);
    }
    const p = byKey.get(a.key);
    if (p) byKey.delete(a.key);
    const t = h.title.toLowerCase();
    byKey.set(a.key, { h, n: (p?.n ?? 0) + 1, a, t, hay: `${t}\0${a.matchKey}` });
  }
  return { list, window, byKey, pages: null };
}

/**
 * Bring the index from its list to `list` when `list` is that list with the oldest visits dropped (the cap), entries
 * replaced in place by the same page (a merged revisit, a late title) and visits appended — every change `recordVisit`
 * and `updateTitle` make. False for anything else (a delete, another list); the caller regroups. Nothing is changed
 * before every check has passed.
 */
const sameHistoryEntry = (a: HistoryEntry, b: HistoryEntry) =>
  a === b || (a.visitedAt === b.visitedAt && a.url === b.url && a.title === b.title);

function patchIndex(ix: PageIndex, list: readonly HistoryEntry[]): boolean {
  const prev = ix.window, next = windowOf(list);
  const head = next[0];
  if (!prev.length || !head) return false;
  // Fast check common prefix drops (0..64) by value before falling back to a full reference scan.
  let d = -1;
  const scanMax = Math.min(prev.length, 64);
  for (let i = 0; i < scanMax; i++) {
    if (sameHistoryEntry(prev[i], head)) { d = i; break; }
  }
  if (d < 0) d = prev.indexOf(head, scanMax);
  if (d < 0 || prev.length - d > next.length) return false; // not a prefix drop, or the tail shrank
  const overlap = prev.length - d;
  const replaced: { was: HistoryEntry; now: HistoryEntry; page: Page }[] = [];
  for (let j = 0; j < overlap; j++) {
    const was = prev[d + j], now = next[j];
    if (was === now) continue;
    if (!was || !now) return false;
    if (was.visitedAt === now.visitedAt && was.url === now.url && was.title === now.title) continue;
    const key = addrOf(now.url).key, page = ix.byKey.get(key);
    if (key !== addrOf(was.url).key || !page) return false;
    replaced.push({ was, now, page });
  }
  const dropped: Page[] = [];
  for (let i = 0; i < d; i++) {
    const h = prev[i];
    const page = ix.byKey.get(addrOf(h.url).key);
    if (!page) return false;
    dropped.push(page);
  }
  // Dropped from the front: if a page's newest visit is dropped, so are all its older ones.
  for (const page of dropped) {
    if (--page.n === 0) ix.byKey.delete(page.a.key);
  }
  // Replaced in place by the same page: its count and position stay; it may be the page's newest visit.
  for (const { was, now, page } of replaced) {
    if (sameHistoryEntry(page.h, was)) {
      page.h = now;
      page.t = now.title.toLowerCase();
      page.hay = `${page.t}\0${page.a.matchKey}`;
    }
  }
  // Appended: the newest visit of its page, which moves to the end.
  for (let i = overlap; i < next.length; i++) {
    const h = next[i];
    const a = addrOf(h.url);
    const p = ix.byKey.get(a.key);
    if (p) ix.byKey.delete(a.key);
    const t = h.title.toLowerCase();
    const hay = `${t}\0${a.matchKey}`;
    ix.byKey.set(a.key, p ? Object.assign(p, { h, n: p.n + 1, t, hay }) : { h, n: 1, a, t, hay });
  }
  ix.list = list;
  ix.window = next;
  ix.pages = null;
  return true;
}

/**
 * History grouped by page, newest first. Kept for the last list and patched for the next one (a new visit costs
 * one entry, not a regroup of up to `HISTORY_SCAN_MAX`); exported for tests.
 */
export function historyPages(list: readonly HistoryEntry[]): Page[] {
  const ix = index?.list === list || (index && patchIndex(index, list)) ? index : buildIndex(list);
  index = ix;
  if (!ix.pages) {
    const out = new Array<Page>(ix.byKey.size);
    let idx = out.length;
    for (const p of ix.byKey.values()) out[--idx] = p;
    ix.pages = out;
  }
  return ix.pages;
}

/** The same grouping from scratch, for tests that compare it with the patched one. */
export const historyPagesFresh = (list: readonly HistoryEntry[]): Page[] => [...buildIndex(list).byKey.values()].reverse();

/** Words a question to Mini usually opens with (BRW-02). Lower case, matched as a whole first word. */
const QUESTION_WORDS = new Set(["why", "how", "what", "what's", "whats", "when", "where", "who", "whom", "whose", "which", "is", "are", "was", "were", "can", "could", "should", "would", "will", "does", "do", "did", "has", "have", "explain", "compare", "summarise", "summarize"]);

/**
 * BRW-02: whether words typed in the address field read as a question for Mini rather than a web search: they end in "?", or open
 * with a question word and run to three words or more. A web address never does (`parseInput` decides that first).
 */
export function looksLikeQuestion(text: string): boolean {
  const q = text.trim();
  if (!q || !/\s/.test(q)) return false;
  if (q.endsWith("?")) return true;
  const words = q.toLowerCase().split(/\s+/);
  return words.length >= 3 && QUESTION_WORDS.has(words[0] ?? "");
}

/** The "Ask Mini: …" row (BRW-02): pressing it, or Enter while it leads the list, asks the Agent instead of searching. */
export const askRow = (q: string): Suggestion => ({ kind: "ask", title: `Ask Mini: ${q.trim()}`, url: "", label: "Ask Mini", score: 2000 });

/** "Let Mini do it: …": the words become a job that runs while the person keeps browsing (core/jobs.ts). Never what a plain Enter takes. */
export const jobRow = (q: string): Suggestion => ({ kind: "job", title: `Let Mini do it: ${q.trim()}`, url: "", label: "In the background", score: -1 });

export function suggest(query: string, inp: SuggestInput): Suggestion[] {
  const q = query.trim();
  const now = inp.now ?? Date.now();
  const limit = Math.trunc(inp.limit ?? 6);
  const parsed = parseInput(q, inp.engine);
  if (!q) return [];
  const toks = tokens(q);
  const joined = q.toLowerCase();

  const byKey = new Map<string, Suggestion>();
  const put = (k: string, s: Suggestion) => {
    const prev = byKey.get(k);
    if (!prev || s.score > prev.score) {
      // keep the better row, but remember that it is also a bookmark/tab
      byKey.set(k, s);
    }
  };

  for (const t of inp.tabs) {
    if (t.sleeping === undefined && !t.url) continue;
    const a = addrOf(t.url, t);
    const meta = ownerMetaOf(t);
    const sc = scoreOf(toks, joined, meta.lowTitle, a.matchKey, a.lowHost, meta.hay);
    if (sc < 0) continue;
    put(a.key, { kind: "tab", title: t.title || readableUrl(t.url), url: t.url, label: t.id === inp.currentTab ? "This tab" : "Open tab", sub: unicodeHost(a.host), score: KIND_BASE.tab + sc - (t.id === inp.currentTab ? 20 : 0), tabId: t.id });
  }
  for (const b of inp.bookmarks) {
    const a = addrOf(b.url, b);
    const meta = ownerMetaOf(b);
    const sc = scoreOf(toks, joined, meta.lowTitle, a.matchKey, a.lowHost, meta.hay);
    if (sc < 0) continue;
    put(a.key, { kind: "bookmark", title: b.title, url: b.url, label: "Bookmark", sub: unicodeHost(a.host), score: KIND_BASE.bookmark + sc });
  }

  // History already has one page per key. Merge overlaps in place to preserve tie order,
  // and prune history-only matches in small batches before formatting more fallback titles.
  const rank = (a: Suggestion, b: Suggestion) => b.score - a.score || a.title.localeCompare(b.title);
  const typedKey = parsed.kind === "url" ? addrOf(parsed.url).key : "";
  let known = byKey.has(typedKey);
  const history: Suggestion[] = [];
  let floor = -Infinity;
  let keptSites: ReadonlySet<string | undefined> = new Set();
  const pages = historyPages(inp.history);
  for (let i = 0; i < pages.length; i++) {
    const { h, n, a, t, hay } = pages[i];
    const sc = scoreOf(toks, joined, t, a.matchKey, a.lowHost, hay);
    if (sc < 0) continue;
    if (a.key === typedKey) known = true;
    const points = KIND_BASE.history + sc + rel(h, now) + (n >= 6 ? 8 : Math.min(8, Math.log2(n + 1) * 3));
    const site = unicodeHost(a.host);
    // Under the lowest row kept, a visit still counts when it is on a site that is not in the list yet.
    if (points < floor && (!site || keptSites.has(site))) continue;
    const row: Suggestion = { kind: "history", title: h.title || readableUrl(h.url), url: h.url, label: "History", sub: site, score: points };
    if (byKey.has(a.key)) put(a.key, row);
    else history.push(row);
    if (limit > 0 && history.length === 2 * limit) {
      history.sort(rank);
      history.splice(0, history.length, ...mixSites(history, limit));
      floor = history[limit - 1]?.score ?? -Infinity;
      keptSites = new Set(history.map((r) => r.sub));
    }
  }

  const rows = mixSites([...byKey.values(), ...history].sort(rank), limit);
  if (rows[0]) rows[0] = { ...rows[0], top: true, label: rows[0].kind === "tab" ? "Open tab" : "Top hit" };

  // If what was typed is itself a URL, offer "Go to" first unless a known page already is the top hit for it.
  const extra: Suggestion[] = [];
  if (parsed.kind === "url" && !known) {
    extra.push({ kind: "url", title: readableUrl(parsed.url), url: parsed.url, label: "Go", score: 1000 });
  }
  if (parsed.kind === "search" || parsed.kind === "url") {
    const query = parsed.kind === "search" ? parsed.query : q;
    extra.push({ kind: "search", title: query, url: searchUrl(query, inp.engine), label: `Search ${searchName(inp.engine)}`, score: -1 });
  }
  const go = extra.filter((e) => e.kind === "url");
  // A known page whose address starts with what was typed beats "Go to <typed>"; otherwise Go comes first.
  const knownFirst = !!rows[0] && !!typedKey && addrOf(rows[0].url).key.startsWith(typedKey.replace(/\/$/, ""));
  const out = knownFirst ? [rows[0], ...go, ...rows.slice(1), ...extra.filter((e) => e.kind === "search")] : [...go, ...rows, ...extra.filter((e) => e.kind === "search")];
  if (out[0] && !out.some((r) => r.top) && out[0].kind === "url") out[0] = { ...out[0], top: true };
  // A question leads with "Ask Mini: …" (BRW-02), above any page that merely matches its words; the web search stays below.
  if (parsed.kind === "search" && looksLikeQuestion(q)) out.unshift(askRow(q));
  // The same words as a job stand under the web search (under "Ask Mini" for a question), so what Enter takes does not change.
  if (inp.jobs && parsed.kind === "search" && looksLikeJob(q)) out.splice(out[0]?.kind === "ask" ? 1 : out.length, 0, jobRow(q));
  // The team's pages come last, so nothing above them moves and Enter means what it did. One that is listed already is not said twice.
  if (inp.team?.length) {
    const listed = new Set(out.filter((r) => r.kind !== "search" && r.kind !== "ask" && r.kind !== "job").map((r) => addrOf(r.url).key));
    const team = inp.team.flatMap((f): Suggestion[] => {
      const sc = scoreOf(toks, joined, f.text, f.addr.matchKey, f.addr.lowHost, f.hay);
      return sc < 0 || listed.has(f.addr.key) ? [] : [{ kind: "team", title: f.title, url: f.url, label: "From the team", sub: f.sub, score: sc }];
    });
    out.push(...team.sort(rank).slice(0, TEAM_FINDS));
  }
  return out;
}

/**
 * Inline completion for ⇥: if the top hit's address starts with what was typed, return the
 * completed address text (host/path); otherwise null.
 */
export function completion(query: string, top: Suggestion | undefined): string | null {
  if (!top || top.kind === "search" || top.kind === "site" || top.kind === "team") return null;
  const q = query.trim().toLowerCase();
  if (!q || /\s/.test(q)) return null;
  const shown = readableUrl(top.url);
  const noScheme = q.replace(/^https?:\/\//, "").replace(/^www\./, "");
  if (shown.toLowerCase().startsWith(noScheme) && shown.length > noScheme.length) return shown;
  return null;
}
