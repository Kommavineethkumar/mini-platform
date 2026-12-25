// When a run settles while nobody is looking at the Agent view, the shell toasts it: the view is parked behind another
// app, or the window is in the background. A run that failed or was stopped always says so; a run that finished says so
// only when it ran long enough that the person has probably gone elsewhere. The shell owns the sound, Do Not Disturb and
// the rules for native notifications; this only decides whether the in-app toast is worth showing.
import type { Run, RunStatus } from "../core/types";

/** A finished run shorter than this was watched, so it gets no toast. */
export const DONE_TOAST_MIN_MS = 30_000;

export interface SettledToast {
  text: string;
  /** The run the toast's Open button shows. */
  runId: string;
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

/** Bots run unattended: a chat that belongs to a bot, including the mail and task chats it spawns, never toasts. */
export const botOwned = (chat: { bot?: boolean; mailOf?: string; workOf?: string } | undefined): boolean => !!(chat && (chat.bot || chat.mailOf || chat.workOf));

/** The toast for a run that just settled, or undefined when the person needs no telling. */
export function settledToast(run: Run, ctx: SettleContext): SettledToast | undefined {
  if (ctx.visible || ctx.bot || run.parentRunId) return undefined;
  // A step that waits on a request has the shell's own toast, with the answer on it: a second one would only say that again.
  if (run.status === "waiting" && ctx.was === "running") return run.steps?.some((s) => s.status === "waiting" && s.request) ? undefined : { text: `${run.title} needs you.`, error: false, runId: run.id };
  if (ctx.was !== "running" && ctx.was !== "waiting") return undefined;
  if (run.status === "error") return { text: `${run.title} failed. Open it to see why.`, error: true, runId: run.id };
  if (run.status === "stopped") return { text: `${run.title} stopped.`, error: false, runId: run.id };
  if (run.status === "done" && (run.endedAt ?? run.startedAt) - run.startedAt >= DONE_TOAST_MIN_MS) return { text: `${run.title} is done.`, error: false, runId: run.id };
  return undefined;
}
