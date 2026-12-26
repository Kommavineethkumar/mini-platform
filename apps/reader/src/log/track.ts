// What counts as reading, for the reading log. A page is in front of the person from the moment it shows until the next one; the time on
// it counts only while there is a sign that somebody reads: a page passed in a few seconds is leafing, and a page left standing for
// longer than its words take the slowest reader is a person who went away. Goes by the same limits as the pace of "Read to here"
// (sitting/pace.ts). Pure: the caller says what time it is.
import { WORDS_PER_MINUTE } from "../readingProgress";
import { joined } from "./model";

/** Nobody reads faster than this, and nobody still reading is slower. */
const FASTEST = 600, SLOWEST = 80;
/** Less than this on a page is leafing, whatever is on it. A page of a few words takes a moment less. */
export const LEAF_MS = 8_000, SHORT_MS = 5_000;
const SHORT_WORDS = 80;
/** A page whose words are not known (a scan, a text still being read): how long it is given without a sign of anyone. */
const STILL_MS = 120_000, STILL_LEAST = 60_000, STILL_MOST = 10 * 60_000, USUAL_UNKNOWN = 45_000;

const at = (words: number, wpm: number): number => (words / wpm) * 60_000;
/** The time after which a page is not leafed past any more. */
export const leafing = (words: number | null): number => (words !== null && words < SHORT_WORDS ? SHORT_MS : LEAF_MS);
/** The least time in which a page can have been read. */
export const quickest = (words: number | null): number => Math.max(leafing(words), words === null ? 0 : at(words, FASTEST));
/** The longest a page is read without a key, a scroll or the pointer. */
export const longest = (words: number | null): number => (words === null ? STILL_MS : Math.min(STILL_MOST, Math.max(STILL_LEAST, at(words, SLOWEST))));
/** What it takes most people: counted for a page the person went away from. */
export const usual = (words: number | null): number => Math.min(longest(words), words === null ? USUAL_UNKNOWN : Math.max(SHORT_MS, at(words, WORDS_PER_MINUTE)));

export interface Counted { ms: number; /** Pages read, as ranges (model.ts). */ r: number[] }

export class Tracker {
  private pages: number[] = [];
  private words: number | null = null;
  /** Counted for the page in front, and how much of that was given out already. */
  private ms = 0;
  private given = 0;
  private read = false;
  /** The last sign of the person, and what the time since then has been counted for. Null while nothing is in front of them. */
  private sign: number | null = null;
  private since = 0;
  private out: Counted = { ms: 0, r: [] };

  /** These pages (two when they stand side by side) are in front now. The same ones again are only a sign that somebody is there. */
  show(pages: readonly number[], words: number | null, now: number): void {
    const same = pages.length === this.pages.length && pages.every((p, i) => p === this.pages[i]);
    if (same) { this.words = words ?? this.words; if (this.sign === null) this.start(now); return; }
    this.leave(now);
    this.pages = [...pages];
    this.words = words;
    this.ms = 0; this.given = 0; this.read = false;
    this.start(now);
  }
  private start(now: number): void { this.sign = now; this.since = 0; }

  /** A key, a scroll, the pointer: somebody is there. */
  touch(now: number): void {
    if (this.sign === null) return;
    this.settle(now, true);
    this.start(now);
  }
  /** `sure`: a sign has just come, so all of the time before it was spent here, if it was not too long. */
  private settle(now: number, sure: boolean): void {
    if (this.sign === null) return;
    const gone = Math.max(0, now - this.sign), usually = usual(this.words);
    const counts = gone <= usually || (sure && gone <= longest(this.words)) ? gone : usually;
    if (counts > this.since) { this.ms += counts - this.since; this.since = counts; }
    if (this.ms >= leafing(this.words)) { this.out.ms += this.ms - this.given; this.given = this.ms; }
    if (!this.read && this.ms >= quickest(this.words)) { this.read = true; this.out.r = joined([...this.out.r, ...this.pages.flatMap((p) => [p, p])]); }
  }
  private leave(now: number): void { this.settle(now, true); this.sign = null; }

  /** The view is hidden, a presentation starts, the PDF is closed: nothing counts until `show` or `resume`. */
  pause(now: number): void { this.leave(now); }
  resume(now: number): void { if (this.sign === null && this.pages.length) this.start(now); }
  /** Another PDF, or none: what is on the page now is forgotten. */
  reset(): void { this.pages = []; this.sign = null; this.ms = 0; this.given = 0; this.read = false; }

  /** What was counted since it was asked last, or null. */
  take(now: number): Counted | null {
    this.settle(now, false);
    const { ms, r } = this.out;
    if (ms < 1 && !r.length) return null;
    this.out = { ms: 0, r: [] };
    return { ms: Math.round(ms), r };
  }
}
