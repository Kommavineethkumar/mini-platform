// Which run's result a view is about to show by itself: a routine run by hand with its own sheet or history open. The worker
// tells the person about a finished run (`notify` in worker.ts); one whose result is on screen anyway is not told a second time.
//
//   showing-run:<routineId>   when the view last said so. It says so every few seconds while it is on screen, and takes it back
//                             when it is not: a run that ends after the person left is told as always.
import { within } from "./clock";

export const SHOWING = "showing-run:";
export const SHOWING_BEAT_MS = 4_000;
/** Without a word for so long, nobody is looking any more. */
const QUIET_MS = 10_000;
export const isShowing = (raw: unknown, now: number): boolean => typeof raw === "number" && within(raw, now, QUIET_MS);
