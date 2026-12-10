// When a run settles while nobody is looking at the Agent view, the shell toasts it: the view is parked behind another
// app, or the window is in the background. A run that failed or was stopped always says so; a run that finished says so
// only when it ran long enough that the person has probably gone elsewhere. The shell owns the sound, Do Not Disturb and
// the rules for native notifications; this only decides whether the in-app toast is worth showing.
import type { Run, RunStatus } from "../core/types";

/** A finished run shorter than this was watched, so it gets no toast. */
export const DONE_TOAST_MIN_MS = 30_000;

export interface SettledToast {
  text: string;
  /** Drawn with the failure icon and colour. */
  error: boolean;
}

export interface SettleContext {
  /** The status this view last knew for the run (undefined: it had not seen the run before). */
  was: RunStatus | undefined;
  /** Can the person see the Agent view right now? */
  visible: boolean;
  /** A bot's run: bots run unattended and often, so their runs never toast. */
  bot: boolean;
}

/** The toast for a run that just settled, or undefined when the person needs no telling. */
export function settledToast(run: Run, ctx: SettleContext): SettledToast | undefined {
  if (ctx.visible || ctx.bot || run.parentRunId) return undefined;
  if (ctx.was !== "running" && ctx.was !== "waiting") return undefined;
  if (run.status === "error") return { text: `${run.title} failed. Open the chat to see why.`, error: true };
  if (run.status === "stopped") return { text: `${run.title} stopped.`, error: false };
  if (run.status === "done" && (run.endedAt ?? run.startedAt) - run.startedAt >= DONE_TOAST_MIN_MS) return { text: `${run.title} is done.`, error: false };
  return undefined;
}
