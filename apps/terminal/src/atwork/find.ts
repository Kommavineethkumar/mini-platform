// Labs: Sessions by what they are doing. Words in what the sessions printed: which lines hold them, how such a line is shown, and
// where it is again when a person wants to see it there. Pure but for the shape of xterm's buffer. A long scrollback is read in
// small slices, newest first, so typing goes on while it is.

interface Row { readonly isWrapped: boolean; translateToString(trim?: boolean): string }
export interface Rows { readonly length: number; getLine(i: number): Row | undefined }

/** Lines kept of one session; more than this is a word to be more exact about. */
export const HITS_MAX = 100;
const SLICE_MS = 8;
/** What is shown of a long line: all that is before the words while that is short, else this much of it; and this much in all. */
const NEAR = 64, BEFORE = 32, SHOWN = 200;

export interface Hit {
  /** The whole line, to find it again by. */
  line: string;
  /** Its first row in the terminal it was read from; null when only the host's text was read. */
  row: number | null;
  /** How many lines after it read the same. */
  after: number;
  shown: { before: string; words: string; rest: string };
}
export interface Hits { hits: Hit[]; /** There are more than were kept. */ more: boolean }

/** What was typed, as it is looked for: one phrase, upper and lower case the same. */
export const phrase = (query: string): string => query.trim().toLowerCase();

/** The line with the words in it, cut around them. Null when they are not there. */
export function shownLine(line: string, words: string): Hit["shown"] | null {
  const text = line.replace(/\t/g, " ").replace(/\p{Cc}/gu, "").trimEnd(), low = text.toLowerCase(), at = words ? low.indexOf(words) : -1;
  if (at < 0) return null;
  // A letter that is longer in lower case (a dotted capital I) would move the mark: such a line is shown without one.
  if (low.length !== text.length) return { before: "", words: "", rest: text.slice(0, SHOWN) };
  const lead = text.search(/\S/), from = at - lead > NEAR ? at - BEFORE : lead, end = at + words.length;
  return { before: (from > lead ? "…" : "") + text.slice(from, at), words: text.slice(at, end), rest: text.slice(end, from + SHOWN) + (text.length > from + SHOWN ? "…" : "") };
}

/** A line of the terminal, whole again where it was too long for one row. `row` may be any of its rows. */
export function lineAt(b: Rows, row: number): { first: number; last: number; text: string } {
  let first = row, last = row;
  while (first > 0 && b.getLine(first)?.isWrapped) first--;
  while (b.getLine(last + 1)?.isWrapped) last++;
  let text = "";
  for (let i = first; i <= last; i++) text += b.getLine(i)?.translateToString(i === last) ?? "";
  return { first, last, text };
}

/** Collects from the newest line to the oldest. */
class Finder {
  readonly hits: Hit[] = [];
  more = false;
  private same = new Map<string, number>();
  constructor(private readonly words: string, private readonly cover: ((line: string) => string) | null) {}
  /** False when there is enough. */
  take(line: string, row: number | null): boolean {
    if (!line.toLowerCase().includes(this.words)) return true;
    const after = this.same.get(line) ?? 0;
    this.same.set(line, after + 1);
    // What is covered on screen is covered here, and its words are not found.
    const shown = shownLine(this.cover ? this.cover(line) : line, this.words);
    if (!shown) return true;
    if (this.hits.length >= HITS_MAX) { this.more = true; return false; }
    this.hits.push({ line, row, after, shown });
    return true;
  }
}

/** One search. `ends` is called when nobody looks at what it found any more. */
export interface Going { stopped: boolean; ends: (() => void)[] }
const rest = () => new Promise<void>((ok) => { setTimeout(ok, 0); });

/** `moved`: by how many rows everything has moved up since the start (a full scrollback drops its oldest while more is printed). */
export async function findInRows(b: Rows, words: string, cover: ((line: string) => string) | null, going: Going, moved: () => number = () => 0): Promise<Hits> {
  const f = new Finder(words, cover);
  let from = Date.now(), up = 0;
  for (let row = b.length - 1; row >= 0;) {
    const l = lineAt(b, row);
    // Rows are told as they were at the start, whatever scrolled out since.
    if (!f.take(l.text, l.first + up)) break;
    row = l.first - 1;
    if (Date.now() - from < SLICE_MS) continue;
    await rest();
    if (going.stopped) break;
    from = Date.now();
    const now = moved();
    row -= now - up; up = now;
  }
  return { hits: f.hits, more: f.more };
}

/** The same in the text the host keeps. A line that was written over (a progress bar) is what it was at the end. */
export async function findInText(text: string, words: string, cover: ((line: string) => string) | null, going: Going): Promise<Hits> {
  const f = new Finder(words, cover), lines = text.split("\n");
  let from = Date.now();
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!f.take(written(lines[i] ?? ""), null)) break;
    if ((i & 255) || Date.now() - from < SLICE_MS) continue;
    await rest();
    if (going.stopped) break;
    from = Date.now();
  }
  return { hits: f.hits, more: f.more };
}
const written = (line: string): string => { const parts = line.split("\r").filter(Boolean); return parts.at(-1) ?? ""; };

/** Where a line that was found is now: at `guess` if it still reads the same there, else by its words from the end. Null when it is gone. */
export function rowsOf(b: Rows, hit: Hit, guess: number | null): { first: number; last: number } | null {
  const want = hit.line.trimEnd();
  if (guess !== null && guess >= 0 && guess < b.length) { const l = lineAt(b, guess); if (l.text.trimEnd() === want) return l; }
  let skip = hit.after, near: { first: number; last: number } | null = null;
  for (let row = b.length - 1; row >= 0;) {
    const l = lineAt(b, row);
    if (l.text.trimEnd() === want) { near = l; if (skip-- === 0) return l; }
    row = l.first - 1;
  }
  return near;
}

/** "12 lines in 3 sessions". */
export function countWords(found: readonly Hits[]): string {
  const lines = found.reduce((n, f) => n + f.hits.length, 0), more = found.some((f) => f.more), k = found.filter((f) => f.hits.length).length;
  return `${lines}${more ? "+" : ""} ${lines === 1 && !more ? "line" : "lines"} in ${k} ${k === 1 ? "session" : "sessions"}`;
}
