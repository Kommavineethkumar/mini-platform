// Time that ticks only while something is live. `useNow(true)` re-renders its own component once a second; with `false`
// no timer exists at all, so an idle chat does no work. Mount these small components where a duration is shown instead
// of ticking a whole view.
import { useEffect, useState } from "preact/hooks";
import type { Run } from "../../core/types";

export const isLiveRun = (run: Pick<Run, "status">) => run.status === "running" || run.status === "waiting";

/** The current time, refreshed every `ms` while `live`. */
export function useNow(live: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [live, ms]);
  return live ? now : Date.now();
}

/** Elapsed time as a clock: "0:07", "3:12", "1:04:09". Whole seconds, so it ticks without jitter. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** How long something has taken: live it counts up, ended it stands still. */
export function LiveDur({ from, to, live, label }: { from: number; to?: number; live: boolean; label?: string }) {
  const ticking = live && to === undefined;
  const now = useNow(ticking);
  if (!ticking && to === undefined) return <span class="run-clock">Duration unavailable</span>;

  return <span class="run-clock num" role="timer" aria-live="off" aria-label={label} data-live={ticking ? "1" : undefined}>{clock((to ?? now) - from)}</span>;
}

/** A run's elapsed time. Ticks only while the run is running or waiting. */
export function RunClock({ run }: { run: Pick<Run, "status" | "startedAt" | "endedAt"> }) {
  return <LiveDur from={run.startedAt} to={run.endedAt} live={isLiveRun(run)} label="Elapsed time" />;
}
