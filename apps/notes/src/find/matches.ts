// "Find and replace in a note" (labs): where the words are in a text, and what replacing them makes. No view, no imports.

export interface Match { from: number; to: number }
/** One change to a text, as a text box takes it (insert/textEdit.ts). */
export interface Change { from: number; to: number; insert: string; selFrom: number; selTo: number }

/** A text as a text box holds it: every line break is one character, so an offset means the same in both. */
export const boxText = (text: string): string => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

/** Every place `query` stands in `text`, as it is typed (no patterns), front to back and never overlapping. */
export function findAll(text: string, query: string, matchCase: boolean): Match[] {
  if (!query) return [];
  // An accented letter can be stored in one piece or in two; both read the same, so both are found.
  const ways = [...new Set([query, query.normalize("NFC"), query.normalize("NFD")])].map((q) => q.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
  // An "e" with an accent of its own behind it is an "é", which is no match in one piece either; half of it is never replaced.
  const whole = /[\u0300-\u036f]$/.test(query) ? "" : "(?![\u0300-\u036f])";
  // The pattern folds case one character for one, so an offset is the text's own ("İ" lower-cased is two characters long).
  let words: RegExp;
  try { words = new RegExp(`(?:${ways.join("|")})${whole}`, matchCase ? "gu" : "giu"); } catch { return []; }
  const found: Match[] = [];
  for (let m = words.exec(text); m; m = words.exec(text)) found.push({ from: m.index, to: m.index + m[0].length });
  return found;
}

/** The match `anchor` stands at, or the next one after it, or the first one again; -1 with none. */
export function matchFrom(matches: readonly Match[], anchor: number): number {
  let low = 0, high = matches.length;
  while (low < high) { const mid = (low + high) >> 1; if ((matches[mid]?.from ?? 0) < anchor) low = mid + 1; else high = mid; }
  return matches.length ? low % matches.length : -1;
}

/** The match before or after a caret at `caret`, going round at the ends; -1 with none. */
export function matchBeside(matches: readonly Match[], caret: number, step: 1 | -1): number {
  if (step > 0) return matchFrom(matches, caret);
  let at = matches.length - 1;
  for (let i = 0; i < matches.length && (matches[i]?.to ?? caret) < caret; i++) at = i;
  return at;
}

export const replaceOne = ({ from, to }: Match, insert: string): Change => ({ from, to, insert, selFrom: from + insert.length, selTo: from + insert.length });

/** Every match replaced in one change, from the first to the last of them; the text outside is not touched. */
export function replaceEvery(text: string, matches: readonly Match[], insert: string): Change | null {
  const first = matches[0], last = matches[matches.length - 1];
  if (!first || !last) return null;
  const parts: string[] = [];
  let at = first.from;
  for (const m of matches) { parts.push(text.slice(at, m.from), insert); at = m.to; }
  const made = parts.join(""), end = first.from + made.length;
  return { from: first.from, to: last.to, insert: made, selFrom: end, selTo: end };
}

/** The one stretch in which two texts differ. */
export function differs(was: string, now: string): { from: number; removed: number; added: string } {
  const most = Math.min(was.length, now.length);
  let from = 0;
  while (from < most && was.charCodeAt(from) === now.charCodeAt(from)) from++;
  let tail = 0;
  while (tail < most - from && was.charCodeAt(was.length - 1 - tail) === now.charCodeAt(now.length - 1 - tail)) tail++;
  return { from, removed: was.length - from - tail, added: now.slice(from, now.length - tail) };
}

/** Where a place in the text is after such a change: it moves with what was put in or taken out before it. */
export const moved = (at: number, { from, removed, added }: { from: number; removed: number; added: string }): number =>
  (from + removed <= at ? at + added.length - removed : at);

/** "3 of 12", or the plain words for none. */
export const countWords = (index: number, total: number): string => (total ? `${(index + 1).toLocaleString()} of ${total.toLocaleString()}` : "No matches");

/** What was chosen in the note, when it makes something to look for: a few words on one line. */
export const seedFrom = (chosen: string): string => (chosen.trim() && chosen.length <= 200 && !/[\r\n]/.test(chosen) ? chosen : "");
