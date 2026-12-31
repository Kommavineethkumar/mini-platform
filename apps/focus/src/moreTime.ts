// How long a block may be, more time for one that is on ("Add 5 min"), and another end for it ("End at 10:55", before a
// meeting): the limits, shared by the worker, the buttons and the bar's dry run. Pure.

/** What the button adds, and what the action adds when it is given no number. */
export const MORE_MIN = 5;
/** The shortest and the longest a block may be when it starts. More time never takes it past the longest. */
export const BLOCK_MIN = 10, BLOCK_MAX = 180;
/** A length typed for one block, in whole minutes, or undefined when a block cannot be that long. */
export const onceAsked = (typed: string): number | undefined => { const n = /^\d{1,3}$/.test(typed.trim()) ? Number(typed) : Number.NaN; return n >= BLOCK_MIN && n <= BLOCK_MAX ? n : undefined; };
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

/** The end asked for, in ms, or null when it is not a time. */
export const endAsked = (v: unknown): number | null => { const at = typeof v === "string" ? Date.parse(v) : Number.NaN; return Number.isFinite(at) ? at : null; };

/** The block's length once it ends at `at` instead of `endsAt`: what was focused so far, and what is left to that end. */
export const lengthUntil = (at: number, endsAt: number, durationMin: number): number => Math.max(1, Math.round(durationMin + (at - endsAt) / 60_000));

/** Why a running block that would end at `endsAt` cannot end at `at`, or null when it can: sooner or later, a minute from now at the least. */
export function endProblem(at: number | null, paused: boolean, endsAt: number, durationMin: number, now: number): { code: "invalid_input" | "conflict"; text: string } | null {
  if (at === null) return { code: "invalid_input", text: "Give the time the block should end." };
  if (paused) return { code: "conflict", text: "Resume the block first, then choose when it ends." };
  if (at === endsAt) return { code: "conflict", text: "The block already ends then." };
  if (at <= now) return { code: "conflict", text: "That time has passed, so the block stays as it is." };
  if (at - now < 60_000) return { code: "conflict", text: "That is less than a minute away, so the block stays as it is." };
  if (lengthUntil(at, endsAt, durationMin) > BLOCK_MAX) return { code: "conflict", text: `A focus block can be at most ${BLOCK_MAX} minutes long.` };
  return null;
}
