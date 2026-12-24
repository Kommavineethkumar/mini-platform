// Links become cards: a web address pasted or dropped on the board is put down as a small sticky that names the page and its site
// and opens it again (shapeSource.ts), instead of a line of address nobody can read. Several addresses, one to a line, make a card
// each. Words dragged from a page or a note become a sticky with the words, and the way back when the drag names the page.
//
// Nothing is fetched. The title is what the drag or the copy says (a link's own words, a Browser tab's title); without one it is read
// from the address itself ("/wiki/Cell_biology" is "Cell biology"). The address on the card is cleaned as every source is
// (`sourceUrl`): no password, session or advert fields. A private tab puts no address in its drag, and is not taken at all.
//
// Pure but for reading the copied HTML into an inert document, which loads and runs nothing.
import { parseSource, sourceLabel, sourceUrl, type SourceRef } from "@mini/sdk";
import type { CopiedShapes } from "./boardClipboard";
import { between } from "./fractional";
import { MAX_TEXT, type BoxShape, type ShapeId } from "./model";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";

export interface Link { url: string; title?: string }
/** What a paste or a drop carries, by type: a DataTransfer, or a test's stand-in. */
export interface Carried { readonly types: readonly string[]; getData(type: string): string }

/** The most cards one paste or drop makes. */
export const LINKS_MAX = 100;
/** A Mini Browser tab (apps/browser/src/tabDrag.ts) and a finished download (landing.ts), by the types their drags carry. */
export const TAB_MIME = "application/x-mini-browser-tab";
const DOWNLOAD_MIME = "application/x-mini-download";
const TITLE_MAX = 120;
const PATH_MAX = 60;

const line = (s: string): string => s.replace(/\s+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const ADDRESS = /^https?:\/\/[^\s<>"]+$/i;
export const siteOf = (url: string): string => new URL(url).host.replace(/^www\./, "");

/** Path parts that name a kind of page rather than the page. */
const PLAIN = new Set(["index", "home", "default", "watch", "view", "edit", "item", "items", "post", "posts", "article", "articles", "page", "pages", "search", "main", "master", "blob", "tree", "wiki", "docs", "blog", "news", "en"]);

/** A title read from an address: its last readable part, or null when there is none ("/watch?v=…", "/a/81273"). */
export function titleFromUrl(url: string): string | null {
  const parts = new URL(url).pathname.split("/").filter(Boolean).reverse().slice(0, 3);
  for (const part of parts) {
    let s = part;
    try { s = decodeURIComponent(part); } catch { /* as it is written */ }
    s = line(s.replace(/\.(html?|php|aspx?|md|pdf)$/i, "").replace(/[-_+]+/g, " ")).replace(/ (?=[0-9a-f]*\d)[0-9a-f]{8,}$/i, "");
    if (!/\p{L}{2,}/u.test(s) || PLAIN.has(s.toLowerCase())) continue;
    // A long run of letters and digits is an id, not a name.
    if (s.split(" ").some((w) => w.length >= 8 && /\d/.test(w) && /\p{L}/u.test(w))) continue;
    return cut(s.charAt(0).toUpperCase() + s.slice(1), TITLE_MAX);
  }
  return null;
}

/** The addresses in a text that is nothing but addresses, one to a line, each once; null for anything else. */
export function linksIn(text: string): Link[] | null {
  if (!text || text.length > 400_000) return null;
  const rows = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  if (!rows.length || !rows.every((r) => ADDRESS.test(r))) return null;
  const urls = rows.map((r) => sourceUrl(r));
  if (!urls.every((u): u is string => u !== null)) return null;
  return [...new Set(urls)].map((url) => ({ url }));
}

const usable = (title: string): string => { const t = cut(line(title), TITLE_MAX); return ADDRESS.test(t) ? "" : t; };

/** The titles a copy or drag gives its links: the words of each link in its HTML, and the pairs Firefox writes. By cleaned address. */
export function titlesIn(d: Carried): Map<string, string> {
  const out = new Map<string, string>();
  const add = (href: string | null | undefined, title: string | null | undefined) => {
    const url = sourceUrl(href), words = usable(title ?? "");
    if (url && words && !out.has(url)) out.set(url, words);
  };
  const html = d.types.includes("text/html") ? d.getData("text/html") : "";
  if (html && html.length <= 2_000_000 && typeof DOMParser !== "undefined") {
    for (const a of new DOMParser().parseFromString(html, "text/html").querySelectorAll("a[href]")) add(a.getAttribute("href"), a.textContent);
  }
  const moz = d.types.includes("text/x-moz-url") ? d.getData("text/x-moz-url").split(/\r?\n/) : [];
  for (let i = 0; i + 1 < moz.length; i += 2) add(moz[i], moz[i + 1]);
  return out;
}

const titled = (links: readonly Link[], titles: ReadonlyMap<string, string>): Link[] =>
  links.map((l) => { const title = titles.get(l.url); return title ? { url: l.url, title } : l; });

/** The links a paste is made of, with the titles the copy gave; null when it holds anything but addresses. */
export function pastedLinks(d: Carried): Link[] | null {
  const links = linksIn(d.getData("text/plain"));
  return links && titled(links, titlesIn(d));
}

export type Dropped = { links: Link[] } | { words: string; source: SourceRef | null };

/** Whether a drag may hold something for the board, from its types alone (its data cannot be read until it is dropped). */
export function mayTake(types: readonly string[]): boolean {
  if (types.includes("Files") || types.includes(DOWNLOAD_MIME)) return false;
  // A private tab's drag names no address, so all it has is the tab's own type.
  if (types.includes(TAB_MIME)) return types.includes("text/uri-list");
  return types.includes("text/uri-list") || types.includes("text/plain");
}

/** What was dropped: links, or words with where they came from. Null when there is nothing the board can hold. */
export function readDrop(d: Carried): Dropped | null {
  if (!mayTake(d.types)) return null;
  const titles = titlesIn(d);
  if (d.types.includes(TAB_MIME)) {
    let tab: { url?: unknown; title?: unknown } | null;
    try { tab = JSON.parse(d.getData(TAB_MIME)); } catch { return null; }
    const url = sourceUrl(tab?.url), title = typeof tab?.title === "string" ? usable(tab.title) : "";
    return url ? { links: [title ? { url, title } : { url }] } : null;
  }
  const list = d.getData("text/uri-list").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#")).join("\n");
  const words = d.getData("text/plain").replace(/\r\n?/g, "\n").trim();
  if (list) {
    // Something with an address that is not a page (a file on this computer): its path is not for a board.
    const links = linksIn(list), first = links?.[0];
    if (!links || !first) return null;
    if (!words || linksIn(words) || titles.get(first.url) === usable(words)) return { links: titled(links, titles) };
    const title = titles.get(first.url);
    return { words, source: parseSource({ kind: "page", url: first.url, quote: words, ...(title ? { title } : {}) }) };
  }
  const links = linksIn(words);
  if (links) return { links: titled(links, titles) };
  return words ? { words, source: null } : null;
}

// ------------------------------------------------------------------ on the board

/** A link's source, named by its title or, without one, by what its address reads as. */
export function linkSource(l: Link): SourceRef | null {
  const title = l.title ?? titleFromUrl(l.url);
  return parseSource({ kind: "page", url: l.url, ...(title ? { title } : {}) });
}

/** What a card says: the title and the site under it, or the site and the path when the address has no readable name. */
export function linkText(url: string, title: string | undefined): string {
  const site = siteOf(url);
  if (title && title !== site) return `${title}\n${site}`;
  const u = new URL(url), path = `${u.pathname}${u.search}`;
  return path === "/" ? site : `${site}\n${cut(path, PATH_MAX)}`;
}

const CARD_W = 200;
const CARD_H = 88;
const GAP = 24;
const COLUMNS = 4;

const card = (at: { x: number; y: number }, h: number, text: string, source: SourceRef | null, pos: string, look: Pick<BoxShape, "fill" | "stroke">, w = CARD_W): BoxShape => ({
  kind: "sticky", parent: { id: "root", pos }, x: at.x, y: at.y, w, h, rot: 0, ...look, text, ...(source ? { source } : {}),
});

/** A card per link, in rows of up to four, as shapes a paste puts down (boardClipboard.ts `pasteOps`). Plain in colour, so thoughts on coloured notes stand out from them. */
export function linkCards(links: readonly Link[]): CopiedShapes {
  const doc = new Map<ShapeId, BoxShape>(), top: ShapeId[] = [];
  const cols = links.length <= COLUMNS ? Math.min(links.length, 2) : COLUMNS;
  let y = 0, pos: string | null = null;
  for (let row = 0; row < links.length; row += cols) {
    const made = links.slice(row, row + cols).map((l) => {
      const source = linkSource(l), text = linkText(l.url, source?.title);
      return { source, text, h: quoteStickyHeight(text, CARD_W, CARD_H, TEXT_SIZE) };
    });
    const h = Math.max(...made.map((m) => m.h));
    for (const [i, m] of made.entries()) {
      const id: ShapeId = `c:${top.length + 1}`;
      pos = between(pos, null);
      doc.set(id, card({ x: i * (CARD_W + GAP), y }, h, m.text, m.source, pos, { fill: "neutral", stroke: "none" }));
      top.push(id);
    }
    y += h + GAP;
  }
  return { doc, top };
}

/** A sticky with dropped words and, on its last line, where they came from; `"long"` past what a shape holds. */
export function wordsCard(words: string, source: SourceRef | null, look: Pick<BoxShape, "fill" | "stroke">): CopiedShapes | "long" {
  const body = words.replace(/\n{3,}/g, "\n\n").trim(), text = source ? `${body}\n\n${sourceLabel(source)}` : body;
  if (text.length > MAX_TEXT) return "long";
  const w = 220, id: ShapeId = "c:1";
  return { doc: new Map([[id, card({ x: 0, y: 0 }, quoteStickyHeight(text, w, 140, TEXT_SIZE), text, source, between(null, null), look, w)]]), top: [id] };
}

/** "1 link is on the board." */
export const linksWords = (n: number): string => (n === 1 ? "1 link is on the board." : `${n} links are on the board.`);
