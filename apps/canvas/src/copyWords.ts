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

/** What people read about one kind of copy. */
export interface KindWords {
  /** "note", "table", inside a sentence, and as the first word of one. */
  one: string; One: string;
  /** The app it is in. */
  app: string;
  icon: "note" | "grid";
  /** It is not there: on the mark, in the panel, and when that stops a change. */
  gone(trash: boolean): { mark: string; says: string; stops: string };
  /** What taking a line away from it does. */
  removes: string;
  /** What a frame's name is there. */
  heading: string;
}
export const NOTE_WORDS: KindWords = {
  one: "note", One: "Note", app: "Notes", icon: "note", removes: "Also remove it from the note", heading: "The heading",
  gone: (trash) => (trash
    ? { mark: "Note in Trash", says: "This note is in Trash. Restore it in Notes, or make a new one.", stops: "The note is in Trash, so nothing was changed. Restore it in Notes, then try again." }
    : { mark: "Note deleted", says: "This note was deleted.", stops: "The note was deleted, so nothing was changed." }),
};
export const TABLE_WORDS: KindWords = {
  one: "table", One: "Table", app: "Tables", icon: "grid", removes: "Also remove its whole row from the table", heading: "The group",
  gone: () => ({ mark: "Table not found", says: "The table was moved, renamed or deleted.", stops: "The table was moved, renamed or deleted, so nothing was changed." }),
};

/** One thing a frame became, as the mark tells of it: `gone` is what to say when it is not there. */
export interface MarkSide { w: KindWords; count: number; gone: string | null }
/** The mark under a frame: "In Notes", "In Notes and Tables · 3 changes", "Note deleted", "In Tables · Note deleted". */
export function markWords(sides: readonly MarkSide[]): string {
  const there = sides.filter((s) => s.gone === null), count = there.reduce((n, s) => n + s.count, 0);
  return [...(there.length ? [`In ${there.map((s) => s.w.app).join(" and ")}`] : []), ...(count ? [changesWord(count)] : []), ...sides.flatMap((s) => s.gone ?? [])].join(" · ");
}
export const markLabel = (name: string, sides: readonly MarkSide[]): string => `${name}: ${markWords(sides).replaceAll(" · ", ", ")}. See what this frame became`;
/** The one sentence of the small panel. */
export const sinceWords = (count: number, at: number, now: number): string =>
  (count ? `${changesWord(count)} since both were the same, ${agoWords(at, now)}.` : `Both were the same ${agoWords(at, now)}.`);
export const boardLine = (count: number, w: KindWords): string => `The board’s ${w.one} has ${changesWord(count)}`;

const nWords = (n: number, to: string): string => `${changesWord(n)} to the ${to}`;
/** "3 changes to the board, 2 to the note": what pressing the button would do. */
export function willDo(board: number, other: number, w: KindWords): string {
  if (!board && !other) return "Nothing is chosen";
  return board && other ? `${nWords(board, "board")}, ${other} to the ${w.one}` : board ? nWords(board, "board") : nWords(other, w.one);
}
export function doneWords(left: number): string {
  return !left ? "Both are up to date" : `Brought up to date. ${left === 1 ? "1 change was" : `${left} changes were`} left as ${left === 1 ? "it is" : "they are"}`;
}

export const KIND_WORD: Record<Change["kind"], string> = { new: "New", changed: "Changed", moved: "Moved", gone: "Gone", both: "Changed in both" };
const place = (title: string): string => (title ? `“${title}”` : "outside the frames");
/** The quiet words under a row: where it is, or what ticking it does. */
export function rowSub(c: Change, w: KindWords): string {
  if (c.blocked === "long") return `Too long for one sticky note, so it stays in the ${w.one}`;
  if (c.kind === "gone") {
    const what = c.about === "group" ? (c.to === "board" ? "Also remove this empty frame from the board" : `Also remove this heading from the ${w.one}`) : c.to === "board" ? "Also remove it from the board" : w.removes;
    return c.edited ? `${what}. It was changed there since` : what;
  }
  if (c.kind === "new" && c.outside) return `In a part of the ${w.one} that is not on the board, so it is not ticked${c.where ? `. It stands under ${place(c.where)}` : ""}`;
  if (c.kind === "new" && c.quiet) return `Long, so it is not ticked. It would be one sticky note${c.where ? ` in ${place(c.where)}` : ""}`;
  if (c.about === "group") return c.to === "board" ? "The frame’s name" : w.heading;
  if (c.what === "place") return "";
  return c.where ? `In ${place(c.where)}` : c.kind === "new" ? "Outside the frames" : "";
}
/** Lines the sheet does not list one by one. */
export const moreOutside = (n: number, w: KindWords): string => `${n.toLocaleString()} more ${n === 1 ? "line is" : "lines are"} in the ${w.one} and not on the board.`;
export const placeWords = (title: string): string => title || "Outside the frames";

/** Whether two marks under a frame this wide on screen would meet: below it, this one takes a row of its own. */
export const TWO_MARKS = 320;
export const crowded = (frame: Rect | undefined, zoom: number): boolean => !!frame && frame.w * zoom < TWO_MARKS;
