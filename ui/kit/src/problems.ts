// Reads what a failed command printed for problems that name a place: a file, a line, sometimes a column, and what is wrong there.
// For Terminal's "Errors you can open" and "Errors from your last run", the Editor's Run and fix, and the places in pasted text
// (./places.ts); import it by its path, not from the kit's index. Pure: no DOM, no SDK. It runs on this device and its result is
// kept in memory only.
//
// A wrong row is worse than a missing one, so each format is matched whole (its own words, not just "file:number"), a relative
// path is dropped when the folder it belongs to is not known, and code the person did not write (packages, the system) is left out.
import { resolvePath } from "./resolvePath";

export type ProblemKind = "error" | "warning";
export interface Problem { kind: ProblemKind; message: string; line: number; col?: number }
export interface FileProblems {
  /** As the output names it. */
  name: string;
  /** Absolute. */
  path: string;
  problems: Problem[];
}
export interface Found {
  /** Files with errors first, each file's errors before its warnings. */
  files: FileProblems[];
  errors: number;
  warnings: number;
  total: number;
  /** There were more than `PROBLEM_LIMIT`. */
  more: boolean;
}

export const PROBLEM_LIMIT = 100;
const MESSAGE_LIMIT = 500;
/** Of a line only this much is read: a longer one is a bundle or a data file, and some patterns below take too long on it. */
const LINE_LIMIT = 4000;

// ------------------------------------------------------------------ which commands

/** Programs that show or search text, or that are a place of their own: a `file:line` in their output is not a problem here. */
const NOT_CHECKS = new Set([
  "grep", "egrep", "fgrep", "rg", "ag", "ack", "cat", "bat", "less", "more", "tail", "head", "echo", "printf", "sed", "awk", "find", "fd", "ls", "diff", "man", "history",
  "vi", "vim", "nvim", "nano", "emacs", "ssh", "mosh", "telnet", "docker", "podman", "kubectl", "tmux", "screen", "curl", "wget", "journalctl",
  "claude", "codex", "gemini", "aider", "opencode", "cursor-agent",
]);
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "pwsh"]);
const GIT_READS = new Set(["grep", "diff", "log", "show", "blame"]);

/** Whether a finished command's output is worth reading for errors: it failed by itself, and it is not one that only shows text. */
export function worthReading(command: string | null, exit: number | null): boolean {
  // 130 and 143: the person (or something else) stopped it. What a dev server said an hour ago is not news.
  if (exit === null || exit === 0 || exit === 130 || exit === 143) return false;
  if (command === null) return true;
  const words = command.trim().split(/\s+/);
  while (words.length && (/^[A-Za-z_]\w*=/.test(words[0] ?? "") || /^(?:sudo|time|command|exec|nohup|env)$/.test(words[0] ?? ""))) words.shift();
  const name = (words[0] ?? "").replace(/^.*\//, "");
  if (NOT_CHECKS.has(name)) return false;
  if (SHELLS.has(name) && !words.slice(1).some((w) => !w.startsWith("-") || w === "-c")) return false;
  return !(name === "git" && GIT_READS.has(words[1] ?? ""));
}

// ------------------------------------------------------------------ which folder

const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, "$2");
const DIR = String.raw`("[^"$\`]+"|'[^']+'|[^\s;&|$\`"']+)`;
const CD_FIRST = new RegExp(String.raw`^\(?\s*cd\s+${DIR}\s*(?:&&|;)`);
const PREFIX_FLAG = new RegExp(String.raw`^npm\b.*?\s--prefix[=\s]${DIR}`);
/** Runs somewhere else than here, and does not say where on the line. */
const ELSEWHERE = /^(?:npm|yarn|bun|pnpm)\b.*\s(?:-ws?|--workspaces?|workspaces?|--filter|-F|-r|--recursive|--cwd|-C|--dir)(?:[=\s]|$)/;

/** The folder a command's relative paths belong to, or null when the line does not tell (then only absolute paths are used). */
export function workFolder(command: string | null, cwd: string): string | null {
  if (!cwd || command === null) return null; // not told what ran: it may have started with a cd, or run on another computer
  let line = command.trim(), folder = cwd;
  const enter = (raw: string | undefined) => { const dir = unquote(raw ?? ""); if (!dir || dir.startsWith("~") || dir.startsWith("-")) return false; folder = resolvePath(dir, folder); return true; };
  for (let m = CD_FIRST.exec(line); m; m = CD_FIRST.exec(line)) { if (!enter(m[1])) return null; line = line.slice(m[0].length).trim(); }
  if (/^\(?\s*(?:cd|pushd)\b/.test(line)) return null; // into a folder the line does not spell out
  const prefix = PREFIX_FLAG.exec(line);
  if (prefix) return enter(prefix[1]) ? folder : null;
  return ELSEWHERE.test(line) ? null : folder;
}

/** Cargo names files from the workspace's root: from `/w/crates/x`, `crates/x/src/a.rs` is `/w/crates/x/src/a.rs`. */
export function fromRoot(path: string, folder: string): string {
  if (path.startsWith("/")) return folder;
  const parts = path.split("/"), here = folder.split("/");
  for (let n = Math.min(parts.length - 1, here.length - 1); n > 0; n--) {
    if (here.slice(-n).join("/") === parts.slice(0, n).join("/")) return here.slice(0, -n).join("/") || "/";
  }
  return folder;
}

// ------------------------------------------------------------------ the formats

const ESC = String.fromCharCode(27), BEL = String.fromCharCode(7);
const ANSI = new RegExp(`${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`, "g");
export const stripAnsi = (s: string) => (s.includes(ESC) ? s.replace(ANSI, "") : s);

/** A path with an extension; spaces are allowed because the words around it are checked too. */
const P = String.raw`([^\s:|"'<>][^:|"<>]*?\.[A-Za-z]\w{0,9})`;
/** ... and one without spaces, for formats with less around them. */
const Q = String.raw`((?:[^\s:|"'<>()]*\/)?[^\s:|"'<>()\/]+\.[A-Za-z]\w{0,9})`;
const re = (s: string) => new RegExp(s);

const TSC = re(String.raw`^${P}\((\d+),(\d+)\): (error|warning) ([A-Z]+\d+): (.+)$`);
const TSC_PRETTY = re(String.raw`^${P}:(\d+):(\d+) - (error|warning) ([A-Z]+\d+): (.+)$`);
const GCC = re(String.raw`^${Q}:(\d+):(?:(\d+):)? (?:fatal )?(error|warning): (.+)$`);
const LINT_CODE = re(String.raw`^${Q}:(\d+):(\d+): ([A-Z]{1,4}\d{2,4} .+)$`);
const GO = re(String.raw`^(?:vet: )?((?:[^\s:|"'<>()]*\/)?[^\s:|"'<>()\/]+\.go):(\d+):(\d+): (.+)$`);
const MAKE = /^([^\s:]*[Mm]akefile|[^\s:]+\.mk):(\d+): (\*\*\* .+)$/;
const ESLINT_FILE = re(`^${P}$`);
const ESLINT_ROW = /^\s+(\d+):(\d+)\s+(error|warning)\s+(\S.*?)(?:\s{2,}(\S+))?$/;
const RUST_SAYS = /^(error|warning)(?:\[E\d+\])?: (.+)$/;
const RUST_AT = re(String.raw`^\s*--> ${P}:(\d+):(\d+)$`);
const RUST_PANIC = re(String.raw`^thread '.*' (?:\(\d+\) )?panicked at ${P}:(\d+):(\d+):$`);
const ESBUILD_SAYS = /^\S \[(ERROR|WARNING)\] (.+)$/;
const ESBUILD_AT = re(String.raw`^\s{4}${P}:(\d+):(\d+):$`);
const PY_FRAME = /^\s+File "([^"<>]+)", line (\d+)(?:, in .+)?$/;
const PY_SAYS = /^[A-Za-z_][\w.]*(?:: .*)?$/;
const PYTEST_SAYS = /^E\s{2,}(\S.*)$/;
const PYTEST_AT = re(String.raw`^((?:[^\s:]*\/)?[^\s:\/]+\.py):(\d+): [A-Za-z_][\w.]*$`);
const JS_SAYS = /^\s*(?:Uncaught |\[)?([A-Za-z]*Error)(?: \[\w+\])?: (.+)$/;
const JEST_NAME = /^\s+● (?!Console\b)(.+)$/;
const VITEST_AT = re(String.raw`^\s*❯ (?:[^\s:]+ )?${Q}:(\d+):(\d+)$`);
const JS_FRAME = /^\s+at (?:async )?(?:.*\()?(?:file:\/\/)?([^\s():]+\.[A-Za-z]\w{0,9}):(\d+):(\d+)\)?$/;
const JS_ANY_FRAME = /^\s+at \S/;
/** Node names the place of a syntax error on a line of its own, above the source line, a caret and the error. */
const NODE_AT = /^(?:file:\/\/)?(\/[^:]+\.[cm]?[jt]sx?):(\d+)$/;
const CARET = /^(\s*)\^+\s*$/;

export const PNPM_IN = /^> \S+@\S* \S+ (\/.+)$/;
/** npm's own words before a script ("> @shop/cart@0.1.0 test"), and after one that failed, where it had run it. */
const NPM_IN = /^> \S+@\S* \S+$/, NPM_AT = /^npm (?:error|ERR!) (?:path|location) (\/.+)$/;
const PNPM_ROW = /^([\w@.-]+(?:\/[\w@.-]+)*) [\w:.-]+: (.*)$/;
export const MAKE_IN = /^make(?:\[\d+\])?: (Entering|Leaving) directory [`'"](.+)['"]$/;

/** Packages, a language's own files and the system: code the person did not write. */
export const NOT_YOURS = /(?:^|\/)(?:node_modules|site-packages|dist-packages)\/|\/\.cargo\/registry\/|^\/rustc\/|^\/(?:usr|System|Library|nix\/store)\/|\/lib\/python\d/;
/** A message that names a place is only waited for this many lines. */
const PATIENCE = 60;

/** The folder each of npm's scripts ran in, by the line that starts it: npm says it itself once one failed, also from a folder further down or for a package named on the line. */
function npmFolders(lines: readonly string[]): ReadonlyMap<number, string> {
  const out = new Map<number, string>();
  let from = -1;
  for (const [n, raw] of lines.entries()) {
    if (!/^(?:\S*> |\S*npm)/.test(raw)) continue; // both begin a line; a colour may stand before them
    const l = stripAnsi(raw.slice(0, LINE_LIMIT)).trimEnd();
    if (NPM_IN.test(l)) from = n;
    else if (from >= 0) on(NPM_AT, l, ([, dir]) => { if (dir) out.set(from, dir); from = -1; });
  }
  return out;
}

/** Run `use` with the groups of a match ("" for one that is not there); whether it matched. */
const on = (r: RegExp, line: string, use: (groups: string[]) => void): boolean => {
  const m = r.exec(line);
  if (m) use(Array.from(m, (g) => g ?? ""));
  return m !== null;
};
const coded = (message: string, code: string) => (code ? `${message} (${code})` : message);

/** One place as it is read, also one that was there before. `trace`: it is where a running program's error came from (a stack), not what a tool found in the text. */
export interface Heard { name: string; path: string; problem: Problem; trace: boolean }
/** For a program that keeps running (serverErrors.ts in Terminal): its lines come a few at a time, and each place is told as it is read. */
export interface Live {
  hear(h: Heard): void;
  /** What servers and bundlers print besides (problemsLive.ts). Whether the line was theirs. */
  also(add: AddProblem): (line: string, at: string | null) => boolean;
}
/** `base`: the folder a relative path belongs to, null when that is not known. */
export type AddProblem = (base: string | null, name: string, line: string, col: string, kind: ProblemKind, message: string, trace?: boolean) => void;

export function findProblems(lines: readonly string[], ctx: { command: string | null; cwd: string }): Found {
  const r = problemReader(ctx, ctx.command === null ? new Map<number, string>() : npmFolders(lines));
  for (const [n, raw] of lines.entries()) r.read(raw, n);
  return r.found();
}

/** Reads line after line; what one says may be about the ones before it. */
export function problemReader(ctx: { command: string | null; cwd: string }, npm: ReadonlyMap<number, string>, live?: Live) {
  const home = workFolder(ctx.command, ctx.cwd);
  const recursive = /\bpnpm\b/.test(ctx.command ?? "") && !!ctx.cwd;
  const files = new Map<string, FileProblems>();
  const seen = new Set<string>();
  let total = 0, more = false;

  let stack = false;
  const add: AddProblem = (base, name, line, col, kind, message, trace = stack) => {
    const at = Number(line), column = Number(col);
    if (!Number.isSafeInteger(at) || at < 1 || name.length > 400 || / {2}/.test(name) || NOT_YOURS.test(name)) return;
    if (!name.startsWith("/") && base === null) return;
    const path = resolvePath(name, base ?? "/");
    const text = message.trim().slice(0, MESSAGE_LIMIT);
    const problem: Problem = { kind, message: text, line: at, ...(Number.isSafeInteger(column) && column > 0 ? { col: column } : {}) };
    if (live) { live.hear({ name, path, problem, trace }); return; }
    const key = `${path}\n${at}\n${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (total >= PROBLEM_LIMIT) { more = true; return; }
    total++;
    const f = files.get(path) ?? { name, path, problems: [] };
    files.set(path, f);
    f.problems.push(problem);
  };

  // ---- where relative paths belong now
  let folder = home;
  const made: (string | null)[] = [];
  const moves = (l: string) =>
    on(MAKE_IN, l, ([, way, dir]) => { if (way === "Entering") { made.push(folder); folder = dir ?? folder; } else folder = made.pop() ?? home; })
    || on(PNPM_IN, l, ([, dir]) => { folder = dir ?? folder; });

  // ---- one line says it all
  const single = (l: string, at: string | null) =>
    on(TSC, l, ([, f = "", n = "", c = "", k, code = "", says = ""]) => add(at, f, n, c, kindOf(k), coded(says.replace(/ \[\/[^\]]+\]$/, ""), code)))
    || on(TSC_PRETTY, l, ([, f = "", n = "", c = "", k, code = "", says = ""]) => add(at, f, n, c, kindOf(k), coded(says, code)))
    || on(GCC, l, ([, f = "", n = "", c = "", k, says = ""]) => add(at, f, n, c, kindOf(k), says))
    || on(LINT_CODE, l, ([, f = "", n = "", c = "", says = ""]) => add(at, f, n, c, "error", says))
    || on(GO, l, ([, f = "", n = "", c = "", says = ""]) => add(at, f, n, c, "error", says))
    || on(MAKE, l, ([, f = "", n = "", says = ""]) => add(at, f, n, "", "error", says.replace(/^\*+ /, "")));

  // ---- the file first, then its rows (eslint)
  let header: string | null = null;
  const under = (l: string, at: string | null) => {
    const file = header;
    if (file !== null && on(ESLINT_ROW, l, ([, n = "", c = "", k, says = "", rule = ""]) => add(at, file, n, c, kindOf(k), coded(says, rule)))) return true;
    header = ESLINT_FILE.exec(l)?.[1] ?? null;
    return false;
  };

  // ---- the message first, then the place (rustc, esbuild), or the place and then the message (a Rust panic)
  type Says = { kind: ProblemKind; message: string };
  let rust: Says | null = null, bundler: Says | null = null;
  let panic: ((message: string) => void) | null = null;
  const inRepo = (at: string | null, f: string) => (at === null ? null : fromRoot(f, at));
  const placed = (l: string, at: string | null) => {
    if (panic) { panic(l.trim() || "Panicked"); panic = null; return true; }
    if (!l) rust = null;
    const r = rust, b = bundler;
    return on(RUST_SAYS, l, ([, k, says = ""]) => { rust = { kind: kindOf(k), message: says }; })
      || (r !== null && on(RUST_AT, l, ([, f = "", n = "", c = ""]) => { add(inRepo(at, f), f, n, c, r.kind, r.message); rust = null; }))
      || on(RUST_PANIC, l, ([, f = "", n = "", c = ""]) => { panic = (says) => add(inRepo(at, f), f, n, c, "error", says, true); })
      || on(ESBUILD_SAYS, l, ([, k, says = ""]) => { bundler = { kind: k === "WARNING" ? "warning" : "error", message: says }; })
      || (b !== null && on(ESBUILD_AT, l, ([, f = "", n = "", c = ""]) => { add(at, f, n, c, b.kind, b.message); bundler = null; }));
  };

  // ---- Python: the last frame that is the person's own, and the line that says what happened; pytest's own summary lines
  let inTrace = false, frame: { file: string; line: string } | null = null;
  let asserted: string | null = null;
  const python = (l: string, at: string | null) => {
    if (on(PY_FRAME, l, ([, f = "", n = ""]) => { inTrace = true; if (!NOT_YOURS.test(f)) frame = { file: f, line: n }; })) return true;
    if (inTrace) {
      if (!l || /^\s/.test(l)) return true;
      const last = frame;
      inTrace = false; frame = null;
      if (last && PY_SAYS.test(l) && !l.startsWith("KeyboardInterrupt")) add(at, last.file, last.line, "", "error", l);
      return true;
    }
    const said = asserted;
    return on(PYTEST_SAYS, l, ([, says = ""]) => { asserted ??= says; })
      || on(PYTEST_AT, l, ([, f = "", n = ""]) => { if (said !== null) add(at, f, n, "", "error", said); asserted = null; });
  };

  // ---- JavaScript: an error, then the first line of its stack that is the person's own (node, jest, vitest)
  type Js = { message: string; age: number; named?: boolean; /** It ends in a colon: the values may be on the next line. */ colon?: boolean };
  let js: Js | null = null;
  let threw: { file: string; line: string; col: string; age: number } | null = null;
  const script = (l: string, at: string | null) => {
    if (on(NODE_AT, l, ([, f = "", n = ""]) => { threw = { file: f, line: n, col: "", age: 0 }; })) return;
    const place = threw as { file: string; line: string; col: string; age: number } | null;
    if (place) {
      if (on(CARET, l, ([, gap = ""]) => { place.col = String(gap.length + 1); })) return;
      // Its stack is Node's own, so the place above it is the only one. Any other error is found by its stack.
      if (/^SyntaxError\b/.test(l) && on(JS_SAYS, l, ([, name = "", says = ""]) => { add(at, place.file, place.line, place.col, "error", `${name}: ${says}`); })) { threw = js = null; return; }
      if (++place.age > 6) threw = null;
    }
    if (on(JS_SAYS, l, ([, name = "", says = ""]) => { const text = says.replace(/\]$/, ""); js = { message: `${name}: ${text.replace(/(?:\. Input)?:$/, "")}`, age: 0, colon: text.endsWith(":") }; })) return;
    if (on(JEST_NAME, l, ([, test = ""]) => { js = { message: test, age: 0, named: true }; })) return;
    const now = js as Js | null;
    if (!now) return;
    // Node's assert: "Expected values to be strictly equal:", an empty line, "3 !== 4".
    if (now.colon && l) { now.colon = false; if (/^\s*\S.* !== \S/.test(l) && l.length < 200) { now.message += `: ${l.trim()}`; return; } }
    const frameAt = ([, f = "", n = "", c = ""]: string[]) => { if (!NOT_YOURS.test(f)) { add(at, f, n, c, "error", now.message); js = null; } };
    if (on(VITEST_AT, l, frameAt) || on(JS_FRAME, l, frameAt)) return;
    // Under a failed jest test, the first line says more than the test's name.
    if (now.named && l && !JS_ANY_FRAME.test(l)) js = { message: l.trim(), age: 0 };
    else if (++now.age > PATIENCE) js = null;
  };

  const also = live?.also(add);
  const read = (raw: string, n: number): void => {
    let l = stripAnsi(raw.slice(0, LINE_LIMIT)).trimEnd();
    if (npm.size && NPM_IN.test(l)) folder = npm.get(n) ?? home;
    if (moves(l)) return;
    let at = folder;
    // pnpm across packages: each line starts with the package's folder and the script's name.
    if (recursive) on(PNPM_ROW, l, ([, dir = "", rest = ""]) => { if (dir.includes("/")) { at = resolvePath(dir, ctx.cwd); l = rest; } });
    stack = false;
    if (also?.(l, at) || placed(l, at) || single(l, at) || under(l, at)) return;
    stack = true;
    if (!python(l, at)) script(l, at);
  };

  const found = (): Found => groupFound([...files.values()], total, more);
  return { read, found };
}

/** Files with errors first, and what they come to. */
export function groupFound(list: FileProblems[], total: number, more: boolean): Found {
  for (const f of list) f.problems.sort((a, b) => rank(a) - rank(b) || a.line - b.line || (a.col ?? 0) - (b.col ?? 0));
  const first = (f: FileProblems) => (f.problems.some((p) => p.kind === "error") ? 0 : 1);
  list.sort((a, b) => first(a) - first(b));
  const errors = list.reduce((n, f) => n + f.problems.filter((p) => p.kind === "error").length, 0);
  return { files: list, errors, warnings: total - errors, total, more };
}

const kindOf = (w: string | undefined): ProblemKind => (w === "warning" ? "warning" : "error");
const rank = (p: Problem) => (p.kind === "error" ? 0 : 1);

// ------------------------------------------------------------------ words

/** "3 errors", "1 warning", "100+ errors": errors when there are any. */
export function countWords(f: Pick<Found, "errors" | "warnings" | "more">): string {
  const n = f.errors || f.warnings, what = f.errors ? "error" : "warning";
  return `${n}${f.more ? "+" : ""} ${what}${n === 1 && !f.more ? "" : "s"}`;
}

/** Every problem in the order it is listed, with its file. */
export const flat = (f: Found): { file: FileProblems; problem: Problem }[] => f.files.flatMap((file) => file.problems.map((problem) => ({ file, problem })));

/** A file's path as it reads from the command's folder. */
export function shownPath(path: string, cwd: string): string {
  const base = `${cwd.replace(/\/+$/, "")}/`;
  return cwd && path.startsWith(base) ? path.slice(base.length) : path;
}
