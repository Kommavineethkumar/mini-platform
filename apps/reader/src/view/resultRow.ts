// How a match is listed in the Results panel: its line cut at whole words, with the words looked for marked in it. Pure.
import { findInItems, type FindOptions } from "./find";

export interface ResultWords { text: string; marks: [number, number][] }

/** The most letters a broken word at a line's end may have: a longer run is a script written without spaces, and stays. */
const BROKEN = 20;

/** A search's line starts and ends where its count of letters ran out, often inside a word: "…etter lighting" reads as
 *  "…lighting". Never into a match, so a line without one that can be marked is left as it is. */
export function resultWords(snippet: string, query: string, opts: FindOptions): ResultWords {
  const at = (text: string): [number, number][] => findInItems({ strs: [text], eol: [false] }, query, opts)
    .flatMap((m) => m.ranges.map((r): [number, number] => [r.start, r.end]));
  const found = at(snippet), first = found[0], last = found.at(-1);
  if (!first || !last) return { text: snippet, marks: found };
  let from = 0, to = snippet.length;
  if (snippet.startsWith("…")) {
    const space = snippet.indexOf(" ");
    if (space > 0 && space <= BROKEN && space < first[0]) from = space + 1;
  }
  if (snippet.endsWith("…")) {
    const space = snippet.lastIndexOf(" ");
    if (space >= last[1] && snippet.length - space <= BROKEN) to = space;
  }
  const head = from ? "…" : "", text = `${head}${snippet.slice(from, to)}${to < snippet.length ? "…" : ""}`;
  return { text, marks: found.map(([a, b]) => [a - from + head.length, b - from + head.length]) };
}
