// A note opened from a search: where the words that were looked for are in it, and the place to open it at. No view.
import { asWritten, folded, searchTerms, unquoted } from "../accents";
import { findAll, type Match } from "./matches";

/** `at`: which of the matches the note opens at; -1 with none. */
export interface Found { matches: Match[]; at: number }

/** Where folded `term` stands in the text as it is written, whatever its accents. */
const everyPlace = (text: string, term: string): Match[] =>
  (term ? [...text.matchAll(new RegExp(asWritten(term), "giu"))].map((m) => ({ from: m.index, to: m.index + m[0].length })) : []);

/**
 * Every place a word of `query` stands in `text`. It opens at the words as they were typed when they stand together, else
 * where all of them stand closest to each other: that is the place a person was looking for, not the first "the".
 */
export function foundIn(text: string, query: string): Found {
  const asked = [...new Set(searchTerms(query))];
  const all: (Match & { word: number })[] = asked.flatMap((w, word) => everyPlace(text, w).map((m) => ({ ...m, word })));
  all.sort((a, b) => a.from - b.from || b.to - a.to);
  // One mark where two words overlap ("note" in "notes"): the longer one.
  const matches: typeof all = [];
  for (const m of all) if (m.from >= (matches[matches.length - 1]?.to ?? 0)) matches.push(m);
  const only = ({ from, to }: Match): Match => ({ from, to });
  if (!matches.length) return { matches: [], at: -1 };
  const phrase = asked.length > 1 ? everyPlace(text, folded(unquoted(query)))[0] : undefined;
  let at = phrase ? matches.findIndex((m) => m.to > phrase.from) : -1;
  if (at < 0) {
    // The shortest stretch that holds every word: its end moves on match by match, and its start as far as it can follow.
    const kinds = new Set(matches.map((m) => m.word)).size, held = new Map<number, number>();
    let first = 0, best = Number.POSITIVE_INFINITY;
    for (const m of matches) {
      held.set(m.word, (held.get(m.word) ?? 0) + 1);
      for (let f = matches[first]; f && held.size === kinds; f = matches[first]) {
        if (m.to - f.from < best) { best = m.to - f.from; at = first; }
        const left = (held.get(f.word) ?? 0) - 1;
        if (left) held.set(f.word, left); else held.delete(f.word);
        first++;
      }
    }
  }
  return { matches: matches.map(only), at };
}

/** The place one line stands at, for a note opened at it from an answer: the one nearest to where it was. */
export function foundLine(text: string, line: string, near: number): Found {
  const matches = findAll(text, line, true);
  let at = -1;
  matches.forEach((m, i) => { if (at < 0 || Math.abs(m.from - near) < Math.abs((matches[at]?.from ?? 0) - near)) at = i; });
  const here = matches[at];
  return here ? { matches: [here], at: 0 } : { matches: [], at: -1 };
}
