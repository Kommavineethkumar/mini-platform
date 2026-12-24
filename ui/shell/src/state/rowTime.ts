// When what a sidebar row stands for takes place (`time`, CONTRACT § 3.4), in words. The app publishes the two times once; the words
// are worked out here from the clock, so they stay true while the app is closed. Pure.
import { whenWords } from "./crossSources";
import { timeOf, type SbEntry } from "./sidebarModel";

/** A row that begins within this long is about to start. */
export const SOON_MS = 15 * 60_000;

export interface RowWhen {
  /** `now`: it is on. `soon`: it starts within `SOON_MS`. `next`: later than that. `over`: it has ended. */
  phase: "now" | "soon" | "next" | "over";
  /** "On now", "In 12 min", "Tomorrow at 09:30"; empty once it is over. */
  words: string;
  /** While it is on: "12 min left", "1 hr 5 min left". */
  left?: string;
}

/** The times of a row, or null when it has none that make sense. */
export function timesOf(e: Pick<SbEntry, "time">): { start: number; end: number } | null {
  const t = e.time;
  return t && Number.isFinite(t.start) && Number.isFinite(t.end) && t.end > t.start ? t : null;
}

/**
 * When a row was left off, for the lists that say where to go back to: the end of its time once that is over, now while it is on, and
 * without a time when it was last used. Undefined while its time is still to come, or when nothing says when.
 */
export function leftOffAt(e: SbEntry, now: number): number | undefined {
  const t = timesOf(e);
  if (!t) return timeOf(e);
  return t.start > now ? undefined : Math.min(t.end, now);
}

function leftWords(ms: number): string {
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins} min left`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} hr ${m} min left` : `${h} hr left`;
}

export function rowWhen(e: Pick<SbEntry, "time">, now: number): RowWhen | null {
  const t = timesOf(e);
  if (!t) return null;
  if (t.end <= now) return { phase: "over", words: "" };
  if (t.start <= now) return { phase: "now", words: "On now", left: leftWords(t.end - now) };
  const wait = t.start - now;
  if (wait < 60 * 60_000) return { phase: wait <= SOON_MS ? "soon" : "next", words: `In ${Math.ceil(wait / 60_000)} min` };
  return { phase: "next", words: whenWords(t.start, now) };
}

/**
 * A row's second line: when it takes place, then the app's own words ("On now · 12 min left · Meeting"; once over, "Meeting").
 * `clock` is the sidebar's `now` signal, read only for a row that has a time, so the others are not drawn again as it ticks.
 */
export function rowSubtitle(e: Pick<SbEntry, "time" | "subtitle" | "redacted">, clock: { readonly value: number }): string {
  const own = e.subtitle ?? "";
  if (e.redacted || !timesOf(e)) return own;
  const when = rowWhen(e, clock.value);
  return [when?.words, when?.left, own].filter(Boolean).join(" · ");
}
