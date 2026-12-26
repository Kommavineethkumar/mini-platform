// Search a site from the address field: the list of sites that can be searched, and the rules around it. Pure.
//
// A site search is an address with one place for the words (`%s`). It comes from the few Mini starts with, from the person (by hand or
// from the page in front, core/siteSearchPage.ts), or from their own visits: when several results pages of one site differ only in the
// words of one query part, that part is where the words go. What is learned that way is worked out from history each time and stored
// nowhere, so deleting history forgets it too. The live half is ../siteSearches.ts, the list on screen ui/SiteSearches.tsx.
import { oddRows } from "./unread";
import { cellText } from "./pageTables";
import { registrableDomain } from "./prompts";
import type { HistoryEntry } from "./types";
import { displayHost, hostOf, parseInput, parseUrl, unicodeHost } from "./url";
import type { Suggestion } from "./suggest";

export interface SiteSearch {
  id: string;
  name: string;
  /** What the person types before Tab. One word, lower case, not shared with another site on the list. */
  word: string;
  /** http or https, with exactly one `%s` where the words go. */
  template: string;
  /** Turned off: kept on the list and offered nowhere. */
  off?: true;
  /** Worked out from the person's own visits, never stored. Changing it in any way puts it on the list for good. */
  learned?: true;
}

/** What is stored: the person's list, and the hosts they took off it, which are not learned again. */
export interface SiteSearchList { v: 1; items: SiteSearch[]; gone: string[] }

export const SITE_LIMITS = { items: 50, gone: 100, learned: 12, name: 40, word: 20, template: 500, words: 100 } as const;

export const BUILT_IN_SITES: readonly SiteSearch[] = [
  { id: "github", name: "GitHub", word: "gh", template: "https://github.com/search?type=repositories&q=%s" },
  { id: "mdn", name: "MDN", word: "mdn", template: "https://developer.mozilla.org/en-US/search?q=%s" },
  { id: "wikipedia", name: "Wikipedia", word: "wiki", template: "https://en.wikipedia.org/w/index.php?search=%s" },
];
export const startingList = (): SiteSearchList => ({ v: 1, items: BUILT_IN_SITES.map((s) => ({ ...s })), gone: [] });

// ---------------------------------------------------------------- one site

/** A search address that may be kept: a web address with exactly one place for the words, in its path or query. Null for anything else. */
export function siteTemplate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (t.length > SITE_LIMITS.template || /[\s\\#]|\p{Cc}/u.test(t) || !/^https?:\/\//i.test(t) || t.split("%s").length !== 2) return null;
  const authority = t.replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "");
  if (authority.includes("%") || authority.includes("@")) return null;
  // The same reading an address typed by hand gets, so nothing is kept here that the address field would not open.
  const open = parseInput(t);
  const clean = open.kind === "url" ? parseUrl(open.url)?.href : undefined;
  return clean && clean.length <= SITE_LIMITS.template && clean.split("%s").length === 2 ? clean : null;
}

/** Where the words lead. They are encoded, so nothing typed can add another query part or leave the site. */
export const siteSearchUrl = (s: Pick<SiteSearch, "template">, words: string): string => s.template.replace("%s", () => encodeURIComponent(words.trim()));
/** The site's front page: where Enter leads with no words. */
export const siteHome = (s: Pick<SiteSearch, "template">): string => {
  const u = parseUrl(s.template);
  return u ? `${u.protocol}//${u.host}/` : "";
};
const hosts = new WeakMap<object, string>();
/** The site's host, read once for each site: every key press asks. */
export function siteHost(s: Pick<SiteSearch, "template">): string {
  let host = hosts.get(s);
  if (host === undefined) { host = hostOf(s.template); hosts.set(s, host); }
  return host;
}

/** A name as it may be shown: one line, no control or direction characters, cut to length. */
export function siteName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return Array.from(cellText(raw).replace(/\s+/gu, " ").trim()).slice(0, SITE_LIMITS.name).join("").trim();
}

const WORD = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;
/** A word as it is kept, or null when it could not be told from an address or a sentence. */
export function siteWord(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const w = raw.trim().normalize("NFC").toLowerCase();
  return Array.from(w).length <= SITE_LIMITS.word && WORD.test(w) ? w : null;
}

/** A free word for a site: the site's own name ("shop" for www.shop.example), its first label when that is taken, then the first word of what it is called, then a number. */
export function freeWord(host: string, taken: ReadonlySet<string>, name = ""): string {
  const plain = unicodeHost(host.replace(/:\d+$/, ""));
  const first = plain.split(".")[0], own = registrableDomain(plain).split(".")[0];
  const cut = (s: string | undefined) => siteWord(Array.from((s ?? "").replace(/[^\p{L}\p{N}_-]/gu, "")).slice(0, SITE_LIMITS.word).join(""));
  const named = [own, first, name.split(/\s/)[0]].map(cut).filter((w): w is string => !!w && /\p{L}/u.test(w));
  for (const w of named) if (!taken.has(w)) return w;
  const base = Array.from(named[0] ?? "site").slice(0, SITE_LIMITS.word - 3).join("");
  for (let n = named.length ? 2 : 1; ; n++) { const w = n === 1 ? base : `${base}${n}`; if (!taken.has(w)) return w; }
}

// ---------------------------------------------------------------- what is stored

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const HOST = /^[a-z0-9._[\]:-]{1,253}$/;

function readSite(x: unknown): SiteSearch | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  const template = siteTemplate(r.template), name = siteName(r.name), word = siteWord(r.word);
  return typeof r.id === "string" && ID.test(r.id) && template && name && word ? { id: r.id, name, word, template, ...(r.off === true ? { off: true as const } : {}) } : null;
}

/** The stored list, checked. Nothing stored yet gives the ones Mini starts with; null means it could not be read and must not be written over. */
export function readSiteSearches(raw: unknown): SiteSearchList | null {
  if (raw === undefined || raw === null) return startingList();
  if (typeof raw !== "object" || !Array.isArray((raw as { items?: unknown }).items)) return null;
  const { items, gone } = raw as { items: unknown[]; gone?: unknown };
  const out: SiteSearch[] = [], ids = new Set<string>(), words = new Set<string>();
  for (const x of items) {
    if (out.length >= SITE_LIMITS.items) break;
    const site = readSite(x);
    if (!site || ids.has(site.id) || words.has(site.word)) continue;
    ids.add(site.id); words.add(site.word);
    out.push(site);
  }
  const off = Array.isArray(gone) ? gone.filter((h): h is string => typeof h === "string" && HOST.test(h)) : [];
  return { v: 1, items: out, gone: [...new Set(off)].slice(-SITE_LIMITS.gone) };
}

/** `next` as it is stored: with the rows of the stored value that cannot be read behind it, so that no change takes them away. */
export const siteSearchesOver = (raw: unknown, next: SiteSearchList): SiteSearchList => {
  const odd = oddRows((raw as { items?: unknown } | null | undefined)?.items, (x) => !!readSite(x), "Your site searches");
  return odd.length ? { ...next, items: [...next.items, ...odd as SiteSearch[]] } : next;
};

/** Add a site, or put it in the place of the one with its id. A site added again may be learned again. Null when the list is full. */
export function putSite(list: SiteSearchList, site: SiteSearch): SiteSearchList | null {
  const { learned: _, ...kept } = site;
  const at = list.items.findIndex((s) => s.id === site.id);
  if (at < 0 && list.items.length >= SITE_LIMITS.items) return null;
  const items = at < 0 ? [...list.items, kept] : list.items.map((s, i) => (i === at ? kept : s));
  return { v: 1, items, gone: list.gone.filter((h) => h !== siteHost(site)) };
}
/** Take a site off, and remember its host so that visits do not bring it back. */
export function dropSite(list: SiteSearchList, site: SiteSearch): SiteSearchList {
  const host = siteHost(site);
  return { v: 1, items: list.items.filter((s) => s.id !== site.id), gone: [...list.gone.filter((h) => h !== host), host].slice(-SITE_LIMITS.gone) };
}
/** Undo of `dropSite`: where it was, and its host free again. A learned one only needs its host back. */
export function restoreSite(list: SiteSearchList, site: SiteSearch, at: number): SiteSearchList {
  const gone = list.gone.filter((h) => h !== siteHost(site));
  if (site.learned || list.items.some((s) => s.id === site.id || s.word === site.word)) return { v: 1, items: list.items, gone };
  const items = list.items.slice();
  items.splice(at < 0 ? items.length : Math.min(at, items.length), 0, site);
  return { v: 1, items, gone };
}

/** What is wrong with a site the person typed in, by field, in plain words. */
export function siteProblems(given: { name: string; word: string; template: string | null }, others: readonly SiteSearch[]): { name?: string; word?: string; template?: string } {
  const word = siteWord(given.word), out: { name?: string; word?: string; template?: string } = {};
  if (!siteName(given.name)) out.name = "Give the site a name.";
  if (!word) out.word = given.word.trim() ? "Use one word with letters or numbers, 20 characters at most." : "Give the site a word to type.";
  else { const same = others.find((s) => s.word === word); if (same) out.word = `${same.name} already uses that word.`; }
  if (!given.template) out.template = "Mini can’t find the words in that address. Put %s where the words go.";
  return out;
}

// ---------------------------------------------------------------- finding the words in an address

/** Query parts that hold the words on most sites. */
const STRONG = new Set(["q", "query", "search", "search_query", "searchquery", "searchterm", "search_term", "searchtext", "keyword", "keywords", "_nkw", "field-keywords"]);
/** Shorter names that mean the words only on a page that is plainly a results page. */
const WEAK = new Set(["s", "k", "text", "term", "wd", "st"]);
const RESULTS_PATH = /(?:^|\/)(?:s|search|find|results?|suche|buscar|recherche)(?:\.\w+)?(?:\/|$)/i;
/** A cheap look before anything is parsed: most visits have none of these. */
const MAYBE = /[?&](?:q|query|search\w*|keywords?|_nkw|field-keywords|s|k|text|term|wd|st)=/i;
/** Query parts that belong to one visit or one person, not to the search: never kept in an address. */
const NOISE = /^(?:utm_.*|page|pageno|p|pg|pn|start|offset|from|cursor|ref|ref_?src|source|src|sxsrf|ei|ved|[gfm]s?clkid|gclid|fbclid|sprefix|crid|qid|rnid|.*(?:token|sess|csrf|auth|nonce|signature|secret|passw|sid|key).*)$/i;
const PART_MAX = 40;

const decode = (s: string): string | null => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return null; } };
interface Parts { base: string; host: string; path: string; pairs: { raw: string; key: string; value: string }[] }
function partsOf(url: string): Parts | null {
  const u = parseUrl(url);
  if (!u?.host || u.search.length < 3 || (u.protocol !== "https:" && u.protocol !== "http:")) return null;
  const pairs = u.search.slice(1).split("&").filter(Boolean).map((raw) => {
    const eq = raw.indexOf("="), key = decode(eq < 0 ? raw : raw.slice(0, eq)), value = decode(eq < 0 ? "" : raw.slice(eq + 1));
    return { raw, key: key ?? "", value: value ?? "" };
  });
  return { base: `${u.protocol}//${u.host}${u.pathname}`, host: hostOf(url), path: u.pathname, pairs };
}
/** The part that holds the words, when it is plain which one does. */
export const isSearchKey = (key: string, path: string): boolean => {
  const k = key.toLowerCase();
  return STRONG.has(k) || (WEAK.has(k) && (RESULTS_PATH.test(path) || (k === "s" && path === "/")));
};
const words = (v: string): string => (v.length <= SITE_LIMITS.words && /\p{L}/u.test(v) ? v.replace(/\s+/gu, " ").trim() : "");
const keepPart = (p: { raw: string; key: string; value: string }) => p.value.length <= PART_MAX && !NOISE.test(p.key) && !p.raw.includes("%s");
const templateOf = (p: Parts, wordsAt: number, keep: (x: Parts["pairs"][number]) => boolean): string | null => {
  const query = p.pairs.flatMap((x, i) => (i === wordsAt ? [`${x.raw.split("=")[0]}=%s`] : keep(x) ? [x.raw] : [])).join("&");
  return siteTemplate(`${p.base}?${query}`);
};

/** The search address behind one results page ("https://shop.example/search?q=red+shoes&page=2"), or null when no part is plainly the words. */
export function templateFromResults(url: string): string | null {
  const p = partsOf(url.trim());
  if (!p) return null;
  const at = p.pairs.findIndex((x) => x.value.trim() !== "" && isSearchKey(x.key, p.path));
  return at < 0 ? null : templateOf(p, at, keepPart);
}
/** What the person gave as the search address: one with `%s` as it is, or the address of any results page. */
export const templateFromTyped = (raw: string): string | null => (raw.includes("%s") ? siteTemplate(raw) : templateFromResults(raw));

// ---------------------------------------------------------------- learned from the person's visits

/** Different things searched for on one site before it is offered: once or twice may be a link somebody sent. */
export const LEARN_AFTER = 3;

/**
 * Sites the person searches, from their own visits (oldest first, as history is kept; the caller leaves out other profiles' visits and
 * passes none for a private tab). The parts every results page had alike are kept in the address; the rest was about one visit.
 */
export function learnSites(visits: readonly HistoryEntry[], skipHosts: ReadonlySet<string>): Omit<SiteSearch, "word">[] {
  const seen = new Map<string, { p: Parts; at: number; words: Set<string>; same: Set<string>; last: number }>();
  for (let i = 0; i < visits.length; i++) {
    const h = visits[i];
    if (h?.by !== "you" || !MAYBE.test(h.url)) continue;
    const p = partsOf(h.url);
    if (!p || skipHosts.has(p.host)) continue;
    const at = p.pairs.findIndex((x) => words(x.value) !== "" && isSearchKey(x.key, p.path)), box = p.pairs[at];
    if (!box) continue;
    const key = `${p.base}?${box.key}`, typed = words(box.value).toLowerCase();
    const s = seen.get(key);
    if (!s) { seen.set(key, { p, at, words: new Set([typed]), same: new Set(p.pairs.map((x) => x.raw)), last: i }); continue; }
    const now = new Set(p.pairs.map((x) => x.raw));
    s.words.add(typed);
    for (const raw of s.same) if (!now.has(raw)) s.same.delete(raw);
    s.p = p; s.at = at; s.last = i;
  }
  const best = new Map<string, { site: Omit<SiteSearch, "word">; n: number; last: number }>();
  for (const s of seen.values()) {
    if (s.words.size < LEARN_AFTER) continue;
    const { host } = s.p, was = best.get(host);
    if (was && (was.n > s.words.size || (was.n === s.words.size && was.last > s.last))) continue;
    const template = templateOf(s.p, s.at, (x) => s.same.has(x.raw) && keepPart(x)), id = `h:${host.replace(/[[\]]/g, "")}`;
    if (template && ID.test(id)) best.set(host, { site: { id, name: siteName(displayHost(template)), template, learned: true }, n: s.words.size, last: s.last });
  }
  return [...best.values()].sort((a, b) => b.n - a.n || b.last - a.last).slice(0, SITE_LIMITS.learned).map((b) => b.site);
}

/** The whole list: the person's own first, then the learned ones for sites it does not already say something about. */
export function withLearned(list: SiteSearchList, learned: readonly Omit<SiteSearch, "word">[]): SiteSearch[] {
  const spoken = new Set([...list.gone, ...list.items.map(siteHost)]), taken = new Set(list.items.map((s) => s.word)), ids = new Set(list.items.map((s) => s.id));
  const more: SiteSearch[] = [];
  for (const s of learned) {
    const host = siteHost(s);
    if (spoken.has(host) || ids.has(s.id)) continue;
    const word = freeWord(host, taken);
    taken.add(word);
    more.push({ ...s, word });
  }
  return [...list.items, ...more];
}

// ---------------------------------------------------------------- the address field

/** What a row that starts a site search carries. `tab`: Tab alone starts it, without the row being chosen first. */
export interface SiteScope { id: string; name: string; /** Words already typed after the site's word. */ text?: string; tab?: true }

const ROWS_MAX = 2;
const flat = (s: string) => s.trim().replace(/\s+/gu, " ").toLowerCase();

/**
 * The rows that offer a site search for what is typed: the site whose word or name it is, else those it begins. They only offer: the
 * text stays a web search or an address for Enter. `completes`: Tab already finishes an address, which a site's own address leaves be.
 */
export function siteRows(text: string, sites: readonly SiteSearch[], completes: boolean): Suggestion[] {
  const q = flat(text);
  if (!q || q.startsWith("@")) return [];
  const space = q.indexOf(" "), first = space < 0 ? "" : q.slice(0, space);
  const found: { s: SiteSearch; rank: number; tab: boolean; rest: string }[] = [];
  for (const s of sites) {
    if (s.off) continue;
    const name = s.name.toLowerCase(), host = siteHost(s);
    const rest = first === s.word ? q.length - space - 1 : q.startsWith(`${name} `) ? q.length - name.length - 1 : 0;
    if (q === s.word) found.push({ s, rank: 4, tab: true, rest: "" });
    else if (q === name) found.push({ s, rank: 3, tab: true, rest: "" });
    else if (rest && !name.startsWith(q)) found.push({ s, rank: 2, tab: false, rest: text.trim().replace(/\s+/gu, " ").slice(-rest) });
    else if (q === host) found.push({ s, rank: 2, tab: !completes, rest: "" });
    else if (q.length > 1 && (s.word.startsWith(q) || name.startsWith(q) || host.startsWith(q) || registrableDomain(host).startsWith(q))) found.push({ s, rank: 1, tab: false, rest: "" });
  }
  found.sort((a, b) => b.rank - a.rank);
  const tab = found.find((f) => f.tab);
  return found.slice(0, ROWS_MAX).map((f) => ({
    kind: "site", title: `Search ${f.s.name}`, url: siteHome(f.s), ...(displayHost(f.s.template) === f.s.name ? {} : { sub: displayHost(f.s.template) }), score: -2,
    label: f === tab ? "Press Tab" : "Search this site",
    site: { id: f.s.id, name: f.s.name, ...(f.rest ? { text: f.rest } : {}), ...(f === tab ? { tab: true as const } : {}) },
  }));
}

/** The words a visit to one of the site's results pages was for, or "". */
export function wordsOfVisit(url: string, template: string): string {
  const at = template.indexOf("%s"), q = template.indexOf("?");
  if (q < 0 || at < q) {
    const before = template.slice(0, at);
    if (!url.startsWith(before)) return "";
    return words(decode(url.slice(before.length).replace(/[/?#].*$/, "")) ?? "");
  }
  if (!url.startsWith(template.slice(0, q + 1))) return "";
  const key = template.slice(Math.max(q, template.lastIndexOf("&", at)) + 1, at);
  for (const raw of url.slice(q + 1).replace(/#.*$/, "").split("&")) if (raw.startsWith(key)) return words(decode(raw.slice(key.length)) ?? "");
  return "";
}

const BEFORE_MAX = 6;
/** The rows while a site is being searched: the words typed, then what the person searched there before. All from this device. */
export function siteSuggestions(text: string, site: SiteSearch, visits: readonly HistoryEntry[]): Suggestion[] {
  const typed = text.trim(), q = flat(text), rows: Suggestion[] = [];
  if (typed) rows.push({ kind: "search", title: typed, url: siteSearchUrl(site, typed), label: `Search ${site.name}`.slice(0, 40), score: 0, top: true });
  const seen = new Set([q]);
  for (let i = visits.length - 1, n = 0; i >= 0 && n < BEFORE_MAX; i--) {
    const h = visits[i];
    if (h?.by !== "you") continue;
    const was = wordsOfVisit(h.url, site.template), key = was.toLowerCase();
    if (!was || seen.has(key) || (q && !key.includes(q))) continue;
    seen.add(key); n++;
    rows.push({ kind: "history", title: was, url: siteSearchUrl(site, was), label: "Searched before", score: 0 });
  }
  return rows;
}

/** Where Enter leads while a site is being searched: the row the person moved to, else the typed words, else the site's front page. */
export const siteTarget = (text: string, site: SiteSearch, row?: { url: string }): string => row?.url || (text.trim() ? siteSearchUrl(site, text) : siteHome(site));

/** The first row that Tab starts: the highlighted one once the person has moved to it, else the one that says so. */
export const siteForTab = (rows: readonly Suggestion[], at: number, moved: boolean): SiteScope | undefined => (moved ? rows[at]?.site : rows.find((r) => r.site?.tab)?.site);
