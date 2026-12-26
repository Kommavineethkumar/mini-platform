// A run that takes a while, shown as a live entry in the island and the menu bar's "Working now" (CONTRACT § 3.11): how many of
// its steps are done, a Stop, and how it ended. Only words that say nothing about the run itself: the island and the menu bar can
// be seen while Mini is locked or on a shared screen, and an app's own activity is drawn as it is written.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { RunOutput } from "./core";

/** A run shorter than this shows nothing: most are over before anyone could read it. */
export const SHOW_AFTER_MS = 5_000;
/** An activity id is at most 64 characters: "run." and the run's key. */
const PREFIX = "run.", KEY_MAX = 60;
/** Mini draws a row of steps for at most this many; a longer run has its bar alone. */
const STEPS_MAX = 12;
export const STOP = "stop";
/** What Stop runs. Mini runs it as the person without opening Recipes; an older Mini opens Recipes, which runs the same (ui/runStop.ts). */
const STOP_ACTION = "recipes.run.stop.v1";

export const activityOfRun = (key: string): string => PREFIX + key;
/** The run a pressed entry belongs to, or null when the entry is not a run's. */
export const runOfActivity = (id: string): string | null => (id.startsWith(PREFIX) && id.length > PREFIX.length ? id.slice(PREFIX.length) : null);

export interface ShownRun {
  /** What stops the run (`recipes.run.stop.v1`). */
  key: string;
  /** Whether `key` can stop it: a run nothing listens for gets no Stop. */
  canStop: boolean;
  /** How many parts the run has: its steps, and the agent part when it is done here. */
  parts: number;
  routine: boolean;
  /** Something else in the island says so already: a routine told to say it is done there, and the card of a scheduled one that failed (manifest.json). */
  saysDone?: boolean;
  saysFailed?: boolean;
}

/** The last words for a run that was shown, or null when it goes without any. */
export function endWords(r: Pick<ShownRun, "routine" | "saysDone" | "saysFailed">, out: Pick<RunOutput, "status" | "stopped"> | null): { title: string; subtitle?: string; tint?: string; icon: string } | null {
  const what = r.routine ? "Routine" : "Recipe";
  if (out?.stopped) return { title: `${what} stopped`, subtitle: "What it did before is kept", icon: "stop" };
  if (out?.status === "handoff") return { title: "Recipe goes on in Chat", icon: "check", tint: "ok" };
  if (out?.status === "waiting") return r.saysDone ? null : { title: `${what} is waiting for your answer`, subtitle: "Open Recipes to answer it", icon: "hand", tint: "warn" };
  if (out?.status === "ok") return r.saysDone ? null : { title: `${what} done`, icon: "check", tint: "ok" };
  return r.saysFailed ? null : { title: `${what} did not finish`, subtitle: "Open Recipes to see why", icon: "warn", tint: "warn" };
}

/**
 * Follow one run. `at(n)` says part `n` (from 0) began; `end` gives the last words. Nothing here can hold up or fail the run: the
 * calls go one after another beside it, and a host that refuses one just shows nothing.
 */
export function showRun(ctx: WorkerCtx, r: ShownRun): { at(part: number): void; end(out: RunOutput | null): Promise<void> } {
  const id = activityOfRun(r.key);
  const startedAt = Date.now();
  let part = 0, shown = false, over = false;
  let last: Promise<unknown> = Promise.resolve();
  const send = (args: Record<string, unknown>) => { last = last.then(() => ctx.cap("notify", "activity", { id, ...args })).catch(() => {}); return last; };
  const where = () => (r.parts > 1 ? { subtitle: `Step ${Math.min(part + 1, r.parts)} of ${r.parts}`, progress: Math.min(1, part / r.parts), ...(r.parts <= STEPS_MAX ? { steps: { total: r.parts, done: Math.min(part, r.parts) } } : {}) } : {});
  const start = () => {
    if (over || shown || r.key.length > KEY_MAX) return;
    shown = true;
    void send({ op: "start", kind: "progress", title: r.routine ? "Running a routine" : "Running a recipe", icon: "refresh", startedAt, ...where(), ...(r.canStop ? { actions: [{ id: STOP, label: "Stop", action: STOP_ACTION, input: { runId: r.key } }] } : {}) });
  };
  const timer = typeof setTimeout === "function" ? setTimeout(start, SHOW_AFTER_MS) : undefined;
  return {
    at(n) {
      if (n === part) return;
      part = n;
      if (shown && r.parts > 1) void send({ op: "update", ...where() });
    },
    async end(out) {
      over = true;
      if (timer !== undefined) clearTimeout(timer);
      if (!shown) return;
      const final = endWords(r, out);
      await send(final ? { op: "end", final, ...(final.tint === "warn" ? { dismissAfterMs: 15_000 } : {}) } : { op: "end", dismissAfterMs: 0 });
    },
  };
}
