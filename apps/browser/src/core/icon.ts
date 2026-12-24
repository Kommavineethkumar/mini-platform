// Small generated icons: a letter tile per site (the fallback when a page gave no icon) and a few fixed ones.
// Pure strings, so the worker can build them too.
import { hostOf, INTERNAL_SCHEME } from "./url";

const TILE = ["#5b6cf0", "#d9822b", "#2c9f6b", "#c2477d", "#2b8fbd", "#8a5cd6", "#3d3d45", "#1f9d8b", "#2b6fd6", "#24292f"];

export function tileColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TILE[h % TILE.length]!;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function tileSvg(letter: string, color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><text x="16" y="22" text-anchor="middle" font-family="-webkit-system-font,-apple-system,Helvetica,Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">${esc(letter)}</text></svg>`;
}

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
    const p = url.slice(INTERNAL_SCHEME.length);
    return svgDataUrl(tileSvg(p === "history" ? "H" : p === "bookmarks" ? "B" : p === "readlater" ? "R" : p === "collections" ? "C" : p === "answers" ? "A" : p === "watched" ? "W" : p === "extensions" ? "E" : p === "updates" ? "U" : p.startsWith("compare") ? "C" : "+", "#6b6b73"));
  }
  const host = hostOf(url) || opts.title || "?";
  return svgDataUrl(tileSvg(siteLetter(host), tileColor(host)));
}

/** The shell shows icons up to 8 KB. */
export const MAX_ICON = 8 * 1024;
export const validIcon = (u: unknown): u is string => typeof u === "string" && /^data:image\/(png|jpeg|svg\+xml|x-icon|vnd\.microsoft\.icon|webp|gif)[;,]/i.test(u) && u.length <= MAX_ICON;
