// "The bar knows the pane", one undo in Focus (CONTRACT "Undo from the bar"; hub command.html#bar: "one undo, ⌘Z, for 10
// minutes, is the safety net instead of a confirm dialog"). Focus's timer actions change only Focus's own timer, so the bar
// runs them on Return with no confirm step, and Cancel ends a block and records none of it. Each change Focus can take back
// answers with an `undo` hint: one of Focus's own actions and its input. The shell keeps the newest for 10 minutes in the
// window's memory and runs it only on the person's press.
//
// - Start: cancel the block it started, only while the timer is still that block (the cancel's own timer check refuses
//   otherwise, so a block paused or changed since is left alone).
// - Pause: let it go on. Resume: pause it again. Both under the same check.
// - Cancel: bring it back as it was (`focus.session.restore.v1`), only while no other block has started since, within
//   10 minutes of the cancel, and, for a block that was running, only while its time has not run out.
// - Bring back: cancel it again.
// - More time: take the same minutes back, while the timer is still as the change left it.
// - Another end (before a meeting): the end it had, under the same check.
// - Another name: the name it had, under the same check.
// Finish offers none: it has already put the minutes in the person's recent focus and today's count. The hint carries the
// timer's times and status and the block's intention in its line (for another name, the old one), nothing else. Pure.

export interface FocusUndo { action: string; input: Record<string, unknown>; title: string }

/** The part of a block the hint needs; the worker's stored session has these and more. */
export interface TimerOf { title?: string; startedAt: string; endsAt: string; status: string; remainingMs?: number }

/** How long after a cancel the block can be brought back: the bar's own ten minutes. */
export const RESTORE_WINDOW_MS = 10 * 60_000;

const NAME_MAX = 40;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;

/** The block as the line names it: its intention in quotes, cut past 40 characters, or "the focus block". */
export function blockName(title: string | undefined): string {
  const t = (title ?? "").replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (!t) return "the focus block";
  const chars = [...t];
  return `“${chars.length <= NAME_MAX ? t : `${chars.slice(0, NAME_MAX - 1).join("").trimEnd()}…`}”`;
}

/** The timer exactly as the action's own check compares it. */
export function timerOf(s: TimerOf): Record<string, unknown> {
  return { startedAt: s.startedAt, endsAt: s.endsAt, status: s.status, ...(s.remainingMs === undefined ? {} : { remainingMs: s.remainingMs }) };
}

const withWorkspace = (input: Record<string, unknown>, workspace: string | undefined) => (workspace ? { ...input, expectedWorkspace: workspace } : input);

/** A block just started: cancel it while it is still that block. */
export function undoStart(started: TimerOf, workspace?: string): FocusUndo {
  return { action: "focus.session.cancel.v1", input: withWorkspace({ expectedTimer: timerOf(started) }, workspace), title: `Cancel ${blockName(started.title)}, which you just started` };
}

/** A block just paused: let it go on. */
export function undoPause(paused: TimerOf, workspace?: string): FocusUndo {
  return { action: "focus.session.resume.v1", input: withWorkspace({ expectedTimer: timerOf(paused) }, workspace), title: `Let ${blockName(paused.title)} go on` };
}

/** A block just resumed: pause it again. */
export function undoResume(resumed: TimerOf, workspace?: string): FocusUndo {
  return { action: "focus.session.pause.v1", input: withWorkspace({ expectedTimer: timerOf(resumed) }, workspace), title: `Pause ${blockName(resumed.title)} again` };
}

/** Minutes just added to a block (or taken off it): the same number the other way. */
export function undoExtend(changed: TimerOf, minutes: number, workspace?: string): FocusUndo {
  const n = Math.abs(minutes), name = blockName(changed.title);
  return { action: "focus.session.extend.v1", input: withWorkspace({ minutes: -minutes, expectedTimer: timerOf(changed) }, workspace), title: minutes > 0 ? `Take back the ${n} min added to ${name}` : `Give ${name} its ${n} min back` };
}

/** A block that was just given another end: the end it had before. */
export function undoEnd(changed: TimerOf, before: string, workspace?: string): FocusUndo {
  return { action: "focus.session.extend.v1", input: withWorkspace({ endsAt: before, expectedTimer: timerOf(changed) }, workspace), title: `End ${blockName(changed.title)} when it would have ended before` };
}

/** A block that was just given another name: the name it had. */
export function undoRename(renamed: TimerOf, before: string, workspace?: string): FocusUndo {
  return { action: "focus.session.rename.v1", input: withWorkspace({ title: before, expectedTimer: timerOf(renamed) }, workspace), title: before.trim() ? `Name it ${blockName(before)} again` : `Take the name off ${blockName(renamed.title)}` };
}

/** A block just cancelled from `was` ("active" or "paused"): bring it back as it was. */
export function undoCancel(cancelled: TimerOf, was: "active" | "paused", workspace?: string): FocusUndo {
  return { action: "focus.session.restore.v1", input: withWorkspace({ expectedTimer: timerOf(cancelled), status: was }, workspace), title: `Bring back ${blockName(cancelled.title)}` };
}

/** A block just brought back: cancel it again. */
export function undoRestore(restored: TimerOf, workspace?: string): FocusUndo {
  return { action: "focus.session.cancel.v1", input: withWorkspace({ expectedTimer: timerOf(restored) }, workspace), title: `Cancel ${blockName(restored.title)} again` };
}

/**
 * Why a cancelled block cannot be brought back now, or null when it can. `was` is the state it had before the cancel,
 * `cancelledAt` when it was cancelled, `endsAt` when a running block would have ended.
 */
export function restoreProblem(was: "active" | "paused", cancelledAt: number, endsAt: number, remainingMs: number | undefined, now: number): string | null {
  if (!Number.isFinite(cancelledAt) || now - cancelledAt >= RESTORE_WINDOW_MS || now < cancelledAt) return "That block was cancelled more than 10 minutes ago, so it stays cancelled.";
  if (was === "active" && !(endsAt > now)) return "That block's time ran out after it was cancelled, so it stays cancelled.";
  if (was === "paused" && !(typeof remainingMs === "number" && remainingMs > 0)) return "That block had no time left, so it stays cancelled.";
  return null;
}

/** The state a cancelled block had before: what the undo says, else read from the block (a paused one kept its time left). */
export function stateBefore(asked: unknown, cancelled: { remainingMs?: number }): "active" | "paused" {
  if (asked === "active" || asked === "paused") return asked;
  return cancelled.remainingMs !== undefined ? "paused" : "active";
}
