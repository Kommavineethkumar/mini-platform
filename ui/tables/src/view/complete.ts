// The rest of a word that is typed into a cell, from what the column says already: "Wa" goes on as "Waiting" where that stands
// in other rows. Only words that come back in a column are offered, so names and notes that are each written once are left alone.
import type { Sheet } from "../types";

/** So many rows are read for it, from the top: enough to know the words of a column, and no wait on a press. */
const READ = 20_000;
/** Longer cells than this are text and not a word that comes back. */
const LONG = 60;

const fold = (s: string): string => s.trim().toLowerCase();

/** What each word of a column is, with the way it is mostly written. `but` is the row that is typed in: it does not count. */
export function columnWords(sheet: Sheet, col: number, but: number): Map<string, string> {
  const ways = new Map<string, Map<string, number>>(), out = new Map<string, string>();
  if (sheet.columns[col]?.kind !== "text") return out;
  for (let row = 0, n = Math.min(sheet.rows, READ); row < n; row++) {
    if (row === but) continue;
    const text = sheet.text(row, col).trim();
    if (!text || text.length > LONG || text.includes("\n")) continue;
    const key = fold(text), as = ways.get(key);
    if (as) as.set(text, (as.get(text) ?? 0) + 1); else ways.set(key, new Map([[text, 1]]));
  }
  for (const [key, as] of ways) {
    let times = 0, most = 0, best = "";
    for (const [text, n] of as) { times += n; if (n > most) { most = n; best = text; } }
    if (times > 1) out.set(key, best);
  }
  return out;
}

/** The one word that goes on from what is typed, or null where there is none or more than one. */
export function goesOn(words: ReadonlyMap<string, string>, typed: string): string | null {
  const start = typed.toLowerCase();
  if (!typed.trim() || start !== start.trimStart()) return null;
  let found: string | null = null;
  for (const [key, text] of words) {
    if (!key.startsWith(start)) continue;
    // What is typed is a word of the column itself: it may well be all that is meant.
    if (key === start || found !== null) return null;
    found = text;
  }
  return found;
}
