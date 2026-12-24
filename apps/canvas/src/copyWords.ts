// What a person reads about a board and what it became (Labs, `labsOutAndBack`): the mark, the line, the sheet and the notices, in plain
// words and in one place. Pure.
import type { Change } from "./inStep";
import type { Rect } from "./model";

export const changesWord = (n: number): string => (n === 1 ? "1 change" : `${n} changes`);
/** "2 hours ago", "yesterday", inside a sentence and in the page's language. */
export function agoWords(at: number, now: number, locale?: string): string {
  let n = Math.max(0, now - at) / 60_000;
  if (n < 1) return "a moment ago";
  const fmt = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, per] of [["minute", 60], ["hour", 24], ["day", 7], ["week", 4.35], ["month", 12]] as const) { if (n < per) return fmt.format(-Math.max(1, Math.floor(n)), unit); n /= per; }
  return fmt.format(-Math.max(1, Math.floor(n)), "year");
}

/** The mark under a frame: "In Notes", "In Notes · 3 changes", "Note deleted". */
export const markWords = (o: { count: number; gone: boolean; trash?: boolean }): string => (o.gone ? (o.trash ? "Note in Trash" : "Note deleted") : o.count ? `In Notes · ${changesWord(o.count)}` : "In Notes");
export const markLabel = (name: string, o: { count: number; gone: boolean; trash?: boolean }): string => `${name}: ${markWords(o).replace(" · ", ", ")}. See what this frame became`;
/** The one sentence of the small panel. */
export const sinceWords = (count: number, at: number, now: number): string =>
  (count ? `${changesWord(count)} since both were the same, ${agoWords(at, now)}.` : `Both were the same ${agoWords(at, now)}.`);
export const boardLine = (count: number): string => `The board’s note has ${changesWord(count)}`;

const nWords = (n: number, to: string): string => `${changesWord(n)} to the ${to}`;
/** "3 changes to the board, 2 to the note": what pressing the button would do. */
export function willDo(board: number, note: number): string {
  if (!board && !note) return "Nothing is chosen";
  return board && note ? `${nWords(board, "board")}, ${note} to the note` : board ? nWords(board, "board") : nWords(note, "note");
}
export function doneWords(left: number): string {
  return !left ? "Both are up to date" : `Brought up to date. ${left === 1 ? "1 change was" : `${left} changes were`} left as ${left === 1 ? "it is" : "they are"}`;
}

export const KIND_WORD: Record<Change["kind"], string> = { new: "New", changed: "Changed", moved: "Moved", gone: "Gone", both: "Changed in both" };
const place = (title: string): string => (title ? `“${title}”` : "outside the frames");
/** The quiet words under a row: where it is, or what ticking it does. */
export function rowSub(c: Change): string {
  if (c.blocked === "long") return "Too long for one sticky note, so it stays in the note";
  if (c.kind === "gone") {
    const there = c.to === "board" ? "board" : "note", what = c.about === "group" ? (there === "board" ? "Also remove this empty frame from the board" : "Also remove this heading from the note") : `Also remove it from the ${there}`;
    return c.edited ? `${what}. It was changed there since` : what;
  }
  if (c.kind === "new" && c.outside) return `In a part of the note that is not on the board, so it is not ticked${c.where ? `. It stands under ${place(c.where)}` : ""}`;
  if (c.kind === "new" && c.quiet) return `Long, so it is not ticked. It would be one sticky note${c.where ? ` in ${place(c.where)}` : ""}`;
  if (c.about === "group") return c.to === "board" ? "The frame’s name" : "The heading";
  if (c.what === "place") return "";
  return c.where ? `In ${place(c.where)}` : c.kind === "new" ? "Outside the frames" : "";
}
export const placeWords = (title: string): string => title || "Outside the frames";

/** Whether two marks under a frame this wide on screen would meet: below it, the note's takes a row of its own. */
export const TWO_MARKS = 320;
export const crowded = (frame: Rect | undefined, zoom: number): boolean => !!frame && frame.w * zoom < TWO_MARKS;
