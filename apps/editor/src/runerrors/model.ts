// Errors from your last run, in the code (Labs, `labsRunErrors`): what Terminal said of the last command (`coding.lastrun`), as
// places in the files of the workspace folder; which one comes next; the words; and the hand-off to the Agent. Plain data in and
// out. A run is a fact of the moment it ran: a line edited since is never called wrong, it is "changed since the run".
import { LAST_RUN_LIMITS, type LastRun } from "@mini/sdk/last-run";
import { insideWorkspace, type FolderStat } from "@mini/kit/src/workspacePath";
import { fenced, MAX_ASK_CHARS } from "../ask";
import { maySecret } from "../gitchanges/secrets";

export interface RunError { /** From the workspace folder. */ file: string; line: number; column?: number; words: string; warning: boolean }

/**
 * Where the workspace folder is on this computer ("/home/pat/shop/"), found from one full path in it. Terminal names files by
 * their full path; the host is asked for the first of them only, and `known` is not asked about again.
 */
export async function rootOf(run: Pick<LastRun, "folder" | "files">, stat: FolderStat, known: string | null): Promise<string | null> {
  const paths = [...run.files.map((f) => f.path), ...(run.folder ? [`${run.folder.replace(/\/+$/, "")}/`] : [])];
  if (known && paths.some((p) => p.startsWith(known))) return known;
  // The folder first: every file of the run is usually below it.
  for (const p of [...paths].reverse().slice(0, 3)) {
    const rel = await insideWorkspace(p, stat), bare = p.replace(/\/+$/, "");
    if (rel === null || !bare.endsWith(rel)) continue;
    return `${(rel ? bare.slice(0, -rel.length) : bare).replace(/\/+$/, "")}/`;
  }
  return known;
}

/** The run's places that are in the workspace folder, file by file, each file's from the top. */
export function errorsIn(run: LastRun, root: string | null): RunError[] {
  if (!root) return [];
  return run.files.flatMap((f) => (f.path.startsWith(root) ? [...f.problems].sort((a, b) => a.line - b.line || (a.column ?? 0) - (b.column ?? 0)).map((p) => ({
    file: f.path.slice(root.length), line: p.line, ...(p.column ? { column: p.column } : {}), words: p.words, warning: !!p.warning,
  })) : []));
}

/** Whether the run is about this folder: it named files in it, or it ran in it (and named none, or passed). */
export const aboutHere = (run: LastRun, root: string | null, errors: readonly RunError[]): boolean =>
  errors.length > 0 || (!!root && !run.files.length && `${run.folder.replace(/\/+$/, "")}/`.startsWith(root));

/** Whether the run is this command, as Terminal names it: its first line, cut when it is very long. */
export const sameCommand = (run: LastRun, command: string): boolean => {
  const line = command.trim().split("\n")[0] ?? "", said = run.command ?? "";
  return !!said && (said === line || (said.endsWith("…") && said.length === LAST_RUN_LIMITS.command && line.startsWith(said.slice(0, -1))));
};

/** Run and fix, as far as this needs it (../run/desk.ts): where its own run stands. */
export interface DeskRun { phase: "idle" | "starting" | "running" | "stopping" | "passed" | "failed" | "stopped" | "untold" | "closed" | "refused"; what: { command: string } | null; startedAt: number; ms: number; result: unknown }
/**
 * With Run and fix on too there is one set of errors, the ones of the run that finished last, whichever app started it. "ours":
 * what Terminal told; "theirs": Run and fix's own; "marks": it is Run and fix's turn in the status bar, but it has not found
 * anything out yet, so the errors told before stay in the code.
 */
export function whoseRun(run: LastRun, desk: DeskRun | null): "ours" | "theirs" | "marks" {
  if (!desk?.what || desk.phase === "idle") return "ours";
  const going = desk.phase === "starting" || desk.phase === "running" || desk.phase === "stopping", ended = going ? Number.POSITIVE_INFINITY : desk.startedAt + desk.ms;
  // Terminal tells of the runs it starts for Run and fix as well. One that began before that one was over is that one, by whichever clock.
  const same = sameCommand(run, desk.what.command) && run.endedAt >= desk.startedAt && run.endedAt - run.took <= ended;
  if (!same && run.endedAt > ended) return "ours";
  // It runs and has printed errors: only Terminal reads them, and Run and fix keeps its place, with Stop in it.
  if (same && going && run.watching) return "marks";
  return same || desk.result || desk.phase === "passed" || desk.phase === "failed" ? "theirs" : "marks";
}

/** What the count counts, and so what a press goes to: the errors, or the warnings when there are only those. */
export const counted = (errors: readonly RunError[], i: number): boolean => { const e = errors[i]; return !!e && (!e.warning || errors.every((x) => x.warning)); };

/** The one after (or before) `at`, round to the other end, past the ones whose line was edited since; those too when nothing else is left. */
export function nextError(errors: readonly RunError[], gone: ReadonlySet<number>, at: number, dir: 1 | -1): number | null {
  const n = errors.length;
  for (const skip of [true, false]) {
    for (let k = 1; k <= n; k++) {
      const i = (((dir > 0 ? at + k : at - k) % n) + n) % n;
      if (counted(errors, i) && !(skip && gone.has(i))) return i;
    }
  }
  return null;
}

// ------------------------------------------------------------------ words

const many = (n: number, what: string, more = false) => `${n}${more ? "+" : ""} ${what}${n === 1 && !more ? "" : "s"}`;

export type RunTone = "danger" | "ok" | "quiet";
/** The one line in the status bar. */
export function runWords(run: LastRun): { words: string; tone: RunTone } {
  // A server that runs has not ended: it printed this, and goes on.
  if (run.server) return { words: `Server: ${many(run.errors, "error", run.more)}`, tone: "danger" };
  if (run.running) return { words: run.watching ? "Checking again" : "Running again", tone: "quiet" };
  if (run.exit === 0 && !run.errors) return { words: "Last run passed", tone: "ok" };
  if (run.tests?.failed) return { words: `Last run: ${many(run.tests.failed, "test")} failed`, tone: "danger" };
  if (run.left) return { words: `${run.left.now} of ${run.left.of} errors left`, tone: "danger" };
  if (run.errors) return { words: `Last run: ${many(run.errors, "error", run.more)}`, tone: "danger" };
  if (run.warnings) return { words: `Last run: ${many(run.warnings, "warning", run.more)}`, tone: "quiet" };
  return { words: "Last run failed", tone: "danger" };
}
export const CHANGED = "Changed since the run";
/** Where the list ends, for what goes on by itself. */
export const goesOn = (run: Pick<LastRun, "server">): string => (run.server ? "These go when the server starts again or builds." : "It checks again by itself when a file is saved.");

/** Under the command in the list: what is not in the list, so its rows never read as all there is. */
export function listNote(run: LastRun, errors: readonly RunError[]): string | null {
  const total = run.errors + run.warnings, listed = run.files.reduce((n, f) => n + f.problems.length, 0);
  if (!total) return run.exit === 0 ? null : "It failed without naming a line in a file.";
  const outside = listed - errors.length, rest = total - listed;
  return [outside > 0 && `${outside} more in files outside your workspace folder.`, rest > 0 && `${rest} more ${rest === 1 ? "is" : "are"} not listed here.`].filter(Boolean).join(" ") || null;
}

// ------------------------------------------------------------------ Ask the Agent

const AROUND = 5;
/** How many files' code goes along. */
export const ASK_FILES = 8;

/** The files whose code is wanted for the hand-off: the first ones named, never one that may hold passwords or keys. */
export const askFiles = (errors: readonly RunError[]): string[] => [...new Set(errors.map((e) => e.file))].filter((f) => !maySecret(f)).slice(0, ASK_FILES);

/** The code around the errors, as attachments, in at most `room` characters. */
export function codeAround(errors: readonly RunError[], texts: ReadonlyMap<string, string>, room: number): { kind: string; title: string; text: string }[] {
  const out: { kind: string; title: string; text: string }[] = [];
  let left = room;
  for (const [file, text] of texts) {
    const lines = text.split(/\r\n?|\n/), spans: [number, number][] = [];
    for (const line of errors.filter((e) => e.file === file).map((e) => e.line).sort((a, b) => a - b)) {
      const from = Math.max(1, line - AROUND), to = Math.min(lines.length, line + AROUND), last = spans.at(-1);
      if (from > lines.length) continue;
      if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to); else spans.push([from, to]);
    }
    for (const [from, to] of spans) {
      const code = fenced(lines.slice(from - 1, to).join("\n"));
      if (code.length > left) continue;
      left -= code.length;
      out.push({ kind: "file", title: `${file}:${from}–${to}`, text: code });
    }
  }
  return out;
}

/** The `ask.agent` hand-off: the question filled in, not sent; the command, the errors and the code around them attached. `texts`: the files as they are now. */
export function runAsk(run: LastRun, errors: readonly RunError[], gone: ReadonlySet<number>, texts: ReadonlyMap<string, string>) {
  const what = errors.some((e) => !e.warning) || !errors.length ? "errors" : "warnings";
  const rows = errors.map((e, i) => `${e.file}:${e.line}${e.column ? `:${e.column}` : ""} ${e.words}${e.warning ? " (warning)" : ""}${gone.has(i) ? " (this line was changed since the run)" : ""}`);
  const left = run.errors + run.warnings - errors.length;
  const head = [
    `Command: ${run.command ?? "not kept, so it is not shown here"}`, ...(run.folder ? [`Folder: ${run.folder}`] : []), ...(run.watching ? [] : [`Exit code: ${run.exit}`]), "",
    ...(rows.length ? ["What it named:", ...rows, ...(left > 0 ? [`and ${left} more`] : [])] : ["It failed without naming a line in a file."]),
  ].join("\n");
  const attachments = [{ kind: "terminal", title: (run.command ?? "Last run").slice(0, 80), text: head }];
  attachments.push(...codeAround(errors, texts, MAX_ASK_CHARS - head.length));
  return { intent: "ask.agent" as const, data: { prompt: run.server ? "Fix the errors that my running server printed." : errors.length ? `Fix the ${what} from my last run.` : "Find out why my last run failed and fix it.", attachments } };
}
