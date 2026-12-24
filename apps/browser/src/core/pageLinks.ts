// What links to this page (Labs, docs/design/page-links.md): the pure part. Other apps say which of their things name web pages
// (`page.links`, @mini/sdk/page-links); this file decides when two addresses are the same page for a person, keeps the answers so a
// page is found with one look in a Map, and words the count. No signals, no SDK client: the live half is src/pageLinks.ts.
import { parseKeptAddress } from "@mini/sdk/kept";
import type { PageLinksItem } from "@mini/sdk/page-links";
import { historySearchText } from "./history";

/** Two addresses are one page when their keys are equal and their queries are equal or missing on either side. */
export interface PageIdentity { key: string; query: string }

/**
 * Sites where several addresses are one thing: which hosts, which paths, and the thing's own key (null: not this one after all).
 * To add a site, add a row. `site` is the host with its port, `path` has no trailing slash, `query` is sorted and without tracking.
 */
const ONE_THING: readonly { host: RegExp; path: RegExp; key(m: RegExpExecArray, site: string, query: string): string | null }[] = [
  // A Google document is the file, whatever follows its id: /edit, /view, /preview, a tab.
  { host: /^docs\.google\.com$/, path: /^\/(?:a\/[^/]+\/)?(?:document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]{10,})(?=\/|$)/, key: (m) => `google-file:${m[1]}` },
  // A video, by any of its addresses.
  { host: /^youtu\.be$/, path: /^\/([\w-]{6,})$/, key: (m) => `youtube:${m[1]}` },
  { host: /^(?:m\.)?youtube\.com$/, path: /^\/(?:shorts|live|embed)\/([\w-]{6,})$/, key: (m) => `youtube:${m[1]}` },
  { host: /^(?:m\.)?youtube\.com$/, path: /^\/watch$/, key: (_m, _site, query) => { const id = /(?:^|&)v=([\w-]{6,})(?:&|$)/.exec(query)?.[1]; return id ? `youtube:${id}` : null; } },
  // GitHub numbers pull requests and issues together and sends one address on to the other, so the number is the thing.
  { host: /^github\.com$/, path: /^\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)(?=\/|$)/, key: (m) => `github:${(m[1] ?? "").toLowerCase()}#${m[2]}` },
  // GitLab, on any host a company runs it on: "/-/" is its own mark.
  { host: /./, path: /^(\/.+?\/-\/(?:merge_requests|issues)\/\d+)(?=\/|$)/, key: (m, site) => `${site}${m[1]}` },
];

/** An address's host and port without a leading "www.". */
export const siteOf = (a: { authority: string }): string => a.authority.replace(/^www\.(?=[^.]+\.)/, "");

/**
 * What makes an address the page it is, or null when it is not an http(s) address (never throws). On top of `parseKeptAddress`:
 * http and https are one, a leading "www." does not matter, and a fragment counts only when it is a route ("#/inbox", "#!/inbox").
 */
export function pageIdentity(url: unknown): PageIdentity | null {
  const a = parseKeptAddress(url);
  if (!a || typeof url !== "string") return null;
  const site = siteOf(a);
  for (const rule of ONE_THING) {
    if (!rule.host.test(site)) continue;
    const m = rule.path.exec(a.path);
    const key = m && rule.key(m, site, a.query);
    if (key) return { key, query: "" };
  }
  const hash = url.indexOf("#");
  const route = hash < 0 ? "" : (/^#!?(\/.*)$/.exec(url.slice(hash).trim())?.[1] ?? "").replace(/\/+$/, "");
  if (route) return { key: `${site}${a.path}#${route}`, query: a.query };
  // A site's bare address is only itself: with the query in the key it never stands for "/?p=12", which can be any page of the site.
  if (a.path === "/") return { key: `${site}/?${a.query}`, query: "" };
  return { key: site + a.path, query: a.query };
}

/** Whether two addresses are the same page for a person. */
export function samePage(a: unknown, b: unknown): boolean {
  const x = pageIdentity(a), y = pageIdentity(b);
  return !!x && !!y && x.key === y.key && (!x.query || !y.query || x.query === y.query);
}

/** One app's answer. `appId` is the app that was asked, never something its answer said. */
export interface PageLinksAnswer { appId: string; appName: string; items: readonly PageLinksItem[] }
/** The things of one app that link to a page, newest first. */
export interface PageLinkGroup { appId: string; appName: string; items: PageLinksItem[] }

interface Named { from: PageLinksAnswer; item: PageLinksItem; query: string }
export type PageLinksIndex = ReadonlyMap<string, readonly Named[]>;

/** Every page the answers name, by its key. */
export function buildPageLinks(answers: Iterable<PageLinksAnswer>): PageLinksIndex {
  const index = new Map<string, Named[]>();
  for (const from of answers) {
    for (const item of from.items) {
      for (const page of item.pages) {
        const id = pageIdentity(page);
        if (!id) continue;
        const named = { from, item, query: id.query };
        const there = index.get(id.key);
        if (there) there.push(named); else index.set(id.key, [named]);
      }
    }
  }
  return index;
}

const newest = (items: readonly PageLinksItem[]) => items[0]?.updatedAt ?? 0;

/** The things that link to `url`, by app; in each app, and among the apps, the most recently changed first. Each thing once. */
export function linksOf(index: PageLinksIndex, url: unknown): PageLinkGroup[] {
  const id = pageIdentity(url);
  const named = id && index.get(id.key);
  if (!named) return [];
  const groups = new Map<PageLinksAnswer, Set<PageLinksItem>>();
  for (const n of named) {
    if (id.query && n.query && id.query !== n.query) continue;
    const g = groups.get(n.from);
    if (g) g.add(n.item); else groups.set(n.from, new Set([n.item]));
  }
  return [...groups]
    .map(([from, items]) => ({ appId: from.appId, appName: from.appName, items: [...items].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)) }))
    .sort((a, b) => newest(b.items) - newest(a.items) || a.appName.localeCompare(b.appName));
}

// ---------------------------------------------------------------- finding a page by a thing that links to it

/** Fewer letters than this name no thing: one or two match half of what a person has. */
const LETTERS_MIN = 3;
/** Words in these scripts stand without spaces, so one may start anywhere. */
const NO_SPACES = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** One thing with its title as it is searched, and the pages it names as the index knows them. */
interface Thing { item: PageLinksItem; title: string; pages: PageIdentity[] }
/** Every thing of an index once, the most recently changed first: made on the first search, gone with the index. */
const things = new WeakMap<PageLinksIndex, Thing[]>();
function thingsOf(index: PageLinksIndex): Thing[] {
  const had = things.get(index);
  if (had) return had;
  const byItem = new Map<PageLinksItem, Thing>();
  for (const [key, named] of index) {
    for (const { item, query } of named) {
      const there = byItem.get(item);
      if (there) there.pages.push({ key, query }); else byItem.set(item, { item, title: historySearchText(item.title), pages: [{ key, query }] });
    }
  }
  const all = [...byItem.values()].sort((a, b) => (b.item.updatedAt ?? 0) - (a.item.updatedAt ?? 0));
  things.set(index, all);
  return all;
}

/** Whether a word of `title` starts with `word`: "art" is in "Art fair", not in "Start page". */
function startsWord(title: string, word: string): boolean {
  if (NO_SPACES.test(word)) return title.includes(word);
  for (let at = title.indexOf(word); at >= 0; at = title.indexOf(word, at + 1)) {
    if (!/[\p{L}\p{N}\p{M}]$/u.test(title.slice(Math.max(0, at - 2), at))) return true;
  }
  return false;
}

/** The things whose title has every word of `text`: those that start with it first, then the most recently changed. */
function named(index: PageLinksIndex, text: string): Thing[] {
  const words = historySearchText(text).split(/\s+/).filter(Boolean);
  if ((text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < LETTERS_MIN) return [];
  const whole = words.join(" ");
  const first: Thing[] = [], rest: Thing[] = [];
  for (const thing of thingsOf(index)) {
    if (words.every((w) => startsWord(thing.title, w))) (thing.title.startsWith(whole) ? first : rest).push(thing);
  }
  return [...first, ...rest];
}
export const thingsNamed = (index: PageLinksIndex, text: string): PageLinksItem[] => named(index, text).map((t) => t.item);

/** What a list keeps of a row's address, so a search over thousands of rows works each address out once. */
const known = new WeakMap<object, { url: string; id: PageIdentity | null }>();
/** `pageIdentity` of a tab, a bookmark or a visit, kept with it. */
export function identityOfRow(row: { url: string }): PageIdentity | null {
  const had = known.get(row);
  if (had?.url === row.url) return had.id;
  const id = pageIdentity(row.url);
  known.set(row, { url: row.url, id });
  return id;
}

/** For a page in a list: the thing named by the words typed that links to it. Null when the words name no thing. */
export type LinkedByName = (row: { url: string }) => PageLinksItem | undefined;
export function linkedByName(index: PageLinksIndex, text: string): LinkedByName | null {
  const found = named(index, text);
  if (!found.length) return null;
  const pages = new Map<string, { item: PageLinksItem; query: string }[]>();
  for (const { item, pages: own } of found) {
    for (const { key, query } of own) {
      const there = pages.get(key);
      if (there) there.push({ item, query }); else pages.set(key, [{ item, query }]);
    }
  }
  return (row) => {
    const id = identityOfRow(row);
    return id ? pages.get(id.key)?.find((p) => !p.query || !id.query || p.query === id.query)?.item : undefined;
  };
}

/** What the rows of a list that are drawn wear: the things that link to each address, for those that have any. */
export function linksOfRows(index: PageLinksIndex, rows: readonly { url: string }[]): ReadonlyMap<string, PageLinkGroup[]> {
  const out = new Map<string, PageLinkGroup[]>();
  for (const row of rows) {
    const id = identityOfRow(row);
    if (!id || out.has(row.url) || !index.has(id.key)) continue;
    const groups = linksOf(index, row.url);
    if (groups.length) out.set(row.url, groups);
  }
  return out;
}

/** The thing a tab was opened from (`Tab.openedBy`), put first. Only on the same app and the same id; anything else changes nothing. */
export function cameFromFirst(groups: readonly PageLinkGroup[], from: { appId: string; id: string } | undefined): { groups: readonly PageLinkGroup[]; item?: PageLinksItem } {
  const group = from && groups.find((g) => g.appId === from.appId);
  const item = group?.items.find((i) => i.id === from?.id);
  if (!group || !item) return { groups };
  return { item, groups: [{ ...group, items: [item, ...group.items.filter((i) => i !== item)] }, ...groups.filter((g) => g !== group)] };
}

// ---------------------------------------------------------------- the words

/** What the band's chips hold (sdk/types/toolbar.ts). */
const LABEL_MAX = 16;
const countOf = (groups: readonly PageLinkGroup[]) => groups.reduce((n, g) => n + g.items.length, 0);
const placeOf = (groups: readonly PageLinkGroup[]) => (groups.length === 1 && groups[0] ? groups[0].appName : "Mini");

/** For the bar, at most 16 characters: "2 in Notes", "5 in Mini", or "2 links" when the app's name is too long. */
export function countLabel(groups: readonly PageLinkGroup[]): string {
  const n = countOf(groups);
  const label = `${n} in ${placeOf(groups)}`;
  return label.length <= LABEL_MAX ? label : `${n} ${n === 1 ? "link" : "links"}`;
}

/** The whole sentence, for the tooltip and assistive technology: "2 things in Notes link to this page". */
export function countSentence(groups: readonly PageLinkGroup[]): string {
  const n = countOf(groups);
  return `${n} ${n === 1 ? "thing" : "things"} in ${placeOf(groups)} ${n === 1 ? "links" : "link"} to this page`;
}

/** How much of a thing's title a line about a page shows. */
const NAME_MAX = 48;
/** Why a page is offered for the words typed: "Linked in Harbor walk · Note". It reads the same for every kind of thing. */
export function linkedIn(item: Pick<PageLinksItem, "title" | "kind">): string {
  const letters = Array.from(item.title);
  const title = letters.length > NAME_MAX ? `${letters.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : item.title;
  return [`Linked in ${title}`, item.kind].filter(Boolean).join(" · ");
}
