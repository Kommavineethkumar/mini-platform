// Stream's link cards: every http(s) address in an entry, and the page a capture cites, drawn as a small card with the site's
// host and, when known, a title. Nothing is fetched: the title is the citation's, or the text of a [markdown](link).
import { scanLines, stripCodeSpans } from "./tags";

export interface LinkCard {
  url: string;
  /** The site, without a leading `www.`. */
  host: string;
  /** The citation's title or a markdown link's text; absent when only the address is known. */
  title?: string;
}

/** The most cards one entry shows. */
export const MAX_CARDS = 4;

const hasControl = (s: string) => [...s].some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; });

/** An address a card may open: http or https with a host, nothing else (no `javascript:`, `data:`, `file:` or relative paths). */
export function safeHttpUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const u = v.trim();
  if (!u || u.length > 2000 || /[\s<>"`\\]/.test(u) || hasControl(u)) return null;
  if (!/^https?:\/\/[^/?#]+/i.test(u)) return null;
  try {
    const parsed = new URL(u);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname ? u : null;
  } catch {
    return null;
  }
}

/** The host a card names: `news.example.com`, without `www.` and without a port. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

const MD_LINK = /\[([^[\]\n]{1,300})\]\((https?:\/\/[^\s()<>]+)\)/gi;
const BARE = /https?:\/\/[^\s<>"'`]+/gi;
/** Punctuation that ends a sentence, not an address. A closing bracket goes too unless the address opened one. */
function trimTail(u: string): string {
  let out = u.replace(/[.,;:!?'"]+$/, "");
  while (/[)\]]$/.test(out)) {
    const close = out.endsWith(")") ? ")" : "]";
    const open = close === ")" ? "(" : "[";
    if (out.split(open).length >= out.split(close).length) break;
    out = out.slice(0, -1).replace(/[.,;:!?'"]+$/, "");
  }
  return out;
}

const oneLine = (s: string, max = 200) => s.replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The link cards of an entry, in order: the cited page first (with its title), then each address in the text that is not in
 * code, each once. A markdown link lends its text as the card's title.
 */
export function linkCards(text: string, cited?: { url?: string; title?: string }): LinkCard[] {
  const out: LinkCard[] = [];
  const seen = new Set<string>();
  const add = (raw: string, title?: string) => {
    const url = safeHttpUrl(raw);
    if (!url || seen.has(url)) return;
    const host = hostOf(url);
    if (!host) return;
    seen.add(url);
    const t = title ? oneLine(title) : "";
    out.push({ url, host, ...(t && t !== url ? { title: t } : {}) });
  };
  if (cited?.url) add(cited.url, cited.title);
  for (const l of scanLines(text)) {
    if (l.code) continue;
    const line = stripCodeSpans(l.text);
    const spans: { url: string; title?: string }[] = [];
    let cursor = 0;
    const bare = (part: string) => { for (const m of part.matchAll(BARE)) spans.push({ url: trimTail(m[0]) }); };
    for (const m of line.matchAll(MD_LINK)) {
      bare(line.slice(cursor, m.index));
      spans.push({ url: m[2] ?? "", title: m[1] });
      cursor = (m.index ?? 0) + m[0].length;
    }
    bare(line.slice(cursor));
    for (const s of spans) add(s.url, s.title);
  }
  return out.slice(0, MAX_CARDS);
}
