// "End a little early" (Labs, `labsEndEarly`, off by default): a new event whose length nobody chose starts out a little shorter,
// so there is a gap before the next one. Pure: EndEarlyNote.tsx says so in the event form, with one press to undo it.
//
// Only the form's own starting length is shortened. A length that was typed or drawn, an event that exists, a live session that
// was planned and a block that was held keep theirs.
import { minuteOfInput, timeInput, type Draft } from "./form";
import { shortLength } from "./lengths";
import { DAY_MINUTES, MINUTE } from "./model";

/** The length an event would have had, and how much of it was left free, in minutes. */
export interface EndEarly { full: number; cut: number }

/** 30 becomes 25, 45 becomes 40; from an hour up it is ten: 60 becomes 50, 90 becomes 80. Under half an hour nothing is taken. */
export const cutOf = (minutes: number): number => (minutes < 30 ? 0 : minutes < 60 ? 5 : 10);

/** How long the clock times of a draft are apart: an end at or before the start is on the next day. */
export function lengthOf(d: Pick<Draft, "start" | "end">): number | null {
  const from = minuteOfInput(d.start), to = minuteOfInput(d.end);
  return from === null || to === null ? null : (to - from + DAY_MINUTES) % DAY_MINUTES || DAY_MINUTES;
}

/** The end a draft has when it lasts this many minutes from its start. */
export function endAfter(start: string, minutes: number): string {
  const from = minuteOfInput(start);
  // Any ordinary day does: only its clock is read.
  return from === null ? "" : timeInput(new Date(2001, 0, 1, 0, (from + minutes) % DAY_MINUTES).getTime());
}

/** The draft with its end brought forward, or null when it is too short for that. */
export function endedEarly(d: Draft): { draft: Draft; early: EndEarly } | null {
  const full = lengthOf(d);
  const cut = full === null ? 0 : cutOf(full);
  return full === null || cut === 0 ? null : { draft: { ...d, end: endAfter(d.start, full - cut) }, early: { full, cut } };
}

const wholeLength = (minutes: number): string => (minutes === 60 ? "hour" : minutes < 60 ? `${minutes} minutes` : shortLength(minutes * MINUTE));

/** The note under the times and the button beside it, for an event that ends early now or has its full length again. */
export function earlySaid({ full, cut }: EndEarly, short: boolean): { note: string; press: string } {
  return short
    ? { note: `Ends ${cut} minutes early, to leave a gap before the next.`, press: `Use the full ${wholeLength(full)}` }
    : { note: `Lasts the full ${wholeLength(full)}.`, press: `End ${cut} minutes early` };
}
