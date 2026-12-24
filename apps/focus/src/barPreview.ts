// "The bar knows the pane", a dry run in the Focus pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal, Files, the Browser and the Editor draw theirs; this is Focus's. While the command bar is open over
// Focus and the person arrows onto starting, pausing, resuming, finishing or cancelling a block, the shell asks Focus to draw
// what it would do. These actions change only Focus's own timer, so the bar runs them on Return with no confirm step; the
// dry run is the look before that press. It matters most for Cancel, which ends the block and records none of it, where
// Finish early would keep the minutes focused.
//
// Pure: worked out only from what the view already holds (the timer as last read, the presets listed, the workspace).
// Nothing is read, written, stored or sent. Return in the bar runs the action as before, through the usual path.
//
// Since one undo came to Focus (undo.ts), the strip also says whether Undo in the bar can take the change back, so the
// look before the press says what the safety net after it is; Finish says it can't.
import { BLOCK_MAX, BLOCK_MIN, endAsked, endProblem, extendProblem, MORE_MIN } from "./moreTime";
import { restoreProblem, stateBefore } from "./undo";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** The timer as the view holds it, read when the shell asks. */
export interface FocusDryContext {
  /** "idle", "active" or "paused" as the worker last said, or null before the first read. */
  status: string | null;
  /** The running or paused block's intention ("" when none was given). */
  title: string;
  /** The block's planned length in minutes, when known. */
  durationMin: number | null;
  /** Seconds left now, counted down from the view's own clock for a running block. */
  remainingSeconds: number;
  /** Blocks completed today. */
  todayCount: number;
  /** The presets listed in the view. */
  presets: readonly { title: string; minutes: number }[];
  /** The workspace the view shows. */
  workspace: string | undefined;
  /** The block last cancelled, when the timer the view read is that cancelled block; absent or null otherwise. */
  cancelled?: { title: string; endsAt: number; remainingMs?: number; cancelledAt: number } | null;
  /** Now, in milliseconds. */
  now: number;
  /** A time of day as the person reads it ("10:45"). */
  timeOf(ms: number): string;
}

export type FocusDryAction = "start" | "pause" | "resume" | "complete" | "cancel" | "restore" | "extend";
export type FocusDryRun =
  | { kind: "start"; title: string; minutes: number; preset: string | null; endsAt: number; known: boolean }
  | { kind: "pause" | "resume" | "complete" | "cancel"; title: string; remainingSeconds: number; durationMin: number | null; focusedMin: number | null; endsAt: number | null; todayCount: number; known: boolean }
  | { kind: "restore"; title: string; paused: boolean; remainingSeconds: number; endsAt: number | null; known: boolean }
  | { kind: "extend"; title: string; minutes: number; paused: boolean; remainingSeconds: number; endsAt: number | null; known: boolean }
  | { kind: "refused"; action: FocusDryAction; problem: string };

const LABEL_MAX = 120;
const TITLE_MAX = 40;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** An intention as the bar shows it: one line, invisible characters made visible, long ones cut. */
export const short = (s: string, n = TITLE_MAX): string => {
  const t = s.replace(HIDDEN, "�").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? `${(tries[tries.length - 1] ?? "").slice(0, LABEL_MAX - 1)}…`;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** Minutes and seconds left as words: "12 minutes", "under a minute". */
export function leftWords(seconds: number): string {
  if (seconds < 60) return "under a minute";
  return plural(Math.ceil(seconds / 60), "minute", "minutes");
}
const named = (title: string) => (title ? `“${short(title)}”` : "The focus block");
const namedLower = (title: string) => (title ? `“${short(title)}”` : "the focus block");

const ACTIONS: Record<string, FocusDryAction> = {
  "focus.session.start.v1": "start",
  "focus.session.pause.v1": "pause",
  "focus.session.resume.v1": "resume",
  "focus.session.complete.v1": "complete",
  "focus.session.cancel.v1": "cancel",
  "focus.session.restore.v1": "restore",
  "focus.session.extend.v1": "extend",
};

const refused = (action: FocusDryAction, problem: string, label: string) => ({ run: { kind: "refused", action, problem } as FocusDryRun, label: fitLabel(label) });

/** The minutes the worker would focus for, as it counts them when it records a block. */
export const focusedMinutes = (durationMin: number, remainingSeconds: number): number =>
  Math.max(0, Math.min(durationMin, Math.round((durationMin * 60 - remainingSeconds) / 60)));

function startRun(ask: DryAsk, ctx: FocusDryContext) {
  const raw = ask.input.minutes;
  const minutes = raw === undefined ? 25 : raw;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < BLOCK_MIN || minutes > BLOCK_MAX) {
    return refused("start", `Minutes must be between ${BLOCK_MIN} and ${BLOCK_MAX}.`, `Focus would refuse this: a block is ${BLOCK_MIN} to ${BLOCK_MAX} minutes`);
  }
  const running = ctx.status === "active" || ctx.status === "paused";
  if (running && ctx.remainingSeconds > 0) {
    const left = ctx.status === "paused" ? `paused with ${leftWords(ctx.remainingSeconds)} left` : `${leftWords(ctx.remainingSeconds)} left`;
    return refused("start", `${named(ctx.title)} is already running (${left}). Finish or cancel it first.`, `Focus would refuse this: ${namedLower(ctx.title)} is already running`);
  }
  const typed = typeof ask.input.title === "string" ? ask.input.title.trim() : "";
  const preset = ctx.presets.find((p) => p.minutes === minutes)?.title ?? null;
  const endsAt = ctx.now + minutes * 60_000;
  const known = ctx.status !== null;
  const run: FocusDryRun = { kind: "start", title: typed, minutes, preset, endsAt, known };
  const what = typed ? `“${short(typed)}”` : "a focus block";
  const label = known
    ? fitLabel(`Would start ${what} for ${minutes} minutes, ending at ${ctx.timeOf(endsAt)}`, `Would start a ${minutes}-minute block, ending at ${ctx.timeOf(endsAt)}`)
    : fitLabel(`Would start ${what} for ${minutes} minutes, if no block is running`, `Would start a ${minutes}-minute block, if none is running`);
  return { run, label };
}

function restoreRun(ask: DryAsk, ctx: FocusDryContext) {
  if (ctx.status === null) {
    const run: FocusDryRun = { kind: "restore", title: "", paused: false, remainingSeconds: 0, endsAt: null, known: false };
    return { run, label: fitLabel("Focus hasn't read its timer yet, so it can't tell what this would bring back") };
  }
  const c = ctx.cancelled;
  if (!c) {
    const running = (ctx.status === "active" || ctx.status === "paused") && ctx.remainingSeconds > 0;
    return refused("restore", running ? `${named(ctx.title)} is running, so there is no cancelled block to bring back.` : "There is no cancelled focus block to bring back.",
      running ? "Focus would refuse this: another block is running" : "Focus would refuse this: no block was just cancelled");
  }
  const was = stateBefore(ask.input.status, c);
  const problem = restoreProblem(was, c.cancelledAt, c.endsAt, c.remainingMs, ctx.now);
  if (problem) return refused("restore", problem, `Focus would refuse this: ${problem.charAt(0).toLowerCase()}${problem.slice(1, -1)}`);
  const paused = was === "paused";
  const remainingSeconds = paused ? Math.ceil((c.remainingMs ?? 0) / 1000) : Math.max(0, Math.ceil((c.endsAt - ctx.now) / 1000));
  const endsAt = paused ? null : c.endsAt;
  const run: FocusDryRun = { kind: "restore", title: c.title, paused, remainingSeconds, endsAt, known: true };
  const who = named(c.title);
  const label = paused
    ? fitLabel(`${who} would come back paused, with ${leftWords(remainingSeconds)} left`, `The block would come back paused, with ${leftWords(remainingSeconds)} left`)
    : fitLabel(`${who} would come back with ${leftWords(remainingSeconds)} left, ending at ${ctx.timeOf(c.endsAt)}`, `The block would come back, ending at ${ctx.timeOf(c.endsAt)}`);
  return { run, label };
}

function extendRun(ask: DryAsk, ctx: FocusDryContext) {
  const minutes = ask.input.minutes === undefined ? MORE_MIN : ask.input.minutes;
  if (ctx.status === null) {
    const run: FocusDryRun = { kind: "extend", title: "", minutes: 0, paused: false, remainingSeconds: 0, endsAt: null, known: false };
    return { run, label: fitLabel("Focus hasn't read its timer yet, so it can't tell when the block would end") };
  }
  const on = ctx.status === "active" || ctx.status === "paused";
  if (!on || ctx.remainingSeconds <= 0) return refused("extend", on ? "The block has just run out, so it is already over." : "No focus block is running.", "No focus block is running, so there is nothing to add time to");
  const paused = ctx.status === "paused", endsNow = ctx.now + ctx.remainingSeconds * 1000;
  // `endsAt` instead of minutes: the end moves to that time, as the worker moves it.
  const at = ask.input.endsAt === undefined ? undefined : endAsked(ask.input.endsAt);
  const problem = at === undefined ? extendProblem(minutes, ctx.durationMin ?? 0, ctx.remainingSeconds * 1000) : endProblem(at, paused, endsNow, ctx.durationMin ?? 0, ctx.now);
  if (problem) return refused("extend", problem.text, `Focus would refuse this: ${problem.text.charAt(0).toLowerCase()}${problem.text.slice(1, -1)}`);
  const remainingSeconds = typeof at === "number" ? Math.ceil((at - ctx.now) / 1000) : ctx.remainingSeconds + (minutes as number) * 60;
  const by = Math.round((remainingSeconds - ctx.remainingSeconds) / 60);
  const endsAt = paused ? null : ctx.now + remainingSeconds * 1000;
  const run: FocusDryRun = { kind: "extend", title: ctx.title, minutes: by, paused, remainingSeconds, endsAt, known: true };
  const change = by === 0 ? "keep its length" : by > 0 ? `get ${plural(by, "more minute", "more minutes")}` : `lose ${plural(-by, "minute", "minutes")}`;
  const when = endsAt === null ? `, with ${leftWords(remainingSeconds)} left` : `, ending at ${ctx.timeOf(endsAt)}`;
  return { run, label: fitLabel(`${named(ctx.title)} would ${change}${when}`, `The block would ${change}${when}`) };
}

function controlRun(op: Exclude<FocusDryAction, "start" | "restore" | "extend">, ctx: FocusDryContext) {
  if (ctx.status === null) {
    const run: FocusDryRun = { kind: op, title: "", remainingSeconds: 0, durationMin: null, focusedMin: null, endsAt: null, todayCount: ctx.todayCount, known: false };
    return { run, label: fitLabel(`Focus hasn't read its timer yet, so it can't tell what this would ${op === "complete" ? "finish" : op}`) };
  }
  const running = (ctx.status === "active" || ctx.status === "paused") && ctx.remainingSeconds > 0;
  if (!running) {
    const over = ctx.status === "active" || ctx.status === "paused";
    return refused(op, over ? "The block has just run out, so it is already over." : "No focus block is running.",
      over ? `${named(ctx.title)} has just run out, so there is nothing to ${op === "complete" ? "finish" : op}` : `No focus block is running, so this would do nothing`);
  }
  if (op === "pause" && ctx.status === "paused") return refused(op, "The block is already paused.", `${named(ctx.title)} is already paused`);
  if (op === "resume" && ctx.status === "active") return refused(op, "The block is running, not paused.", `${named(ctx.title)} is already running, so there is nothing to resume`);
  const focusedMin = ctx.durationMin ? focusedMinutes(ctx.durationMin, ctx.remainingSeconds) : null;
  const endsAt = op === "resume" ? ctx.now + ctx.remainingSeconds * 1000 : null;
  const run: FocusDryRun = { kind: op, title: ctx.title, remainingSeconds: ctx.remainingSeconds, durationMin: ctx.durationMin, focusedMin, endsAt, todayCount: ctx.todayCount, known: true };
  const who = named(ctx.title);
  const label = op === "pause" ? fitLabel(`${who} would pause with ${leftWords(ctx.remainingSeconds)} left`, `The block would pause with ${leftWords(ctx.remainingSeconds)} left`)
    : op === "resume" ? fitLabel(`${who} would go on with ${leftWords(ctx.remainingSeconds)} left, ending at ${ctx.timeOf(endsAt ?? ctx.now)}`, `The block would go on, ending at ${ctx.timeOf(endsAt ?? ctx.now)}`)
      : op === "complete" ? fitLabel(`${who} would end now and keep ${plural(focusedMin ?? 0, "minute", "minutes")} focused`, `The block would end now and keep the minutes focused`)
        : fitLabel(`${who} would end now and record nothing${focusedMin ? `: ${plural(focusedMin, "minute", "minutes")} focused would not count` : ""}`, `The block would end now and record nothing`);
  return { run, label };
}

/**
 * What Focus would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Focus does not dry-run (its reads, the alarm, widgets and presets, which the shell never sends as plain values).
 */
export function focusDryRun(ask: DryAsk, ctx: FocusDryContext): { run: FocusDryRun; label: string } | null {
  const op = ACTIONS[ask.action];
  if (!op) return null;
  const expected = ask.input.expectedWorkspace;
  if (typeof expected === "string" && expected && expected !== ctx.workspace) {
    return refused(op, "That is not the workspace Focus shows.", "Focus would refuse this: it is for another workspace");
  }
  return op === "start" ? startRun(ask, ctx) : op === "restore" ? restoreRun(ask, ctx) : op === "extend" ? extendRun(ask, ctx) : controlRun(op, ctx);
}

/** The heading of the strip: what would happen, in a few words. */
export function dryCaption(run: FocusDryRun): string {
  switch (run.kind) {
    case "start": return run.title ? `“${short(run.title)}” would start` : "A focus block would start";
    case "pause": return run.known ? `${named(run.title)} would pause` : "Focus can't tell yet";
    case "resume": return run.known ? `${named(run.title)} would go on` : "Focus can't tell yet";
    case "complete": return run.known ? `${named(run.title)} would end and be kept` : "Focus can't tell yet";
    case "cancel": return run.known ? `${named(run.title)} would end, not kept` : "Focus can't tell yet";
    case "restore": return run.known ? `${named(run.title)} would come back` : "Focus can't tell yet";
    case "extend": return !run.known ? "Focus can't tell yet" : `${named(run.title)} would ${run.minutes > 0 ? "get more time" : "be shorter again"}`;
    case "refused": return "Focus would refuse this";
  }
}

/** The line under it: the times and what is kept. */
export function dryDetail(run: FocusDryRun, timeOf: (ms: number) => string): string {
  switch (run.kind) {
    case "start": {
      const preset = run.preset ? ` That is your ${run.preset} preset.` : "";
      return run.known
        ? `${plural(run.minutes, "minute", "minutes")}, ending at ${timeOf(run.endsAt)}.${preset}`
        : `${plural(run.minutes, "minute", "minutes")}. Focus checks for a running block when it starts.${preset}`;
    }
    case "pause": return run.known ? `${leftWords(run.remainingSeconds)} left would wait until you resume.` : "It reads the timer when the action runs.";
    case "resume": return run.known && run.endsAt !== null ? `${leftWords(run.remainingSeconds)} left, ending at ${timeOf(run.endsAt)}.` : "It reads the timer when the action runs.";
    case "complete": {
      if (!run.known) return "It reads the timer when the action runs.";
      const kept = run.focusedMin !== null && run.durationMin ? `${run.focusedMin} of ${run.durationMin} minutes would go in your recent focus` : "The minutes focused would go in your recent focus";
      return `${kept}, as block ${run.todayCount + 1} today.`;
    }
    case "cancel": {
      if (!run.known) return "It reads the timer when the action runs.";
      const lost = run.focusedMin ? `The ${plural(run.focusedMin, "minute", "minutes")} focused so far would not be recorded.` : "Nothing would be recorded.";
      return `${lost} Finishing early keeps them instead.`;
    }
    case "restore": {
      if (!run.known) return "It reads the timer when the action runs.";
      return run.paused || run.endsAt === null
        ? `Still paused, with ${leftWords(run.remainingSeconds)} left.`
        : `Its time kept running while it was cancelled: ${leftWords(run.remainingSeconds)} left, ending at ${timeOf(run.endsAt)}.`;
    }
    case "extend": {
      if (!run.known) return "It reads the timer when the action runs.";
      return run.endsAt === null ? `Still paused, with ${leftWords(run.remainingSeconds)} left.` : `${leftWords(run.remainingSeconds)} left, ending at ${timeOf(run.endsAt)}.`;
    }
    case "refused": return run.problem;
  }
}

/**
 * Whether Undo in the bar could take the change back (undo.ts), or null when there is nothing to say (Focus can't tell
 * yet, or would refuse). The undo is kept only for a change run from the bar, which is the only place this strip shows.
 */
export function dryUndo(run: FocusDryRun): string | null {
  if (run.kind === "refused" || !run.known) return null;
  switch (run.kind) {
    case "start": return "For 10 minutes, Undo in the bar can cancel it again.";
    case "pause": return "For 10 minutes, Undo in the bar can let it go on.";
    case "resume": return "For 10 minutes, Undo in the bar can pause it again.";
    case "cancel": return "For 10 minutes, Undo in the bar can bring it back, if its time has not run out.";
    case "restore": return "For 10 minutes, Undo in the bar can cancel it again.";
    case "extend": return run.minutes > 0 ? "For 10 minutes, Undo in the bar can take the minutes back." : "For 10 minutes, Undo in the bar can add them again.";
    case "complete": return "Undo in the bar can't take this back: the minutes are kept as soon as it ends.";
  }
}
