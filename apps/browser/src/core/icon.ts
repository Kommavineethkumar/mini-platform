// Small generated icons: a letter tile per site (the fallback when a page gave no icon) and a few fixed ones.
// Pure strings, so the worker can build them too.
import { hostOf, INTERNAL_SCHEME } from "./url";

const TILE = ["#5b6cf0", "#d9822b", "#2c9f6b", "#c2477d", "#2b8fbd", "#8a5cd6", "#3d3d45", "#1f9d8b", "#2b6fd6", "#24292f"];

export function tileColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TILE[h % TILE.length];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function tileSvg(letter: string, color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><text x="16" y="22" text-anchor="middle" font-family="-webkit-system-font,-apple-system,Helvetica,Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">${esc(letter)}</text></svg>`;
}

/** The Browser's own pages wear the picture they have in its menus (the kit's icons, which the worker does not carry). */
const GLYPH: Record<string, string> = {
  newtab: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  bookmarks: '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/>',
  readlater: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
  collections: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  answers: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>',
  watched: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  extensions: '<path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z"/>',
  compare: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/>',
};
GLYPH.updates = GLYPH.watched!;
GLYPH.data = '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>';
const glyphSvg = (paths: string, color: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><g transform="translate(6.4 6.4) scale(.8)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;

export const svgDataUrl = (svg: string) => "data:image/svg+xml," + encodeURIComponent(svg);

/** First letter a person would read as the site's initial. */
export function siteLetter(host: string): string {
  return (siteName(host).replace(/^[^a-z0-9]+/i, "")[0] ?? "?").toUpperCase();
}

/**
 * The part of a host a person reads as the site's name: "wikipedia" for en.wikipedia.org, "ycombinator" for
 * news.ycombinator.com, "bbc" for www.bbc.co.uk. An address, a one-word host or a port is kept as it is.
 */
export function siteName(host: string): string {
  const h = host.replace(/:\d+$/, "").toLowerCase();
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.startsWith("[")) return h;
  const [tld = "", second = "", third = ""] = h.split(".").filter(Boolean).reverse();
  if (!second) return h;
  // A country code under a short generic label (co.uk, com.au, ne.jp): the name is one label further left.
  if (third && tld.length === 2 && second.length <= 3) return third;
  return second;
}

/** Icon for a tab that has no real favicon yet. */
export function fallbackIcon(url: string, opts: { private?: boolean; title?: string } = {}): string {
  if (opts.private) return svgDataUrl(tileSvg("P", "#7047d6"));
  if (url.startsWith(INTERNAL_SCHEME)) {
    return svgDataUrl(glyphSvg(GLYPH[url.slice(INTERNAL_SCHEME.length).split("/")[0] ?? ""] ?? GLYPH.newtab!, "#6b6b73")); // style-ok: drawn as a picture of its own, where Mini's tokens do not reach
  }
  const host = hostOf(url) || opts.title || "?";
  return svgDataUrl(tileSvg(siteLetter(host), tileColor(host)));
}

/** The shell shows icons up to 8 KB. */
export const MAX_ICON = 8 * 1024;
export const validIcon = (u: unknown): u is string => typeof u === "string" && /^data:image\/(png|jpeg|svg\+xml|x-icon|vnd\.microsoft\.icon|webp|gif)[;,]/i.test(u) && u.length <= MAX_ICON;
