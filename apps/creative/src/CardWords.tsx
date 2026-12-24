// The words on a card, with each web address in them drawn as a short link: its site and page ("github.com › pull 474") in place of a
// long address, opened by a press. The card itself keeps the whole address: editing, copying and other apps get it as it was written.
import type { JSX } from "preact";
import { openLink } from "./CardMedia";
import { linkAddress, linkLine, linkOfHtml } from "./media";

/** A run of plain words, or an address in them with the short words that stand for it. */
export type WordPart = { text: string; url?: undefined } | { text: string; url: string };

const ADDRESS = /https?:\/\/[^\s<>"]+/gi;
const count = (s: string, c: string): number => s.split(c).length - 1;
/** What ends a sentence, not an address; a closing bracket only where the address opened none for it. */
function trimEnd(raw: string): string {
  for (let a = raw; ; a = a.slice(0, -1)) {
    const last = a.at(-1) ?? "";
    const cut = /[.,;:!?'\u2019\u201d]/.test(last) || (last === ")" && count(a, ")") > count(a, "(")) || (last === "]" && count(a, "]") > count(a, "["));
    if (!cut) return a;
  }
}

/** The words of a card in parts, the addresses apart from the rest. */
export function wordParts(text: string): WordPart[] {
  const out: WordPart[] = [];
  let at = 0;
  for (const m of text.matchAll(ADDRESS)) {
    const url = trimEnd(m[0]), u = linkAddress(url);
    if (!u) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: linkLine(u), url });
    at = m.index + url.length;
  }
  if (at < text.length || out.length === 0) out.push({ text: text.slice(at) });
  return out;
}

/** The same words with short links and nothing to press, for where a card is only shown (the stage, the recap). */
export const shortLinks = (text: string): string => (text.includes("://") ? wordParts(text).map((p) => p.text).join("") : text);

/**
 * What a pasted link is written as when its page's name came with it: the name, then the address on its own line. Null for anything
 * else, which is pasted as it is.
 */
export function namedLink(plain: string, html: string): string | null {
  const url = plain.trim();
  if (html === "" || !linkAddress(url)) return null;
  const link = linkOfHtml(html);
  return link?.title && link.url === url && !/^(?:https?:\/\/|www\.)/i.test(link.title) ? `${link.title}\n${url}` : null;
}

export function CardWords({ text }: { text: string }): JSX.Element {
  if (!text.includes("://")) return <>{text}</>;
  return (
    <>
      {wordParts(text).map((p, i) => (p.url === undefined ? p.text : (
        <a key={i} class="card-link" href={p.url} title={p.url} target="_blank" rel="noopener noreferrer" draggable={false}
          onClick={(e) => { e.preventDefault(); void openLink(p.url); }}>{p.text}</a>
      )))}
    </>
  );
}
