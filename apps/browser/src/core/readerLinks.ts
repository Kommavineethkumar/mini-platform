// Links in Reader. An article's blocks are plain text, so a link is kept beside its block as a place in that text and the
// address it goes to. Only web addresses (http and https) are kept, by the same check a bookmark's address gets; a link within
// the page has nowhere to go in Reader and stays as words.
import { safeBookmarkUrl } from "./bookmarkImport";

/** A link in a block's text: characters `start` to `end`, and the full web address it goes to. */
export interface TextLink { start: number; end: number; url: string }

/** The most links one block keeps, and the longest address: past these it is a list of links, or not an address to follow. */
const LINK_LIMITS = { block: 200, url: 4096 };

/** Text as Reader keeps it: runs of white space as one space, none at the start. */
const collapsed = (s: string) => s.replace(/\s+/g, " ").trimStart();

/** Where a link goes: a full http(s) address, or null for anything else (another scheme, no address, or this same page). */
export function linkTarget(href: string | null, base: string): string | null {
  const raw = (href ?? "").trim();
  if (!raw || raw.startsWith("#") || raw.length > LINK_LIMITS.url) return null;
  let url: URL, page: URL | null = null;
  try { url = new URL(raw, base); } catch { return null; }
  try { page = new URL(base); } catch { /* no page address to compare with */ }
  if (page && url.hash && url.href.split("#")[0] === page.href.split("#")[0]) return null;
  return safeBookmarkUrl(url.href);
}

/** The links of an element, as places in its text the way Reader keeps it (white space collapsed, ends trimmed). */
export function linksIn(el: Element, base: string): TextLink[] {
  if (!el.querySelector("a[href]")) return [];
  const spans: { from: number; to: number; url: string }[] = [];
  let raw = "";
  let a: Element | null = null, from = 0, url: string | null = null;
  const walk = el.ownerDocument.createTreeWalker(el, 4);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const near = n.parentElement?.closest("a[href]") ?? null;
    const own = near && near !== el && el.contains(near) ? near : null;
    if (own !== a) {
      if (url) spans.push({ from, to: raw.length, url });
      a = own; from = raw.length; url = own && linkTarget(own.getAttribute("href"), base);
    }
    raw += n.nodeValue ?? "";
  }
  if (url) spans.push({ from, to: raw.length, url });
  const out: TextLink[] = [];
  for (const s of spans.slice(0, LINK_LIMITS.block)) {
    const words = raw.slice(s.from, s.to);
    if (!words.trim()) continue;
    const start = collapsed(`${raw.slice(0, s.from + words.length - words.trimStart().length)}.`).length - 1;
    const end = collapsed(raw.slice(0, s.from + words.trimEnd().length)).length;
    if (end > start) out.push({ start, end, url: s.url });
  }
  return out;
}

/**
 * Pieces of a block's text (highlight runs, note references) gathered under the links they are part of, cut where a link starts
 * or ends. A piece without text (a note reference) is never put inside a link, since it is a button of its own.
 */
export function underLinks<P extends object>(pieces: readonly P[], links: readonly TextLink[] | undefined, textOf: (p: P) => string | null, cut: (p: P, text: string) => P): { url?: string; pieces: P[] }[] {
  const out: { url?: string; pieces: P[]; link?: TextLink }[] = [];
  const add = (p: P, link?: TextLink) => {
    const last = out[out.length - 1];
    if (last && last.link === link) last.pieces.push(p); else out.push({ pieces: [p], ...(link ? { link, url: link.url } : {}) });
  };
  let pos = 0;
  let k = 0;
  for (const p of pieces) {
    const text = textOf(p);
    if (text === null) { add(p); continue; }
    let from = 0;
    while (from < text.length) {
      while (links && k < links.length && links[k]!.end <= pos + from) k++;
      const link = links?.[k];
      const inside = !!link && link.start <= pos + from;
      const to = Math.min(text.length, !link ? text.length : (inside ? link.end : link.start) - pos);
      add(from === 0 && to === text.length ? p : cut(p, text.slice(from, to)), inside ? link : undefined);
      from = to;
    }
    pos += text.length;
  }
  return out.map(({ url, pieces: ps }) => ({ ...(url ? { url } : {}), pieces: ps }));
}
