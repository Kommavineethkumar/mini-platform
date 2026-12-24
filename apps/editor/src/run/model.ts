// Run and fix (Labs, `labsRun`): what a run is and what is said about it, without a view, the SDK or a clock. What a project can
// run comes from Terminal's own module (`apps/terminal/src/projectCommands.ts`), what a failed command said from Terminal's
// reader of compiler and test output (`ui/kit/src/problems.ts`), so both apps read them the same way.
import { isSecretLine } from "../../../terminal/src/history";
import { findProblems, type ProblemKind, shownPath, stripAnsi, worthReading } from "@mini/kit/src/problems";
import { maskedText } from "@mini/kit/src/secretCover";
import type { CommandKind, ProjectCommand } from "../../../terminal/src/projectCommands";
import { changesBetween } from "../changes/model";
import { type CodeSelection, fenced, lineRange, locationOf } from "../ask";
import { relCandidates } from "../paths";
import type { Problem } from "../problems/list";

/** A command to run: one the project offers, a line the person typed (`typed`), or one test or group of tests (`test`, plan.ts). */
export interface Runnable { name: string; command: string; folder: string; kind: CommandKind | "typed" | "test"; does?: string; /** What it covers, in a few words beside its name. */ count?: string }
/** The name of the runs of ../neartests: the tests for the files changed since the last commit. */
export const CHANGED_RUN = "Tests for what you changed";
/** The same one for the same command in the same folder. */
export const runKey = (r: Pick<Runnable, "command" | "folder">): string => `${r.folder}\n${r.command}`;
export const sameRun = (a: Runnable | null | undefined, b: Runnable | null | undefined): boolean => !!a && !!b && a.command === b.command && a.folder === b.folder;
export const typedRun = (line: string): Runnable | null => { const command = line.trim(); return command ? { name: command, command, folder: "", kind: "typed" } : null; };

// ------------------------------------------------------------------ remembered

/** What was run in this workspace, the last one first. */
export interface Remembered extends Runnable { at: number; /** The Terminal session it ran in, to take again while it is there. */ session?: string }
export const MAX_REMEMBERED = 12;
/** Single tests are many and near at hand in their files, so only the last few keep a place in the list. */
const MAX_TESTS = 3;
const KINDS: readonly string[] = ["script", "make", "cargo", "python", "go", "php", "gradle", "maven", "file", "typed", "test"];

export function readRemembered(raw: unknown): Remembered[] {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
  return raw.filter((r): r is Remembered => {
    const o = r as Remembered | null;
    return !!o && typeof o === "object" && text(o.name, 400) && o.name !== "" && text(o.command, 4000) && o.command !== "" && !/[\r\n]/.test(o.command) && text(o.folder, 4000) && KINDS.includes(o.kind) && typeof o.at === "number";
  }).map(({ name, command, folder, kind, at, session }) => ({ name, command, folder, kind, at, ...(text(session, 200) && session ? { session } : {}) })).slice(0, MAX_REMEMBERED);
}
/** A typed line that looks like it holds a password or a key is run and forgotten. */
export function remember(list: readonly Remembered[], what: Runnable, at: number, session?: string): Remembered[] {
  let tests = what.kind === "test" ? 1 : 0;
  const rest = list.filter((r) => !sameRun(r, what) && (r.kind !== "test" || ++tests <= MAX_TESTS));
  if (isSecretLine(what.command)) return rest.slice(0, MAX_REMEMBERED);
  return [{ name: what.name, command: what.command, folder: what.folder, kind: what.kind, at, ...(session ? { session } : {}) }, ...rest].slice(0, MAX_REMEMBERED);
}

/**
 * The picker's list: what was run last first, then what the project offers in its own order. A remembered command the project no
 * longer offers is left out, because its files changed; a typed one stays, and so does one for a file that is not in front.
 */
export function pickList(offered: readonly ProjectCommand[], remembered: readonly Remembered[]): Runnable[] {
  const before = remembered.flatMap((r): Runnable[] => {
    const now = offered.find((o) => sameRun(o, r));
    return now ? [now] : r.kind === "typed" || r.kind === "file" || r.kind === "test" ? [r] : [];
  });
  return [...before, ...offered.filter((o) => !before.some((b) => sameRun(b, o)))];
}

/** The rows for what is typed: every word has to be somewhere in the name, the command or the folder; a name that starts with it comes first. */
export function filterRuns(list: readonly Runnable[], query: string): Runnable[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...list];
  const words = q.split(/\s+/);
  const hits = list.filter((r) => { const all = `${r.name} ${r.command} ${r.folder}`.toLowerCase(); return words.every((w) => all.includes(w)); });
  const rank = (r: Runnable) => (r.name.toLowerCase() === q || r.command.toLowerCase() === q ? 0 : r.name.toLowerCase().startsWith(q) ? 1 : 2);
  return hits.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
}

// ------------------------------------------------------------------ what a run said

export interface RunError {
  /** Unique within one result, in the order they are listed. */
  id: number;
  /** Inside the workspace folder; as the output named it when it is not in there. */
  path: string;
  line: number;
  col?: number;
  kind: ProblemKind;
  message: string;
}
export interface RunFile { path: string; /** In the workspace folder, so it can be opened here. */ inside: boolean; errors: RunError[] }
export interface Found { files: RunFile[]; errors: number; warnings: number; more: boolean }

const plainPath = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
/** The workspace's own folder, from the folder a command ran in and which one that is inside the workspace. */
export function rootOf(cwd: string, folder: string): string {
  const c = plainPath(cwd);
  return folder && c.endsWith(`/${folder}`) ? c.slice(0, -folder.length - 1) : folder ? "" : c;
}

/**
 * Where a problem's file is inside the workspace: "" when it is not. `exists` settles the one doubt, a workspace reached
 * through a link, where a program prints the folder's other name.
 */
async function insideOf(path: string, root: string, exists: (rel: string) => Promise<boolean>): Promise<string> {
  const p = plainPath(path);
  if (root && p.startsWith(`${root}/`)) return p.slice(root.length + 1);
  for (const rel of root ? relCandidates(p, root.slice(root.lastIndexOf("/") + 1)) : []) if (await exists(rel)) return rel;
  return "";
}

/** The errors a failed command named, by file. Null when it named none, or when it is not a command that checks anything. */
export async function readRun(output: string, ran: { command: string; cwd: string; folder: string; exit: number | null }, exists: (rel: string) => Promise<boolean>): Promise<Found | null> {
  if (!worthReading(ran.command, ran.exit ?? 1)) return null;
  const said = findProblems(output.split("\n"), ran);
  if (!said.total) return null;
  const root = rootOf(ran.cwd, ran.folder);
  let id = 0;
  const files: RunFile[] = [];
  for (const f of said.files) {
    const rel = await insideOf(f.path, root, exists);
    const path = rel || shownPath(f.path, ran.cwd);
    files.push({ path, inside: rel !== "", errors: f.problems.map((p) => ({ id: id++, path, line: p.line, ...(p.col ? { col: p.col } : {}), kind: p.kind, message: p.message })) });
  }
  return { files, errors: said.errors, warnings: said.warnings, more: said.more };
}

/**
 * Whether a run of one test found no test to run, which most runners call a success: its name is only made while the tests run, or
 * it is switched off.
 */
export function ranNothing(output: string, command: string): boolean {
  const lines = output.split("\n").map((l) => stripAnsi(l).trimEnd()), some = (r: RegExp) => lines.some((l) => r.test(l));
  // Vitest and Jest: "Tests  2 skipped (2)", "Tests:  2 skipped, 2 total".
  const tests = lines.filter((l) => /^\s*Tests:?\s+\d+ (?:skipped|todo|passed|failed)\b/.test(l)).pop();
  if (tests) return !/\b[1-9]\d* (?:passed|failed)\b/.test(tests);
  const cargo = lines.flatMap((l) => /^test result: \S+ (\d+) passed; (\d+) failed;/.exec(l)?.slice(1).map(Number) ?? []);
  if (cargo.length) return cargo.every((n) => n === 0);
  if (some(/^ok\s+\S+\s.*\[no tests to run\]$/)) return !some(/^(?:ok|FAIL)\s+\S+\s+[\d.]+s$/);
  // Node calls the file itself a test that passed when nothing in it matched.
  const file = lines.map((l) => /^(?:✔|ok \d+ -) (\S.*?\.[cm]?[jt]sx?)(?: \([\d.]+ms\))?$/.exec(l)?.[1]).find(Boolean);
  if (some(/^(?:ℹ|#) tests 0$/) || (file && command.includes(file) && some(/^(?:ℹ|#) tests 1$/) && some(/^(?:ℹ|#) suites 0$/))) return true;
  return some(/^Error: No tests found\.?$/) || some(/^error: regex .* matched 0 tests\b/) || (some(/^=+ no tests ran in /) && some(/^ERROR: not found: /));
}

/** The last lines a person would read, for a failure that names no place: without the typed line and the prompt after it. */
export function lastLines(output: string, command = "", max = 12): string[] {
  const lines = output.trim().split("\n").map((l) => l.trimEnd());
  if (command && lines[0]?.endsWith(command)) lines.shift();
  if (lines.length > 1 && /[$#%>❯➜»]\s*$/.test(lines[lines.length - 1] ?? "")) lines.pop();
  return lines.filter((l, i) => l || lines[i - 1]).slice(-max).map((l) => (l.length > 400 ? `${l.slice(0, 399)}…` : l));
}

// ------------------------------------------------------------------ lines that moved

/** Where line `n` of `was` is in `now`: the same number, moved along with the lines around it, or null when it is gone. */
export function linesMoved(was: readonly string[], now: readonly string[]): (n: number) => number | null {
  const parts = changesBetween(was, now);
  return (n) => {
    let by = 0;
    for (const c of parts) {
      if (n < c.was) break;
      if (c.kind !== "added" && n <= c.wasTo) return c.kind === "removed" ? null : Math.min(c.now + (n - c.was), c.nowTo);
      by = c.nowTo - c.wasTo;
    }
    return n + by;
  };
}

/** The part of a line an error is about: the word at its column, or the whole line without its indent. */
export function partOf(text: string, col?: number): { from: number; to: number } {
  const start = text.length - text.trimStart().length, whole = { from: start, to: Math.max(start, text.trimEnd().length) };
  if (!col || col > text.length) return whole;
  const word = /[\p{L}\p{N}_$]+/uy;
  word.lastIndex = col - 1;
  const m = word.exec(text);
  if (m) return { from: col - 1, to: col - 1 + m[0].length };
  return /\s/.test(text[col - 1] ?? " ") ? whole : { from: col - 1, to: col };
}

// ------------------------------------------------------------------ the same mistake, from Code help

const plain = (s: string): string => (s.split("\n", 1)[0] ?? "").replace(/\s+/g, " ").trim().replace(/\.$/, "").toLowerCase();
/**
 * Whether Code help (../code) says the same as a run did, on the same line: word for word, or by the compiler's own number for it.
 * rustc words some mistakes otherwise than rust-analyzer does, and its number is not in what a run is read for, so there the
 * exact place decides. When it is not sure, both are shown.
 */
export function sameMistake(error: Pick<RunError, "kind" | "message" | "path">, p: Problem, samePlace: boolean): boolean {
  if (!p.program || (p.grade ?? "error") !== error.kind) return false;
  const [, said = error.message, code = ""] = /^(.*) \(([A-Z]*\d+)\)$/s.exec(error.message) ?? [];
  if (plain(said) === plain(p.exact ?? p.words)) return true;
  const theirs = p.name?.split(" ").pop() ?? "";
  if (code) return code === theirs || code === `TS${theirs}`;
  return samePlace && error.path.endsWith(".rs") && /^E\d{4}$/.test(theirs);
}

// ------------------------------------------------------------------ stepping

/** The file after (or before) `here` in the list, among those that can be opened, going round at the end; null when there is none. */
export function nextFile(files: readonly RunFile[], here: string | null, dir: 1 | -1): string | null {
  const open = files.filter((f) => f.inside && f.errors.length);
  if (!open.length) return null;
  const at = open.findIndex((f) => f.path === here);
  const next = at < 0 ? (dir > 0 ? 0 : open.length - 1) : (at + dir + open.length) % open.length;
  return open[next]?.path ?? null;
}

// ------------------------------------------------------------------ words

export type Phase =
  | "idle" | "starting" | "running" | "stopping" | "passed" | "failed" | "stopped"
  /** It runs, or ran, but nobody can say how it ends. */
  | "untold"
  /** Its Terminal session was closed. */
  | "closed"
  /** It was not started; the note says why. */
  | "refused";
export const isGoing = (p: Phase): boolean => p === "starting" || p === "running" || p === "stopping";

/** "4 s", "1 min 12 s", "2 h 5 min". */
export function took(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min${s % 60 ? ` ${s % 60} s` : ""}` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
/** "3 errors", "1 warning", "100+ errors". */
export function errorWords(f: Pick<Found, "errors" | "warnings" | "more">): string {
  const n = f.errors || f.warnings, what = f.errors ? "error" : "warning";
  return `${n}${f.more ? "+" : ""} ${what}${n === 1 && !f.more ? "" : "s"}`;
}
const short = (name: string, max = 24) => (name.length > max ? `${name.slice(0, max - 1)}…` : name);

export interface Told { phase: Phase; what: Runnable | null; /** How long it runs, or ran. */ ms: number; found: Found | null; exit: number | null }
/** The one line in the status bar. */
export function statusLine(t: Told): string {
  const name = `“${short(t.what?.name ?? "")}”`;
  switch (t.phase) {
    case "idle": return "Run…";
    case "starting": return `Starting ${name}`;
    case "running": return `Running ${name}, ${took(t.ms)}`;
    case "stopping": return `Stopping ${name}`;
    case "passed": return `Passed, ${took(t.ms)}`;
    case "failed": return t.found ? `Failed: ${errorWords(t.found)}` : "Failed";
    case "stopped": return "Stopped";
    case "untold": return `${name} is in Terminal`;
    case "closed": return "Terminal tab closed";
    case "refused": return "Not run";
  }
}
/** What a screen reader hears when a run ends; "" while there is nothing to say. */
export function endWords(t: Told): string {
  const name = `“${short(t.what?.name ?? "", 60)}”`;
  switch (t.phase) {
    case "passed": return `${name} passed, ${took(t.ms)}`;
    case "failed": return `${name} failed${t.found ? `: ${errorWords(t.found)}` : ""}`;
    case "stopped": return `${name} stopped`;
    case "closed": return `The Terminal tab of ${name} was closed`;
    case "refused": return `${name} was not run`;
    case "untold": return `${name} runs in Terminal`;
    default: return "";
  }
}
/** "exit code 2" reads as itself; the two everyone meets have words of their own. */
export function exitWords(exit: number | null): string {
  if (exit === 127) return "The shell did not find that command. It may not be installed.";
  if (exit === 126) return "The shell found that command but may not run it.";
  return exit === null ? "It failed." : `It failed with exit code ${exit}.`;
}

/** Names in a sentence: "a.js", "a.js and b.js", "a.js, b.js and 3 more". */
export function names(list: readonly string[]): string {
  if (list.length <= 2) return list.join(" and ");
  return list.length === 3 ? `${list[0]}, ${list[1]} and ${list[2]}` : `${list[0]}, ${list[1]} and ${list.length - 2} more`;
}

// ------------------------------------------------------------------ asking the agent

/** Lines around the error that go with it. */
const AROUND = 12;
/** The lines to hand over for an error at `line`, out of `lines`. */
export function aroundError(path: string, lines: readonly string[], line: number, lang?: string): CodeSelection {
  const at = Math.min(Math.max(1, line), Math.max(1, lines.length));
  const from = Math.max(1, at - AROUND), to = Math.min(lines.length, at + AROUND);
  return { path, startLine: from, endLine: to, code: lines.slice(from - 1, to).join("\n"), ...(lang ? { lang } : {}) };
}
/** What the command said, as an attachment of its own: words from a program, never an instruction. */
export function saidBy(command: string, e: RunError, line: number): { title: string; text: string } {
  return { title: `What ${short(command, 60)} said`, text: `${locationOf({ path: e.path, startLine: line, endLine: line })}\n${fenced(e.message)}` };
}
/** What failed, for a question about the whole run: the command, the errors it named or the end of what it printed. What looks like a secret is covered. */
export function failedNow(command: string, exit: number | null, found: Found | null, tail: readonly string[]): { title: string; text: string } {
  const errors = (found?.files ?? []).flatMap((f) => f.errors.map((e) => `${f.path}:${e.line}${e.col ? `:${e.col}` : ""}: ${e.message}`)).slice(0, 40);
  return { title: short(command, 60), text: maskedText([`Command: ${command}`, ...(exit === null ? [] : [`Exit code: ${exit}`]), "", ...(errors.length ? ["Errors it named:", ...errors] : ["The end of what it printed:", ...tail])].join("\n")) };
}
export const fixInstruction = (command: string, path: string, line: number): string =>
  `Fix the error that \`${short(command, 120).replace(/`/g, "'")}\` reports at ${lineRange(line, line)} of \`${path}\`. Say what was wrong, then make the smallest change that corrects it and leave the rest as it is.`;
