// The words that were looked for, marked in the cards that have them. The front and the back take one line in a row: where the word
// would be cut off at its end, the text begins shortly before it.
import type { ComponentChildren } from "preact";
import { folded } from "./decks";

/** So much of a text is in sight in a row for certain, also in a narrow window. */
const IN_SIGHT = 32;
const BEFORE = 14;

/** `text` in turn as it is and as it was looked for: every second part is one of the words of `query`. */
export function foundParts(text: string, query: string): string[] {
  const asked = folded(query).split(/\s+/).filter(Boolean), long = asked.filter((w) => w.length > 1);
  // A word that has only just begun, beside whole ones, would mark a letter in every other word.
  const words = long.length ? long : asked;
  // One letter can fold to more than one, or to none: `at` leads from the folded text back to the letters.
  let plain = "";
  const at: number[] = [];
  for (let i = 0; i < text.length;) {
    const letter = String.fromCodePoint(text.codePointAt(i) ?? 0), as = folded(letter);
    for (let n = 0; n < as.length; n++) at.push(i);
    plain += as;
    i += letter.length;
  }
  at.push(text.length);
  const hits: [number, number][] = [];
  for (const w of words) for (let i = plain.indexOf(w); i >= 0; i = plain.indexOf(w, i + w.length)) hits.push([at[i] ?? 0, endOf(text, at, i + w.length)]);
  hits.sort((a, b) => a[0] - b[0]);
  const out: string[] = [];
  let done = 0;
  for (const [from, to] of hits) {
    if (to <= done) continue;
    if (from <= done && out.length) out[out.length - 1] += text.slice(done, to);
    else out.push(text.slice(done, from), text.slice(from, to));
    done = to;
  }
  return [...out, text.slice(done)];
}
/** Where the letter before the folded place `end` ends, with the accents that belong to it. */
function endOf(text: string, at: readonly number[], end: number): number {
  const to = at[end] ?? text.length;
  const last = at[end - 1] ?? 0;
  return to === last ? last + String.fromCodePoint(text.codePointAt(last) ?? 0).length : to;
}

/** A side of a card in a list that was searched. */
export function Found({ children, query }: { children: string; query: string }) {
  const parts = foundParts(children, query), [first = "", ...rest] = parts;
  const cut = rest.length > 1 && first.length > IN_SIGHT ? first.length - BEFORE : 0;
  // From the start of a word, where there is one close by.
  const from = cut && (first.indexOf(" ", cut) + 1 || cut), lead = from ? `…${first.slice(from)}` : first;
  return <span dir="auto" class="words">{[lead, ...rest].map((p, i): ComponentChildren => (i % 2 ? <mark key={i}>{p}</mark> : p))}</span>;
}
