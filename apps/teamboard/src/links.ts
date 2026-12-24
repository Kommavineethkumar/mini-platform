// Addresses in what people write on a task: split out of a comment so they can be pressed, and listed under the notes, whose
// text box cannot be pressed. Web addresses (only http and https), and Mini's own links to an item in an app. Pure.
import { itemLinkParts, type ItemLink } from "@mini/types/itemLink";

export interface WebLink {
  href: string;
  /** Where it goes, as a person reads it: the site, then the start of the page's address. */
  where: string;
  /** The words of a Markdown link, `[Spec](https://…)`. */
  name?: string;
}

const FOUND = /\bhttps?:\/\/[^\s<>"[\]]+|\bwww\.[^\s<>"[\]]+/gi;
const PAIRS: Record<string, string> = { ")": "(", "}": "{" };
const count = (s: string, c: string) => s.split(c).length - 1;

/** The address without the punctuation of the sentence around it: "(see https://a.co/b)." ends at the b. */
function trimmed(raw: string): string {
  let s = raw;
  for (;;) {
    const last = s.slice(-1), opens = PAIRS[last];
    if (/[.,;:!?'*_`’”»…|]/.test(last) || (opens && count(s, last) > count(s, opens))) s = s.slice(0, -1);
    else return s;
  }
}

function linkOf(text: string): WebLink | null {
  let url: URL;
  try { url = new URL(/^https?:/i.test(text) ? text : `https://${text}`); } catch { return null; }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.replace(/^www\.?/, "")) return null;
  let path = `${url.pathname}${url.search}${url.hash}`;
  // Readable letters for %C3%A9, but never a space or a hidden character that would make it read as another address.
  try { const plain = decodeURI(path); if (!/[\s\p{C}]/u.test(plain)) path = plain; } catch { /* a stray percent sign: as it is written */ }
  return { href: url.href, where: `${url.host.replace(/^www\./, "")}${path === "/" ? "" : path}` };
}

export interface TextPart { text: string; link?: WebLink; /** A link to an item in an app. */ item?: ItemLink }

/** The text in order, cut where an address starts and ends. Joined together the parts are the text again. */
export function splitLinks(text: string): TextPart[] {
  return itemLinkParts(text).flatMap((p): TextPart[] => ("link" in p ? [{ text: p.raw, item: p.link }] : splitWeb(p.text)));
}

function splitWeb(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(FOUND)) {
    const shown = trimmed(m[0]), link = linkOf(shown);
    if (!link) continue;
    const name = /\[([^[\]\n]{1,120})\]\($/.exec(text.slice(Math.max(0, m.index - 124), m.index))?.[1]?.trim();
    if (m.index > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ text: shown, link: name ? { ...link, name } : link });
    at = m.index + shown.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** Each address in the notes once, in order. */
export function linksIn(text: string): WebLink[] {
  const seen = new Map<string, WebLink>();
  for (const { link } of splitLinks(text)) if (link && !seen.has(link.href)) seen.set(link.href, link);
  return [...seen.values()];
}

/** Each item the notes link to once, in order. */
export function itemsIn(text: string): ItemLink[] {
  const seen = new Map<string, ItemLink>();
  for (const { item } of splitLinks(text)) if (item && !seen.has(`${item.app} ${item.key}`)) seen.set(`${item.app} ${item.key}`, item);
  return [...seen.values()];
}
