// The small status pill in the tab bar: whether the focused session is running a command now, and how long it has run,
// or how the last one ended and how long it took. Shell integration (OSC 133 C and D) tells us when a command starts and ends.

/** What the focused session's last command is doing. `since` is when it started (ms); `took` is set once it finished.
 * `readBack`: this window opened on the session later and read the start or the end from the screen, which does not say when. */
export interface CmdRun { since: number; took?: number; exit?: number | null; readBack?: "start" | "end" }

/** When the host saw the session's last command start and end. */
export interface HostTimes { cmdFrom?: number; cmdTo?: number }

/** A command that was read back, with the times the host kept. Without them it stays `readBack`, and the pill gives no time. */
export function withTimes(run: CmdRun, host: HostTimes | undefined): CmdRun {
  if (!run.readBack || !host?.cmdFrom) return run;
  const { readBack, ...rest } = run;
  if (readBack === "start") return { ...rest, since: host.cmdFrom };
  return host.cmdTo ? { ...rest, since: host.cmdFrom, took: host.cmdTo - host.cmdFrom } : run;
}

/** A plain clock for elapsed time: "0:07", "2:05", "1:02:03". */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/** A short duration for a finished command: "under 1s", "3s", "2m 5s", "1h 2m". */
export function took(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 1) return "under 1s";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

export type PillKind = "progress" | "ok" | "danger" | "neutral";

/** The pill's words, tone and tooltip for a command's state at `now`. */
export function cmdPill(run: CmdRun, now: number): { text: string; kind: PillKind; tip: string } {
  if (run.readBack) {
    if (run.took === undefined) return { text: "Running", kind: "progress", tip: "A command is running" };
    if (run.exit === null || run.exit === undefined) return { text: "Stopped", kind: "neutral", tip: "The last command stopped" };
    return run.exit === 0 ? { text: "Done", kind: "ok", tip: "The last command finished" } : { text: "Failed", kind: "danger", tip: `The last command failed with exit code ${run.exit}` };
  }
  if (run.took === undefined) {
    const t = elapsed(now - run.since);
    return { text: `Running ${t}`, kind: "progress", tip: `A command has been running for ${t}` };
  }
  const d = took(run.took);
  if (run.exit === null || run.exit === undefined) return { text: `Stopped · ${d}`, kind: "neutral", tip: `The last command stopped after ${d}` };
  if (run.exit === 0) return { text: `Done · ${d}`, kind: "ok", tip: `The last command finished in ${d}` };
  return { text: `Failed · ${d}`, kind: "danger", tip: `The last command failed with exit code ${run.exit} after ${d}` };
}

/** The text of a command's output from its screen lines: each line without trailing spaces, blank lines at either end dropped. */
export function outputText(lines: readonly string[]): string {
  const out = lines.map((l) => l.trimEnd());
  while (out.length && !out[0]) out.shift();
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join("\n");
}

/** Commands shorter than this never alert: you were probably still watching. */
export const CMD_ALERT_MIN_MS = 30_000;

/**
 * What to tell the host when a long command finishes (`mini.activities.trigger`, manifest `command-finished` and
 * `command-failed`). Nothing while you are looking at that session, for a short command, or when the shell gave no exit code.
 */
export function commandAlert(run: CmdRun | undefined, exit: number | null, now: number, watching: boolean, title: string, session?: string) {
  if (!run || run.readBack || watching || exit === null || now - run.since < CMD_ALERT_MIN_MS) return null;
  const name = title.slice(0, 60), d = took(now - run.since);
  return {
    name: "command.finished",
    // `session`: where the alert's Show button goes back to.
    data: { title: name, exit, took: d, ...(session ? { session } : {}) },
    fallback: { title: `${exit === 0 ? "Command finished" : "Command failed"} in ${name}`, priority: (exit === 0 ? "normal" : "high") as "normal" | "high" },
  };
}

/** Commands shorter than this end without a word: their output is already the answer. */
export const CMD_SAY_MIN_MS = 3_000;

/** What a screen reader hears when the command in front ends: a failure always, a success once it took a while. */
export function commandSaid(run: CmdRun): string {
  if (run.took === undefined || run.exit === null || run.exit === undefined) return "";
  if (run.exit !== 0) return `Command failed with exit code ${run.exit}`;
  return run.readBack || run.took < CMD_SAY_MIN_MS ? "" : `Command finished in ${took(run.took)}`;
}
