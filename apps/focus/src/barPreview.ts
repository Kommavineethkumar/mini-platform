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
  /** Now, in milliseconds. */
  now: number;
  /** A time of day as the person reads it ("10:45"). */
  timeOf(ms: number): string;
}

export type FocusDryAction = "start" | "pause" | "resume" | "complete" | "cancel";
export type FocusDryRun =
  | { kind: "start"; title: string; minutes: number; preset: string | null; endsAt: number; known: boolean }
  | { kind: "pause" | "resume" | "complete" | "cancel"; title: string; remainingSeconds: number; durationMin: number | null; focusedMin: number | null; endsAt: number | null; todayCount: number; known: boolean }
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
};

const refused = (action: FocusDryAction, problem: string, label: string) => ({ run: { kind: "refused", action, problem } as FocusDryRun, label: fitLabel(label) });

/** The minutes the worker would focus for, as it counts them when it records a block. */
export const focusedMinutes = (durationMin: number, remainingSeconds: number): number =>
  Math.max(0, Math.min(durationMin, Math.round((durationMin * 60 - remainingSeconds) / 60)));

function startRun(ask: DryAsk, ctx: FocusDryContext) {
  const raw = ask.input.minutes;
  const minutes = raw === undefined ? 25 : raw;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 15 || minutes > 180) {
    return refused("start", "Minutes must be between 15 and 180.", "Focus would refuse this: a block is 15 to 180 minutes");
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

function controlRun(op: Exclude<FocusDryAction, "start">, ctx: FocusDryContext) {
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
  return op === "start" ? startRun(ask, ctx) : controlRun(op, ctx);
}

/** The heading of the strip: what would happen, in a few words. */
export function dryCaption(run: FocusDryRun): string {
  switch (run.kind) {
    case "start": return run.title ? `“${short(run.title)}” would start` : "A focus block would start";
    case "pause": return run.known ? `${named(run.title)} would pause` : "Focus can't tell yet";
    case "resume": return run.known ? `${named(run.title)} would go on` : "Focus can't tell yet";
    case "complete": return run.known ? `${named(run.title)} would end and be kept` : "Focus can't tell yet";
    case "cancel": return run.known ? `${named(run.title)} would end, not kept` : "Focus can't tell yet";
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
    case "refused": return run.problem;
  }
}
