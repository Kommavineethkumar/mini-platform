// Times written by a computer whose clock is ahead. The portal says when it took a change (`at` of the entry, where the room gives it),
// and nobody writes a thing after it was taken: a value that says so comes from a clock that is ahead by at least the difference.
// (A value from long before it was taken says nothing of a clock: it may have waited while its writer was offline.)

/** Less than this is the way to the portal and small differences, which nobody notices. */
const AHEAD_MS = 2000;
/** A round or a warm-up that is ended ends now, or after a short count that everyone sees. */
const SOON_MS = 3000;

interface Timed { at: number; t?: unknown; starts?: number; ends?: number; stepAt?: number; since?: number }
const put = new WeakMap<object, { taken: number; is: object }>();

/** `v` with the times it was given as it was written put right by as much as its writer's clock was ahead. The same object each time. */
export function inRoomTime<T extends Timed>(v: T, taken: number | undefined): T {
  if (taken === undefined || v.at - taken < AHEAD_MS) return v;
  const was = put.get(v);
  if (was?.taken === taken) return was.is as T;
  const by = v.at - taken, is: T = { ...v };
  // A game's own start is also its name, which every pick in it holds: only its step has a clock to put right.
  if (v.t !== "game" && v.starts === v.at && v.ends !== undefined) { is.starts = v.starts - by; is.ends = v.ends - by; }
  else if (v.ends !== undefined && v.ends >= v.at && v.ends <= v.at + SOON_MS) is.ends = Math.max((v.starts ?? 0) + 1, v.ends - by);
  if (v.stepAt === v.at) is.stepAt = v.stepAt - by;
  if (v.since === v.at) is.since = v.since - by;
  put.set(v, { taken, is });
  return is;
}

/** When a card was written: never after the portal took it. */
export const writtenAt = (at: number, taken: number | undefined): number => (taken !== undefined && at - taken >= AHEAD_MS ? taken : at);
