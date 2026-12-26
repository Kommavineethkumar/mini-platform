// The page's words made short and plain. Apart from page.ts, so that what only says something does not load what reads pages. Pure.

/** One line of plain words: no control characters, none that turn text around, white space folded. */
export const clean = (s: string): string => s.replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
export const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`);
/** "shop.example.com" for an address: what a page is called until it says its name. */
export const hostName = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "The page"; } };
