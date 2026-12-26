// Ask the Agent about the last command, with nothing selected: the command, where and how it ran, the errors it named and the end of
// what it printed, as one `ask.agent` attachment. The prompt is prefilled there, never sent. Pure; loaded on the first press.
//
// The person did not pick this text line by line, so what looks like a secret (secretCover.ts) is always covered here, whether or
// not Cover secrets on screen is on.
import { failed, type CmdEntry } from "./cmdLog";
import { outputText, took } from "./cmdStatus";
import { findProblems, flat, shownPath } from "./problems";
import { coverLines, masked, maskedText, startsInKey } from "./secretCover";
import type { ServerSaid } from "./serverErrors";
import { keepableCommand } from "./setups";

/** The same limit as a selection (sessions.ts `explainIntent`). */
export const ASK_TEXT_LIMIT = 40_000;
const ERRORS_MAX = 20;

export interface AskLast {
  entry: CmdEntry;
  /** What it printed, line by line; null when that is no longer in the terminal. `cut`: only its end is. */
  output: { lines: readonly string[]; cut: boolean } | null;
  /** The session's title, for a command that was not kept. */
  title: string;
  /** The session it ran in, so the Agent can offer to put the same command back at that prompt. */
  session?: string;
  /** The errors the same chat was told about before (`errorKeys`): any other is marked as new. */
  known?: ReadonlySet<string> | null;
  /** It keeps running, and these are the errors it printed. */
  live?: Pick<ServerSaid, "found" | "server">;
}

/** The errors in this output, each as it stays the same while lines move: its file and its words. Null when they could not all be read. */
export function errorKeys(e: CmdEntry, lines: readonly string[]): { count: number; keys: Set<string> } | null {
  const found = findProblems(lines, { command: e.command, cwd: e.cwd });
  if (!found.errors || found.more) return null;
  return { count: found.errors, keys: new Set(flat(found).filter((x) => x.problem.kind === "error").map(errorKey)) };
}
const errorKey = ({ file, problem }: ReturnType<typeof flat>[number]): string => `${file.path}\n${problem.message}`;

/** What is said of a command before its output: the command, where, how it ended and how long it took. */
export const headLines = (e: CmdEntry, command: string | null): string[] => [
  `Command: ${command ?? "not kept, so it is not shown here"}`,
  ...(e.cwd ? [`Folder: ${clean(e.cwd, 200)}`] : []),
  ...(e.running ? ["It is still running."] : e.exit !== null ? [`Exit code: ${e.exit}`] : ["It was stopped, or the shell did not say how it ended."]),
  ...(e.startedAt !== null && e.endedAt !== null ? [`Took: ${took(e.endedAt - e.startedAt)}`] : []),
];

/**
 * What the Agent may offer to check again once it has changed files: this command, exactly as the person ran it, and where. Null
 * for one that did not fail, has several lines or may hold a secret. The Agent keeps it apart from the text (launch.ts `ranOf`).
 */
export function ranHere(e: CmdEntry, session?: string): { command: string; cwd?: string; session?: string } | null {
  const command = keepableCommand(e.command);
  if (!command || command !== e.command?.trim() || maskedText(command) !== command) return null;
  return { command, ...(e.cwd ? { cwd: e.cwd } : {}), ...(session ? { session } : {}) };
}

export const clean = (v: string, max: number) => v.replace(/\p{Cc}+/gu, " ").trim().slice(0, max);

/** The end of these lines, at most about `max` characters. A line that alone is longer keeps its own end. */
function tail(lines: readonly string[], max: number): { lines: string[]; cut: boolean } {
  const out: string[] = [];
  let room = max;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? "";
    if (line.length + 1 > room) {
      if (!out.length) out.push(line.slice(-max));
      return { lines: out.reverse(), cut: true };
    }
    out.push(line);
    room -= line.length + 1;
  }
  return { lines: out.reverse(), cut: false };
}

export function askLastIntent({ entry: e, output, title, session, known, live }: AskLast) {
  // 130 and 143: stopped on purpose, so there is nothing to fix.
  const broke = failed(e) && e.exit !== 130 && e.exit !== 143;
  // Twice the limit is looked at, so the edge where a line was cut (perhaps inside a secret) is never part of what is sent.
  const near = output ? tail(output.lines, ASK_TEXT_LIMIT * 2) : null;
  const covers = near ? coverLines(near.lines, startsInKey(near.lines)) : [];
  const shown = near ? outputText(near.lines.map((l, i) => masked(l, covers[i] ?? []))) : "";
  const command = e.command === null ? null : maskedText(e.command);

  const head = [
    ...headLines(e, command),
    ...(covers.some((c) => c.length > 0) || command !== e.command ? ["Values that look like secrets are covered."] : []),
  ].join("\n");

  let errors = "";
  if (live || (broke && output)) {
    const all = flat(live?.found ?? findProblems(output?.lines ?? [], { command: e.command, cwd: e.cwd }));
    const rows = all.slice(0, ERRORS_MAX).map((x) => ({ ...x, fresh: !!known && x.problem.kind === "error" && !known.has(errorKey(x)) })).map(({ file, problem: p, fresh }) => maskedText(`${shownPath(file.path, e.cwd)}:${p.line}${p.col ? `:${p.col}` : ""} ${p.message}`) + (p.kind === "warning" ? " (warning)" : fresh ? " (new)" : ""));
    if (all.length > rows.length) rows.push(`and ${all.length - rows.length} more`);
    if (rows.length) errors = `\n\nErrors it named:\n${rows.join("\n")}`;
  }

  const lead = "\n\nOutput (the end of it, the start is left out):\n";
  const before = `${head.slice(0, ASK_TEXT_LIMIT / 4)}${errors.slice(0, ASK_TEXT_LIMIT / 4)}`;
  const end = tail(shown.split("\n"), ASK_TEXT_LIMIT - before.length - lead.length);
  const after = !output ? "\n\nIts output is no longer in the terminal."
    : !shown ? "\n\nIt printed nothing."
    : `${end.cut || near?.cut || output.cut ? lead : "\n\nOutput:\n"}${end.lines.join("\n")}`;

  const ran = broke ? ranHere(e, session) : null, one = live?.found.total === 1;
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: live ? `The ${live.server ? "server" : "command"} that is running printed ${one ? "this error" : "these errors"}. Find out why and fix ${one ? "it" : "them"}.` : broke ? "Find out why this failed and fix it." : "Explain this output.",
      attachments: [{ kind: "terminal", title: clean(command ?? title, 80) || "Terminal", text: before + after, ...(ran ? { ran } : {}) }],
    },
  };
}
