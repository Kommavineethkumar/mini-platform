// The extension-shaped hole (Labs, browse.html#extensions, v1 only): the rules. Mini runs no browser extensions. When the tab shows a
// Chrome Web Store or Firefox Add-ons listing, the Browser reads that listing from the page it already loaded (LISTING_READ_SCRIPT:
// a few meta tags and category links, nothing fetched), says in one sentence what the extension does, and points to the part of Mini
// that does the same job, from a curated local table of common extension kinds (KINDS). No model, no network, nothing kept.
//
// A kind whose job is to change prices or pay (coupon finders, cashback, crypto wallets) is matched to nothing on purpose, and the
// panel says so. Pure: the live half is src/extHole.ts and the piece and its panel are ui/ExtHole.tsx.


/** Which store a listing is on. */
import { shiftModChord } from "./keyNames";
export type Store = "chrome" | "firefox";

/** A store listing address, read from the address alone. */
export interface ListingLink {
  store: Store;
  /** The listing's own key: the Chrome item id (or slug when it has none), or the Firefox add-on slug. */
  key: string;
  /** The words of the address's slug ("ublock origin"), a name to show before the page is read. */
  slug: string;
}

/** What the Browser read from the listing page (or, when the page could not be read, from its address and title). */
export interface Listing {
  store: Store;
  name: string;
  /** The listing's own short description, cleaned and capped; empty when the page gave none. */
  description: string;
  /** The store's category links on the page ("Productivity", "Privacy & Security"), at most a few. */
  categories: string[];
  /** True when this came from the page itself; false when only the address and the tab's title were known. */
  fromPage: boolean;
}

/** A Browser Labs switch an offer depends on: the manifest key, the lab's id in Settings › Labs and its name. */
export interface LabRef {
  key: "labsXray" | "labsDownloads" | "labsGathered" | "labsRewrite";
  id: "xray" | "downloads" | "gathered" | "rewrite";
  name: string;
}

/**
 * What "Use this" does. Each one only opens or shows something in Mini; none runs anything, sends anything or turns a switch on.
 * `reader` and `menu` point at what is already in the Browser; `readlater` opens the Read later page in a new tab; `vault` opens the
 * Vault app; `recipe` opens a recipe in Recipes (shown, not run); `appearance` opens Settings › Appearance; `lab` opens the lab's
 * own place when it is on, and Settings › Labs when it is off.
 */
export type Target =
  | { kind: "reader" }
  | { kind: "menu"; label: string }
  | { kind: "readlater" }
  | { kind: "vault" }
  | { kind: "recipe"; id: string }
  | { kind: "appearance" }
  | { kind: "lab"; lab: LabRef };

/** What fills the hole. `name` is the short name the filled piece wears; `how` is one sentence on where it is and what it does. */
export interface Offer {
  /** "builtin": part of the Browser or Mini; "lab": a Labs idea; "recipe": a recipe in Recipes. */
  via: "builtin" | "lab" | "recipe";
  name: string;
  how: string;
  target: Target;
}

export interface Kind {
  id: string;
  /** The kind in a few words ("Ad and tracker blocker"). */
  label: string;
  /** What an extension of this kind does, as the rest of a sentence after its name. */
  does: string;
  /** Words and names that point to this kind, lower case. A word counts once per field. */
  words: readonly string[];
  /** What in Mini does the job, best first. Empty for a kind with nothing yet. */
  offers: readonly Offer[];
  /** Matched to nothing on purpose: its job is to change prices or pay. `none` explains it. */
  refuse?: boolean;
  /** Said when there is nothing to offer (refused, or nothing in Mini yet). */
  none?: string;
}

const LAB = {
  xray: { key: "labsXray", id: "xray", name: "X-ray" },
  downloads: { key: "labsDownloads", id: "downloads", name: "Downloads land" },
  gathered: { key: "labsGathered", id: "gathered", name: "Gathered highlights" },
  rewrite: { key: "labsRewrite", id: "rewrite", name: "The web, rewritten for you" },
} as const satisfies Record<string, LabRef>;

const NO_PAY = "Mini won't fill this hole: nothing in Mini changes prices, tries codes at checkout or pays for you, and no recipe will.";

/** The curated table of common extension kinds. Refused kinds are listed first. */
export const KINDS: readonly Kind[] = [
  {
    id: "coupon", label: "Coupon or cashback finder", refuse: true, none: NO_PAY,
    does: "looks for coupon codes or cashback and applies them when you shop",
    words: ["coupon", "coupons", "coupon codes", "promo code", "promo codes", "discount code", "discount codes", "cashback", "cash back", "honey", "rakuten", "retailmenot", "capital one shopping", "coupert", "couponbirds", "karma shopping", "checkout codes"],
    offers: [],
  },
  {
    id: "wallet", label: "Wallet or payment", refuse: true, none: NO_PAY,
    does: "holds money or crypto and pays or signs for you",
    words: ["crypto wallet", "bitcoin wallet", "ethereum wallet", "web3 wallet", "metamask", "phantom wallet", "coinbase wallet", "trust wallet", "auto checkout", "autobuy", "auto buy", "one-click checkout", "pay with"],
    offers: [],
  },
  {
    id: "blocker", label: "Ad and tracker blocker",
    does: "blocks ads and trackers on the pages you visit",
    words: ["ad blocker", "adblock", "adblocker", "ad block", "block ads", "blocks ads", "ublock", "adguard", "ghostery", "privacy badger", "disconnect", "tracker blocker", "block trackers", "blocks trackers", "trackers", "content blocker"],
    offers: [{ via: "lab", name: "X-ray", how: "Site information lists the other sites a page sent requests to, with counts, and can outline what each put on the page. The Browser also blocks third-party cookies unless you turned that off. Mini does not hide ads.", target: { kind: "lab", lab: LAB.xray } }],
  },
  {
    id: "password", label: "Password manager",
    does: "keeps your passwords and fills them in when you sign in",
    words: ["password manager", "passwords", "password", "passkeys", "1password", "bitwarden", "lastpass", "dashlane", "keeper password", "nordpass", "roboform", "enpass", "proton pass", "keepass"],
    offers: [{ via: "builtin", name: "Vault", how: "Vault keeps your logins and makes live two-factor codes, on this device.", target: { kind: "vault" } }],
  },
  {
    id: "tabs", label: "Tab manager",
    does: "groups, saves or puts to sleep the tabs you have open",
    words: ["tab manager", "tab", "tabs", "onetab", "one tab", "tab suspender", "the great suspender", "suspend tabs", "session buddy", "session manager", "toby", "workona", "tab wrangler", "tab groups"],
    offers: [{ via: "builtin", name: "Snooze", how: "The Browser puts tabs you are not using to sleep on its own, and Snooze this tab in More puts one away until any time you pick, once or again and again.", target: { kind: "menu", label: "Snooze this tab is in More." } }],
  },
  {
    id: "reader", label: "Reader view",
    does: "shows an article without the clutter around it",
    words: ["reader view", "reader mode", "reading mode", "mercury reader", "just read", "readability", "distraction-free", "distraction free", "clutter-free", "declutter"],
    offers: [{ via: "builtin", name: "Reader", how: "Reader mode is built in: press the Reader button on an article, and Reader appearance sets the font, size and theme.", target: { kind: "reader" } }],
  },
  {
    id: "dark", label: "Dark mode",
    does: "paints web pages in dark colours",
    words: ["dark mode", "dark reader", "dark theme", "night mode", "night eye", "midnight lizard", "turn off the lights"],
    offers: [
      { via: "builtin", name: "Reader", how: "Reader appearance has a dark theme for articles. Mini does not repaint every site in dark colours.", target: { kind: "reader" } },
      { via: "builtin", name: "Appearance", how: "Settings › Appearance makes Mini itself dark.", target: { kind: "appearance" } },
    ],
  },
  {
    id: "clipper", label: "Web clipper",
    does: "saves pages, or parts of them, to your notes",
    words: ["web clipper", "clipper", "clip", "evernote", "onenote", "notion", "save to notes", "save pages", "save articles"],
    offers: [{ via: "builtin", name: "Save to Notes", how: "Save page to Notes and Save selection to Notes are in More, and under More… in a page's right-click menu.", target: { kind: "menu", label: "Save page to Notes is in More." } }],
  },
  {
    id: "readlater", label: "Read-later list",
    does: "saves pages to read later",
    words: ["read later", "read it later", "reading list", "pocket", "raindrop", "instapaper", "bookmark manager", "bookmarks"],
    offers: [
      { via: "builtin", name: "Read later", get how() { return `${shiftModChord("B")} puts a page on your Read later list with its words, so its tab can close and you can read it offline. Read later is in More.`; }, target: { kind: "readlater" } },
      { via: "recipe", name: "Read later digest", how: "A recipe that groups your bookmarks by topic in one note, to read when you have time.", target: { kind: "recipe", id: "read-later-digest" } },
    ],
  },
  {
    id: "highlighter", label: "Highlighter",
    does: "highlights passages on web pages and keeps them",
    words: ["highlighter", "highlight", "highlights", "liner", "weava", "glasp", "annotate", "annotations"],
    offers: [{ via: "lab", name: "Gathered highlights", how: "In Reader, mark passages and see them gathered beside the article, to copy, send to Notes or jump back to.", target: { kind: "lab", lab: LAB.gathered } }],
  },
  {
    id: "downloads", label: "Download manager",
    does: "keeps track of your downloads",
    words: ["download manager", "downloads manager", "downloads"],
    offers: [{ via: "lab", name: "Downloads land", how: "A finished download lands as a card in the pane that started it, with a shelf of recent ones.", target: { kind: "lab", lab: LAB.downloads } }],
  },
  {
    id: "monitor", label: "Page change monitor",
    does: "tells you when a web page changes",
    words: ["page monitor", "website monitor", "change detection", "page changes", "website changes", "distill", "visualping", "monitor changes", "watch a page"],
    offers: [
      { via: "builtin", name: "Watch this page", how: "Mini looks at the page for you, also with the Browser closed, and tells you when it says what you wait for or anything new.", target: { kind: "menu", label: "Watch this page is in More." } },
      { via: "builtin", name: "Watched pages", how: "Mini checks a page by itself and tells you, or shows what changed since your last visit.", target: { kind: "menu", label: "Watched pages" } },
      { via: "recipe", name: "Watch a web page", how: "A recipe that compares a page's text on a schedule while the Browser is open.", target: { kind: "recipe", id: "watch-page" } },
    ],
  },
  {
    id: "summary", label: "Page summariser",
    does: "summarises the page you are reading",
    words: ["summarize", "summarise", "summarizer", "summariser", "summary", "summaries", "tldr", "tl;dr"],
    offers: [
      { via: "lab", name: "Rewritten for you", how: "In Reader, Rewrite for me makes an article shorter or plainer, every sentence tied to the passage it came from.", target: { kind: "lab", lab: LAB.rewrite } },
      { via: "recipe", name: "Summarise this page", how: "A recipe that boils a page down to five bullets in Notes, after you press Run.", target: { kind: "recipe", id: "summarise-page" } },
    ],
  },
  {
    id: "useragent", label: "Browser switcher",
    does: "makes sites see another browser, or opens them in one",
    words: ["user-agent", "user agent", "useragent", "ie tab", "internet explorer", "open in chrome", "open in firefox", "browser switcher"],
    offers: [{ via: "builtin", name: "How Mini browses", how: "How Mini browses, in More, says which engine this tab uses, reopens it in another one this computer has, and can keep one for a site.", target: { kind: "menu", label: "How Mini browses is in More." } }],
  },
  {
    id: "translator", label: "Translator",
    does: "translates web pages into your language",
    words: ["translate", "translator", "translation", "google translate", "deepl", "immersive translate"],
    offers: [],
    none: "Mini has no translator built in yet, and no recipe for it.",
  },
];

/** Least score for a match: one hit in the name, one in the categories, or two in the description. */
export const MIN_SCORE = 2;
const W_NAME = 3, W_CAT = 2, W_DESC = 1;

const CHROME_ID = /^[a-p]{32}$/;
const SLUG = /^[\w%.~-]{1,120}$/;

function host(u: URL): string { return u.hostname.toLowerCase().replace(/\.$/, ""); }

/** The words of a slug: "ublock-origin" -> "ublock origin". */
function slugWords(s: string): string {
  let t = s;
  try { t = decodeURIComponent(s); } catch { /* keep as is */ }
  return t.replace(/[-_+.]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * A store listing address, or null. Chrome: chromewebstore.google.com/detail/<slug>/<id> (or /detail/<id>), and the older
 * chrome.google.com/webstore/detail/<slug>/<id>. Firefox: addons.mozilla.org/<locale>/firefox/addon/<slug> (also without a
 * locale, and /android/). Only https; a store's home, search or category page is not a listing.
 */
export function listingOf(raw: string | null | undefined): ListingLink | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = host(u);
  const parts = u.pathname.split("/").filter(Boolean);
  if (h === "chromewebstore.google.com" || h === "chrome.google.com") {
    const at = h === "chrome.google.com" ? (parts[0] === "webstore" && parts[1] === "detail" ? 2 : -1) : parts[0] === "detail" ? 1 : -1;
    if (at < 0) return null;
    const rest = parts.slice(at, at + 2);
    if (!rest.length || !rest.every((p) => SLUG.test(p))) return null;
    const id = rest.find((p) => CHROME_ID.test(p));
    const slug = rest.find((p) => !CHROME_ID.test(p));
    if (!id && !slug) return null;
    return { store: "chrome", key: id ?? (slug as string), slug: slug ? slugWords(slug) : "" };
  }
  if (h === "addons.mozilla.org") {
    const i = parts.indexOf("addon");
    if (i < 1 || (parts[i - 1] !== "firefox" && parts[i - 1] !== "android")) return null;
    const slug = parts[i + 1];
    if (!slug || !SLUG.test(slug)) return null;
    return { store: "firefox", key: slug.toLowerCase(), slug: slugWords(slug) };
  }
  return null;
}

/** Two addresses show the same listing. */
export const sameListing = (a: ListingLink | null, b: ListingLink | null): boolean => !!a && !!b && a.store === b.store && a.key === b.key;

/**
 * Runs in the listing page the tab already shows, and returns a few of its own words: its title, its Open Graph title and
 * description, its meta description, and the text of the store's category links. Fetches nothing and changes nothing.
 */
export const LISTING_READ_SCRIPT = `(function(){try{
function m(sel){var e=document.querySelector(sel);return e&&typeof e.content==='string'?e.content.slice(0,600):'';}
var cats=[],seen={},links=document.querySelectorAll('a[href*="/category/"]');
for(var i=0;i<links.length&&cats.length<6;i++){var t=String(links[i].textContent||'').replace(/\\s+/g,' ').trim().slice(0,40);if(t&&!seen[t]){seen[t]=1;cats.push(t);}}
return {url:String(location.href).slice(0,2048),title:String(document.title||'').slice(0,300),ogTitle:m('meta[property="og:title"]'),ogDescription:m('meta[property="og:description"]'),description:m('meta[name="description"]'),categories:cats,loading:document.readyState==='loading'};
}catch(e){return null;}})()`;

/** The page answered while it was still arriving: its title and meta tags may not be there yet, so the answer is not one to keep. */
export const stillLoading = (raw: unknown): boolean => !!raw && typeof raw === "object" && (raw as Record<string, unknown>).loading === true;

const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

/** The extension's name from a page or tab title: the store's own words around it taken off. */
export function nameFromTitle(title: string): string {
  return clean(title, 300)
    .replace(/\s*[-–—|]\s*Chrome Web Store\s*$/i, "")
    .replace(/\s*[-–—]\s*Get this Extension for.*$/i, "")
    .replace(/\s*[-–—]\s*(Firefox|Mozilla) Add-ons.*$/i, "")
    .replace(/\s*[-–—]\s*Add-ons for Firefox.*$/i, "")
    .trim()
    .slice(0, 80)
    .trim();
}

/** The first sentence of a description, capped. */
export function firstSentence(text: string, max = 180): string {
  const t = clean(text, 600);
  const m = /^(.{12,}?[.!?])(\s|$)/.exec(t);
  const one = m ? m[1] : t;
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/** The slug's words with each word's first letter raised, as a name to show when nothing better is known. */
const titleCase = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/**
 * What a listing says, from the read script's answer. The answer counts only when it is for the same listing as the tab's address
 * (a page that moved on is ignored) and no longer loading. A still-loading reply after the retry limit is unread: only
 * its address can supply a name, since both its own metadata and the tab's title may be provisional. Otherwise, when
 * the page could not be read, the name comes from the tab's title or the address's slug and nothing else is known.
 */
export function readListing(raw: unknown, link: ListingLink, tabTitle = ""): Listing {
  if (stillLoading(raw)) {
    return { store: link.store, name: titleCase(link.slug) || "This extension", description: "", categories: [], fromPage: false };
  }
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const fallbackName = nameFromTitle(tabTitle) || titleCase(link.slug) || "This extension";
  if (!r || !sameListing(listingOf(typeof r.url === "string" ? r.url : null), link)) {
    return { store: link.store, name: fallbackName, description: "", categories: [], fromPage: false };
  }
  const own = nameFromTitle(clean(r.ogTitle, 300)) || nameFromTitle(clean(r.title, 300));
  const description = clean(r.ogDescription, 600) || clean(r.description, 600);
  const cats = Array.isArray(r.categories) ? r.categories.map((c) => clean(c, 40)).filter(Boolean).slice(0, 6) : [];
  // A page that gave no name of its own is newer than the tab's title, which may still be the page before: name it from the address.
  const name = own || titleCase(link.slug) || fallbackName;
  return { store: link.store, name, description, categories: [...new Set(cats)], fromPage: !!(own || description || cats.length) };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = new Map<string, RegExp>();
function has(text: string, word: string): boolean {
  let re = wordRe.get(word);
  if (!re) { re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(word)}($|[^\\p{L}\\p{N}])`, "u"); wordRe.set(word, re); }
  return re.test(text);
}

/** How strongly a listing points to a kind, and whether its name does. */
export function scoreKind(l: Pick<Listing, "name" | "description" | "categories">, k: Kind): { score: number; inName: boolean } {
  const name = l.name.toLowerCase(), desc = l.description.toLowerCase(), cats = l.categories.join(" · ").toLowerCase();
  let score = 0, inName = false;
  for (const w of k.words) {
    if (has(name, w)) { score += W_NAME; inName = true; }
    if (has(cats, w)) score += W_CAT;
    if (has(desc, w)) score += W_DESC;
  }
  return { score, inName };
}

export interface Match {
  /** The kind it is, or null when nothing in the table matched. */
  kind: Kind | null;
  /** True when the kind's job is to change prices or pay, so nothing fills the hole on purpose. */
  refused: boolean;
}

/**
 * The kind a listing is. The best score wins, at least MIN_SCORE. A refused kind is held to less, so that anything whose job is to
 * change prices or pay is never offered a built-in: named in the extension's own name it wins outright, and otherwise any hit wins
 * unless another kind scores higher (a tie goes to the refused kind).
 */
export function matchListing(l: Pick<Listing, "name" | "description" | "categories">): Match {
  let best: Kind | null = null, bestScore = 0, refused: Kind | null = null, refusedScore = 0;
  for (const k of KINDS) {
    const { score, inName } = scoreKind(l, k);
    if (k.refuse) {
      if (inName) return { kind: k, refused: true };
      if (score > refusedScore) { refused = k; refusedScore = score; }
    } else if (score > bestScore) { best = k; bestScore = score; }
  }
  if (refused && refusedScore >= bestScore) return { kind: refused, refused: true };
  if (!best || bestScore < MIN_SCORE) return { kind: null, refused: false };
  return { kind: best, refused: false };
}

/** The one sentence on what the extension does: the kind's words when it matched, else the listing's own first sentence, quoted. */
export function oneSentence(l: Listing, m: Match): string {
  if (m.kind) return `${l.name} ${m.kind.does}.`;
  const own = l.description ? firstSentence(l.description) : "";
  if (own) return `${l.name}, in its listing's words: “${own}”`;
  return l.fromPage ? `${l.name}'s listing doesn't say plainly what it does.` : `Mini couldn't read ${l.name}'s listing on this page, so it can't say what it does.`;
}

/** What the panel says when nothing fills the hole. */
export function noneSentence(m: Match): string {
  if (m.kind?.none) return m.kind.none;
  return "Nothing in Mini matches this one yet. Mini knows the common kinds: blockers, password managers, tab managers, readers, clippers, dark mode and translators.";
}

/** The store's name, for the panel. */
export const storeName = (s: Store): string => (s === "chrome" ? "Chrome Web Store" : "Firefox Add-ons");

/** One line of mini://extensions (BRW-19): a common kind of extension and what in Mini does its job, or why nothing does. */
export interface InsteadRow { label: string; does: string; offers: readonly { name: string; via: Offer["via"] }[]; none?: string }

/**
 * BRW-19, the Extensions page: the curated table read as a list, kinds with something in Mini first (in the table's order), then
 * those with nothing yet, then the ones refused on purpose. Pure; nothing is read from a store.
 */
export function insteadRows(kinds: readonly Kind[] = KINDS): InsteadRow[] {
  const row = (k: Kind): InsteadRow => ({ label: k.label, does: k.does, offers: k.refuse ? [] : k.offers.map((o) => ({ name: o.name, via: o.via })), ...(k.refuse || !k.offers.length ? { none: k.none ?? "Nothing in Mini does this yet." } : {}) });
  const helped = kinds.filter((k) => !k.refuse && k.offers.length);
  const nothing = kinds.filter((k) => !k.refuse && !k.offers.length);
  const refused = kinds.filter((k) => k.refuse);
  return [...helped, ...nothing, ...refused].map(row);
}
