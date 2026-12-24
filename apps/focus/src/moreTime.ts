// More time for a block that is on ("Add 5 min"): the limits, shared by the worker, the button and the bar's dry run. Pure.

/** What the button adds, and what the action adds when it is given no number. */
export const MORE_MIN = 5;
/** The longest a block may be, the same as when it is started. */
export const BLOCK_MAX = 180;
/** The most one call may change. */
export const CHANGE_MAX = 60;

/** Why a block of `durationMin` minutes with `remainingMs` left cannot change by `minutes`, or null when it can. */
export function extendProblem(minutes: unknown, durationMin: number, remainingMs: number): { code: "invalid_input" | "conflict"; text: string } | null {
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes === 0 || Math.abs(minutes) > CHANGE_MAX) return { code: "invalid_input", text: `Minutes must be between 1 and ${CHANGE_MAX}.` };
  if (durationMin + minutes > BLOCK_MAX) return { code: "conflict", text: `A focus block can be at most ${BLOCK_MAX} minutes long.` };
  // Taking minutes off is only ever the undo of adding them, so it never ends the block.
  if (remainingMs + minutes * 60_000 < 60_000) return { code: "conflict", text: "Those minutes are already used, so the block stays as it is." };
  return null;
}
