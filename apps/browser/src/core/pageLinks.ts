// What links to this page (Labs, docs/design/page-links.md): the pure part. Other apps say which of their things name web pages
// (`page.links`, @mini/sdk/page-links); this file decides when two addresses are the same page for a person, keeps the answers so a
// page is found with one look in a Map, and words the count. No signals, no SDK client: the live half is src/pageLinks.ts.
import { parseKeptAddress } from "@mini/sdk/kept";
import type { PageLinksItem } from "@mini/sdk/page-links";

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
