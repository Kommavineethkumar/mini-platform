// Time that ticks only while something is live. `useNow(true)` re-renders its own component once a second; with `false`
// no timer exists at all, so an idle chat does no work. Mount these small components where a duration is shown instead
// of ticking a whole view.
import { useEffect, useState } from "preact/hooks";
import type { Run } from "../../core/types";
import { elapsedWords, tookWords } from "../agents/family";

export const isLiveRun = (run: Pick<Run, "status">) => run.status === "running" || run.status === "waiting";

/**
 * The current time, refreshed every `ms` while `live`. The ticks fall on whole multiples of `ms` of the wall clock, so
 * every clock on screen moves in the same instant: two clocks counting from one start never read a second apart.
 */
export function useNow(live: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    let t: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      t = setTimeout(() => { setNow(Date.now()); next(); }, ms - (Date.now() % ms) || ms);
    };
    next();
    return () => { if (t !== undefined) clearTimeout(t); };
  }, [live, ms]);
  return live ? now : Date.now();
}

/** Elapsed time as a stopwatch: "0:07", "3:12", "1:04:09". Not for the conversation, whose clocks read as `clockWords`. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/**
 * A length of time as a live clock or an ended one shows it, in the same words as every other duration (`dur`, the
 * Agents list's `elapsedWords`): "9s", "1m 05s", "1h 02m" while it counts, whole seconds floored so it ticks without
 * jitter; once ended, "under 1s" for less than a second.
 */
export function clockWords(ms: number, ended = false): string {
  const t = Math.max(0, Number.isFinite(ms) ? ms : 0);
  return ended ? tookWords(t) : elapsedWords(t);
}

/** How long something has taken: live it counts up, ended it stands still. */
export function LiveDur({ from, to, live, label }: { from: number; to?: number; live: boolean; label?: string }) {
  const ticking = live && to === undefined;
  const now = useNow(ticking);
  if (!ticking && to === undefined) return <span class="run-clock">Duration unavailable</span>;

  return <span class="run-clock num" role="timer" aria-live="off" aria-label={label} data-live={ticking ? "1" : undefined}>{clockWords((to ?? now) - from, to !== undefined)}</span>;
}

/** A run's elapsed time. Ticks only while the run is running or waiting. */
export function RunClock({ run }: { run: Pick<Run, "status" | "startedAt" | "endedAt"> }) {
  return <LiveDur from={run.startedAt} to={run.endedAt} live={isLiveRun(run)} label="Elapsed time" />;
}
