// The one line above the board. Everything that can stand there takes the same place, one at a time, in one order: what went
// wrong first, then what waits for the person, then what the session is doing, and Start last.
// A line that has to wait is still there once the one before it goes. What can be taken back is not one of them: it lies over the foot
// of the board (undo.tsx).

/** Every line that can stand above the board, the one that matters most first. */
export const TOP_LINES = ["error", "failed", "draft", "offline", "notice", "unlisted", "catchUp", "lastTime", "doneOnBoard", "start"] as const;
export type TopLine = (typeof TOP_LINES)[number];

/** The one line to show of those that have something to say, or null. */
export function topLine(has: Readonly<Partial<Record<TopLine, boolean>>>): TopLine | null {
  return TOP_LINES.find((l) => has[l] === true) ?? null;
}
