// Two people press the same thing at the same moment: Start, Next, Finish, Bring everyone back. A round, the tables, a game and the
// like are one entry of the room, so the second press would start a second round over the first one, jump over a step, or be refused with
// a message about a change that is exactly what its person wanted. Each write asks here first, and again when it is refused.
import { CollabConflictError } from "@mini/sdk";
import { useCallback, useLayoutEffect, useRef } from "preact/hooks";
import type { Breakout } from "./breakout";
import { gameDone, gameShown, type Game } from "./games";
import type { Guide } from "./guide";
import type { Item, Person } from "./model";
import type { Round } from "./round";
import type { Warmup } from "./warmup";

/** Null: go on. "": it is so already, and there is nothing to say. Words: what a teammate did first, so this press did
 *  nothing. `refused`: the write met theirs, so an end near this one is the same press; before that only one that has come counts. */
export type Already = (now: Item | undefined, refused: boolean) => string | null;

/** An end that comes a little later than another end of the same thing is the same press; ending together counts down for a few seconds. */
const NEAR_MS = 5000;
/** A press this soon after somebody else moved a step on was meant for the step they left: nobody reads the new one faster. */
export const SAME_PRESS_MS = 800;

const first = (now: { by: { id: string; name: string } }, me: string, words: string): string => (now.by.id === me ? "" : `${now.by.name} ${words}`);

/** Whether theirs is on. It may have begun a moment after this press, and still have come first. */
const running = (now: { starts: number; ends: number }, at: number): boolean => now.starts <= at + NEAR_MS && at < now.ends;
/** Whether an end asked for at `at` is there already. */
const ended = (now: number, next: number, at: number, refused: boolean): boolean => next <= at + NEAR_MS && now <= (refused ? next + NEAR_MS : at);

export const roundAlready = (next: Round, me: string, at: number): Already => (now, refused) => {
  if (now?.t !== "round") return null;
  if (now.starts === next.starts) return ended(now.ends, next.ends, at, refused) ? "" : null;
  return running(now, at) ? first(now, me, "started a writing round just before you, so yours was not started.") : null;
};
export const tablesAlready = (next: Breakout, me: string, at: number): Already => (now, refused) => {
  if (now?.t !== "breakout") return null;
  if (now.starts === next.starts) return ended(now.ends, next.ends, at, refused) ? "" : null;
  return running(now, at) ? first(now, me, "started breakout groups just before you, so yours were not started.") : null;
};
/** `live`: whether the warm-up the room has is still on. */
export const warmAlready = (next: Warmup, me: string, at: number): Already => (now, refused) => {
  if (now?.t !== "warmup") return null;
  if (now.key === next.key) return !next.landed && ended(now.ends, next.ends, at, refused) ? "" : null;
  return at < now.ends ? first(now, me, "started a warm-up just before you, so yours was not started.") : null;
};
export const gameAlready = (next: Game, me: string): Already => (now) => {
  if (now?.t !== "game") return null;
  if (now.starts === next.starts) return now.over || (!next.over && now.step >= next.step) ? "" : null;
  return gameShown(now) && !gameDone(now) ? first(now, me, "started a game just before you, so yours was not started.") : null;
};
/** `next` moves the guide to a step: somebody who went to that very step did it already. */
export const guideAlready = (next: Guide, me: string): Already => (now) => (now?.t === "guide" && now.by.id !== me && now.now === next.now ? "" : null);

/** What a press on Next says when somebody else had just moved on. */
export const movedFirst = (name: string): string => `${name} moved it on just before you.`;

/** Whether a refused write met a teammate's that says the same, so there is nothing to tell. */
export const metSame = (e: unknown, now: Item | undefined, same: (now: Item) => boolean): boolean => e instanceof CollabConflictError && now !== undefined && same(now);

/** Who moved a step on a moment ago, when somebody else did: a press on Next then was meant for the step before. `step` names the step on now. */
export function useMovedBy(step: string | null, by: Person | undefined, me: string): () => string | null {
  const last = useRef<{ step: string | null; at: number; name: string | null } | null>(null);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { step, at: performance.now(), name: was !== null && was.step !== null && step !== null && by !== undefined && by.id !== me ? by.name : null };
  }, [step]);
  return useCallback(() => { const l = last.current; return l !== null && l.name !== null && performance.now() - l.at < SAME_PRESS_MS ? l.name : null; }, []);
}
