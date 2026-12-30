// The words around a text match, cut so the match itself is in sight on a search result's one short line. Pure.

/** How much of the text before the match is worth its room. */
const BEFORE = 6;
const fold = (text: string) => text.toLowerCase();

export interface Around { before: string; hit: string; after: string }

/** `snippet` in three parts, the middle one what was searched for. Without a match to point at, all of it is `after`. */
export function around(snippet: string, query: string): Around {
  const text = snippet.trim(), folded = fold(text), ways = [query.normalize("NFC"), query.normalize("NFD")].map((way) => fold(way.trim()));
  const wanted = ways.find((way) => folded.includes(way)) ?? "";
  const at = wanted && folded.length === text.length ? folded.indexOf(wanted) : -1;
  if (at < 0) return { before: "", hit: "", after: text };
  let from = 0;
  if (at > BEFORE) {
    // From the start of a word: the snippet's own first one is often half of one.
    const space = text.indexOf(" ", at - BEFORE);
    from = space >= 0 && space < at ? space + 1 : at;
  }
  return { before: `${from ? "…" : ""}${text.slice(from, at)}`, hit: text.slice(at, at + wanted.length), after: text.slice(at + wanted.length) };
}
