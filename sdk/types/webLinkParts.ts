// The web addresses in a message, for whoever shows one: the discussion on an item, and Messages in Portal and Board. Pure.
import { withoutEnd } from "./itemLink";

const SENTENCE = ".,;:!?";
/** An address without what belongs to the sentence after it. A bracket that was opened before the address closes after it. */
function trimmed(raw: string): string {
  let url = withoutEnd(raw, SENTENCE), open = 0;
  for (const c of url) open += c === "(" ? 1 : c === ")" ? -1 : 0;
  // Counted once: with thousands of brackets, counting again for each would hold up everyone who reads the comment.
  while (open < 0 && url.endsWith(")")) {
    let end = url.length;
    while (open < 0 && url.charAt(end - 1) === ")") { end--; open++; }
    url = withoutEnd(url.slice(0, end), SENTENCE);
  }
  return url;
}

const LINK = /https?:\/\/[^\s<>"'`{}|\\^]+/gi;
/** Text and the web addresses in it. Only http and https, and only what `URL` agrees is one. */
export function linkParts(text: string): ({ text: string } | { url: string })[] {
  const out: ({ text: string } | { url: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const url = trimmed(m[0]);
    const parsed = URL.canParse(url) ? new URL(url) : null;
    if (!parsed?.hostname || parsed.username || parsed.password) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ url });
    last = m.index + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
