// One undo of a run at a time (runUndo.ts), and what is known of one that never ended because Mini closed halfway.
//
//   undoing-run:<runId>   {at, beat}: when it began, and when it last said that it goes on (every few seconds, and before each
//                         way back). No word for half a minute: nobody is doing it any more, so the person may go on.
//
// An undo that was only asleep with the computer finds, before its next way back, that another has the lock, and stops there.
// An older Mini wrote just the time it began: that one counts for as long as an undo may take.
import type { WorkerCtx } from "@mini/sdk/worker";
import { within } from "./clock";

export const UNDOING = "undoing-run:";
/** An undo without a beat may take this long: the most its call has, and a little. */
const OLD_MS = 11 * 60_000;
const BEAT_MS = 5_000;
/** So long without a word: it was cut off. */
export const QUIET_MS = 30_000;

interface Lock { at: number; beat: number }
const lockOf = (raw: unknown): Lock | number | null => {
  if (typeof raw === "number") return raw;
  const l = raw as Partial<Lock> | null | undefined;
  return typeof l?.at === "number" && typeof l.beat === "number" ? (l as Lock) : null;
};
/** `going`: an undo of the run is at work. `cut`: one began and never ended. */
export function undoState(raw: unknown, now: number): "none" | "going" | "cut" {
  const l = lockOf(raw);
  if (l === null) return "none";
  return (typeof l === "number" ? within(l, now, OLD_MS) : within(l.beat, now, QUIET_MS)) ? "going" : "cut";
}

export interface HeldLock { /** Say that it goes on. False: another undo has the run now, so this one must do nothing more. */ mine(): Promise<boolean>; release(): Promise<void> }
type Kv = { get<T>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<unknown>; del(key: string): Promise<unknown> };

/** Put `next` there while `was` is there. Undefined: this host can't say. */
async function swap(ctx: WorkerCtx, key: string, was: unknown, next: Lock): Promise<boolean | undefined> {
  try {
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: was === null ? { present: false } : { present: true, value: was }, replacement: { present: true, value: next } });
    return typeof r?.swapped === "boolean" ? r.swapped : undefined;
  } catch { return undefined; /* a host without it, or storage that is busy */ }
}

/** The lock on a run's undo, or null while another holds it. */
export async function lockUndo(ctx: WorkerCtx, kv: Kv, runId: string, now: number): Promise<HeldLock | null> {
  const key = UNDOING + runId, held = await kv.get<unknown>(key);
  if (undoState(held, now) === "going") return null;
  let lock: Lock = { at: now, beat: now }, lost = false, over = false;
  const first = await swap(ctx, key, held, lock);
  if (first === false) return null;
  if (first === undefined) await kv.set(key, lock);
  let last: Promise<boolean> = Promise.resolve(true);
  const mine = () => {
    last = last.then(async () => {
      if (lost || over) return !lost;
      const next = { at: lock.at, beat: Date.now() };
      if (next.beat === lock.beat) return true;
      const did = await swap(ctx, key, lock, next);
      if (did === true) { lock = next; return true; }
      // Not swapped: another has it (or had it, and is done), or this host can't say. What is there now tells.
      const there = lockOf(await kv.get<unknown>(key).catch(() => lock));
      if (there === null || typeof there === "number" || there.at !== lock.at) { lost = true; return false; }
      lock = next;
      await kv.set(key, next).catch(() => undefined);
      return true;
    });
    return last;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const beat = () => { timer = setTimeout(() => { void mine().then((ok) => { if (ok && !over) beat(); }); }, BEAT_MS); };
  if (typeof setTimeout === "function") beat();
  return {
    mine,
    async release() {
      over = true;
      if (timer !== undefined) clearTimeout(timer);
      await last.catch(() => undefined);
      if (!lost) await kv.del(key).catch(() => undefined);
    },
  };
}
