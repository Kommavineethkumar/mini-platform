// Which one line stands above the days of Week and Day. Several parts of Schedule can have something to say at once; a person is
// shown one of them, the one that is worth the most right now, and the next comes up when that is dealt with. Pure.
//
// The order, and why:
//  1. search    what a search found on other days: it was asked for a moment ago
//  2. draft     blocks that are only proposed (Fit my tasks, Running late): the person's own work, not saved yet
//  3. question  someone waits for this person's answer about a time
//  4. landed    a meeting landed on time they set aside (landedOn.ts): the plan is wrong, and it can still be put right
//  5. late      a block has started and is not being worked on: the rest of today follows from it
//  6. missed    the working day is ending and some of today's blocks did not happen
//  7. fit       tasks of the week with no time, blocks of other days that passed, time that can be freed
//  8. hold      an open stretch that could be held as focus time: a suggestion, never urgent
// A new part of Schedule that wants the place adds itself here, where it belongs in this order, and to App.tsx's `pickLine`.
// What a part has to say about its own last press ("Held Tue 1 – 3 PM", with Undo) is its own affair: it stays until it is read.
export const LINES = ["search", "draft", "question", "landed", "late", "missed", "fit", "hold"] as const;
export type DayLine = (typeof LINES)[number];

/** The first of them, in that order, that has something to say. */
export const pickLine = (has: Partial<Record<DayLine, boolean>>): DayLine | null => LINES.find((l) => has[l]) ?? null;
