// Reads what a test runner printed: which tests failed, where, and the first line of why; and the command that runs only those again.
// Beside ./problems.ts (one reader of tool output) and for the same places: Terminal's line after a failure, and through
// `coding.lastrun` the marks at the Editor's tests. Import it by its path. Pure: no DOM, no SDK; kept in memory only.
//
// It says what the output says and no more. A test whose file or line is not printed has none here. The end of a runner's own
// summary gives the counts, so a window that lost its beginning lists fewer tests than it counts, and that shows (`missing`).
import { fromRoot, NOT_YOURS, PNPM_IN, stripAnsi, workFolder } from "./problems";
import type { Quote } from "./projectScripts";
import { resolvePath } from "./resolvePath";

export type TestRunner = "vitest" | "jest" | "node" | "pytest" | "cargo" | "go";
export interface FailedTest {
  /** The groups around it and its own name; for a file that could not start, the file as printed. */
  titles: string[];
  /** "file": the whole file did not run (it does not load, a missing import). */
  kind: "test" | "file";
  /** As printed; null when the output does not say. */
  file: string | null;
  /** Absolute, when the folder it belongs to is known. */
  path: string | null;
  line?: number;
  col?: number;
  why: string | null;
  /** Go: the package it is in. */
  pkg?: string;
}
export interface TestRunFound {
  runner: TestRunner;
  tests: FailedTest[];
  /** What the runner itself counted. */
  failed: number;
  passed: number;
  /** Files that did not run. */
  files: number;
  /** It counted more than are listed: the beginning of the output is gone, or it did not name them. */
  missing: boolean;
  /** Files of which every test ran, none left out: a test in one that is not listed as failed has passed. */
  whole: string[];
}

export const TESTS_LIMIT = 200;
const WHY_LIMIT = 300, LINE_LIMIT = 4000;
const cut = (s: string) => s.trim().slice(0, WHY_LIMIT);
const num = (s: string | undefined) => Number(s ?? 0) || 0;

interface Reading { base: string | null; lines: string[] }
const place = (base: string | null, file: string): string | null => (file.startsWith("/") ? file : base === null || !file ? null : resolvePath(file, base));
const same = (a: string, b: string) => a === b || (a.startsWith("/") && b !== "" && a.endsWith(`/${b.replace(/^\.\//, "")}`));

/** The failed tests of a finished run, or null when these lines are no test run with a failure that is known by name. */
export function findTests(raw: readonly string[], ctx: { command: string | null; cwd: string }): TestRunFound | null {
  const lines = raw.map((l) => stripAnsi(l.slice(0, LINE_LIMIT)).trimEnd());
  let base = workFolder(ctx.command, ctx.cwd);
  for (const l of lines) { const m = PNPM_IN.exec(l); if (m?.[1]) base = m[1]; }
  // Two runners in one go: which of them a command would have to name is not known.
  const all = [vitest, jest, node, pytest, cargo, go].flatMap((read) => read({ base, lines }) ?? []).filter((r) => r.tests.length);
  const found = all.length === 1 ? all[0] : undefined;
  if (!found) return null;
  const dir = found.runner === "go" ? goFolder(ctx.command, ctx.cwd) : null;
  if (dir !== null) for (const t of found.tests) if (t.file && t.path === null) t.path = resolvePath(t.file, dir);
  const seen = new Set<string>();
  const tests = found.tests.filter((t) => { const key = JSON.stringify([t.pkg, t.file, t.titles]); return !seen.has(key) && seen.add(key); });
  const named = tests.filter((t) => t.kind === "test").length;
  const failed = Math.max(found.failed, named), files = Math.max(found.files, tests.length - named), more = tests.length > TESTS_LIMIT;
  const missing = more || failed > named || files > tests.length - named;
  return { ...found, tests: tests.slice(0, TESTS_LIMIT), failed, files, missing, whole: missing ? [] : found.whole };
}

/** How many tests passed in a run without a failure, by the runner's own last count; null when it did not say. */
export function passedCount(raw: readonly string[]): number | null {
  const lines = raw.map((l) => stripAnsi(l.slice(0, LINE_LIMIT)).trimEnd());
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i] ?? "";
    const m = /^\s+Tests\s+(\d+) passed\b/.exec(l) ?? /^Tests:\s.*?(\d+) passed, \d+ total$/.exec(l) ?? /^(?:ℹ|#) pass (\d+)$/.exec(l) ?? /^=+ (\d+) passed\b.* in [\d.]+s.*=+$/.exec(l) ?? /^(\d+) passed\b.* in [\d.]+s/.exec(l);
    if (m) return num(m[1]);
    if (/^test result: ok\. \d+ passed;/.test(l)) return lines.reduce((n, x) => n + num(/^test result: ok\. (\d+) passed;/.exec(x)?.[1]), 0);
  }
  return null;
}

// ------------------------------------------------------------------ the runners

type Read = Omit<TestRunFound, "missing">;

function vitest({ lines, base }: Reading): Read | null {
  const root = lines.map((l) => /^\s*(?:RUN|DEV)\s+v\d\S* (\/.+)$/.exec(l)?.[1]).find(Boolean) ?? base;
  if (!lines.some((l) => /^\s*Test Files\s+\d/.test(l))) return null;
  const tests: FailedTest[] = [], whole: string[] = [];
  let open: FailedTest[] = [], failed = 0, passed = 0;
  for (const l of lines) {
    const head = /^\s*FAIL\s+(?:\|[^|]+\|\s+)?(\S.*)$/.exec(l);
    if (head?.[1]) {
      // Several failures with the same reason stand above it together.
      if (open.some((t) => t.why !== null)) open = [];
      const suite = /^(\S.*?) \[ (.+) \]$/.exec(head[1]), [file = "", ...titles] = head[1].split(" > ");
      const it: FailedTest = suite?.[2] ? { titles: [suite[2]], kind: "file", file: suite[2], path: place(root, suite[2]), why: null } : { titles, kind: "test", file, path: place(root, file), why: null };
      if (it.kind === "file" || titles.length) { open.push(it); tests.push(it); }
      continue;
    }
    const at = /^\s*❯ (?:.*? )?([^\s:]+\.\w+):(\d+):(\d+)$/.exec(l);
    if (at?.[1]) { for (const t of open) if (t.line === undefined && t.file !== null && same(at[1], t.file)) { t.line = num(at[2]); t.col = num(at[3]); } continue; }
    if (/^\s*⎯+/.test(l)) { open = []; }
    const done = /^\s*[✓✔] (?:\|[^|]+\| )?(\S.*?) \((\d+) tests?\)(?: |$)/.exec(l) ?? /^\s*❯ (?:\|[^|]+\| )?(\S.*?) \((\d+) tests? \| \d+ failed\)(?: |$)/.exec(l);
    if (done?.[1]) { const p = place(root, done[1]); if (p) whole.push(p); }
    const sum = /^\s+Tests\s+(.+)$/.exec(l), sums = /^\s*Test Files\s+(.+)$/.exec(l);
    if (sum?.[1]) { failed = num(/(\d+) failed/.exec(sum[1])?.[1]); passed = num(/(\d+) passed/.exec(sum[1])?.[1]); }
    if (l && !sum && !sums) for (const t of open) t.why ??= cut(l);
  }
  return { runner: "vitest", tests, failed, passed, files: tests.filter((t) => t.kind === "file").length, whole };
}

function jest({ lines, base }: Reading): Read | null {
  if (!lines.some((l) => /^Test Suites:\s+.*\d+ total$/.test(l))) return null;
  const tests: FailedTest[] = [], ran: string[] = [];
  let file: string | null = null, now: FailedTest | null = null, failed = 0, passed = 0, left = 0;
  for (const l of lines) {
    const head = /^\s*(PASS|FAIL)\s+(\S.*?)(?: \([\d.]+ m?s\))?$/.exec(l);
    if (head?.[2]) { file = head[2]; now = null; const p = place(base, file); if (p) ran.push(p); continue; }
    const name = /^ {2}● (?!Console$)(.+)$/.exec(l);
    if (name?.[1]) {
      now = null;
      if (file === null) continue; // its file scrolled away
      const broken = name[1] === "Test suite failed to run";
      now = { titles: broken ? [file] : name[1].split(" › "), kind: broken ? "file" : "test", file, path: place(base, file), why: null };
      tests.push(now);
      continue;
    }
    const sum = /^Tests:\s+(.+)$/.exec(l);
    if (sum?.[1]) { now = null; failed = num(/(\d+) failed/.exec(sum[1])?.[1]); passed = num(/(\d+) passed/.exec(sum[1])?.[1]); left = num(/(\d+) skipped/.exec(sum[1])?.[1]) + num(/(\d+) todo/.exec(sum[1])?.[1]); }
    if (/^(?:Test Suites:|Summary of all failing tests)/.test(l)) now = null;
    if (!now) continue;
    const at = /^\s+at (?:.*\()?([^\s():]+\.\w+):(\d+):(\d+)\)?$/.exec(l);
    if (at?.[1]) { if (now.line === undefined && now.file !== null && resolvePath(at[1], "/") === resolvePath(now.file, "/")) { now.line = num(at[2]); now.col = num(at[3]); } }
    else if (l) {
      // "expect(received).toBe(expected)" says less than the two values under it.
      const value = /^\s+(?:Expected|Received)\b.*: .+$/.test(l);
      if (now.why === null || (value && now.why.startsWith("expect("))) now.why = cut(l);
      else if (value && /^Expected\b/.test(now.why) && !/, Received\b/.test(now.why)) now.why = cut(`${now.why}, ${l.trim()}`);
    }
  }
  const files = tests.filter((t) => t.kind === "file").length;
  return { runner: "jest", tests, failed, passed, files, whole: left || files ? [] : ran };
}

/** `node --test` as a terminal shows it (its "spec" reporter): a tree of names, then each failure with its place and its stack. */
function node({ lines, base }: Reading): Read | null {
  const from = lines.findIndex((l) => /^✖ failing tests:$/.test(l));
  if (from < 0) return null;
  const told = (i: number) => /^( *)✖ (.+?) \([\d.]+m?s\)$/.exec(lines[i] ?? "");
  // The tree, for the groups around each failed test: a group is opened by its own "▶" line and closed by a line with its name.
  const open: string[] = [], tree: string[][] = [];
  for (let i = 0; i < from; i++) {
    const group = /^( *)▶ (.+)$/.exec(lines[i] ?? ""), bad = told(i);
    if (group) { open.length = (group[1] ?? "").length / 2; open.push(group[2] ?? ""); continue; }
    if (!bad) continue;
    const depth = (bad[1] ?? "").length / 2;
    if (open.length > depth && open[depth] === bad[2]) open.length = depth;
    else { open.length = Math.min(open.length, depth); tree.push([...open, bad[2] ?? ""]); }
  }
  const tests: FailedTest[] = [];
  let now: FailedTest | null = null, stack = false;
  for (let i = from + 1; i < lines.length; i++) {
    const l = lines[i] ?? "", at = /^test at (.+):(\d+):(\d+)$/.exec(l);
    if (at?.[1]) {
      const name = told(i + 1)?.[2] ?? "", k = tree.findIndex((t) => t.at(-1) === name), titles = (k >= 0 && tree.splice(k, 1)[0]) || [name];
      if (!name) { now = null; continue; }
      const broken = same(name, at[1]) || name === at[1];
      if (broken && !/\.\w+$/.test(at[1])) { now = null; continue; } // a folder it was given by name is not a file of tests
      now = { titles: broken ? [at[1]] : titles, kind: broken ? "file" : "test", file: at[1], path: place(base, at[1]), ...(broken ? {} : { line: num(at[2]), col: num(at[3]) }), why: null };
      tests.push(now); stack = false; i++;
      continue;
    }
    if (!now) continue;
    const frame = /^\s+at (?:.*\()?(?:file:\/\/)?(\/[^():]+):(\d+):(\d+)\)?(?: \{)?$/.exec(l);
    if (frame?.[1]) {
      if (!stack && now.file !== null && same(frame[1], now.file)) { now.path = frame[1]; now.line = num(frame[2]); now.col = num(frame[3]); stack = true; }
    } else if (l.trim() && now.why === null) { if (l.trim() !== "'test failed'") now.why = cut(l); } // all it says of a file that did not start
    else if (now.why?.endsWith(":") && /^\s*\S.* !== \S/.test(l)) now.why = cut(`${now.why} ${l.trim()}`);
  }
  const count = (what: string) => lines.reduce((n, l) => { const m = new RegExp(`^ℹ ${what} (\\d+)$`).exec(l); return m ? num(m[1]) : n; }, 0);
  const files = tests.filter((t) => t.kind === "file").length;
  return { runner: "node", tests, failed: count("fail") - files, passed: count("pass"), files, whole: [] };
}

function pytest({ lines, base }: Reading): Read | null {
  if (!lines.some((l) => /^=+ short test summary info =+$/.test(l))) return null;
  const tests: FailedTest[] = [], whole: string[] = [], places = new Map<string, { file: string; line: number }[]>();
  let section: string | null = null, failed = 0, passed = 0;
  for (const l of lines) {
    const head = /^_{2,} (?:ERROR (?:at (?:setup|teardown) of|collecting) )?(.+?) _{2,}$/.exec(l);
    if (head?.[1]) { section = head[1]; continue; }
    const at = /^(\S.*?\.py):(\d+): ?(?:in .+|[A-Za-z_][\w.]*)?$/.exec(l);
    if (at?.[1] && section !== null) { const list = places.get(section) ?? []; list.push({ file: at[1], line: num(at[2]) }); places.set(section, list); continue; }
    const row = /^(?:FAILED|ERROR) ((\S.*?\.py)(?:::([^[\s]+(?:\[.*?\](?= - |$))?))?)(?: - (.*))?$/.exec(l);
    if (row?.[2]) {
      const file = row[2], titles = row[3] ? row[3].split(/::(?![^[]*\])/) : [file], kind = row[3] ? "test" : "file";
      const line = places.get(row[3] ? titles.join(".") : file)?.filter((p) => p.file === file).at(-1)?.line;
      tests.push({ titles, kind, file, path: place(base, file), ...(line ? { line } : {}), why: row[4] ? cut(row[4]) : null });
      continue;
    }
    const dots = /^(\S.*?\.py) ([.F]+)\s*(?:\[\s*\d+%\])?$/.exec(l);
    if (dots?.[1]) { const p = place(base, dots[1]); if (p) whole.push(p); }
    const sum = /^=* ?(\d+ (?:failed|passed|errors?)\b.*) in [\d.]+s\b/.exec(l);
    if (sum?.[1]) { failed = num(/(\d+) failed/.exec(sum[1])?.[1]) + num(/(\d+) errors?/.exec(sum[1])?.[1]); passed = num(/(\d+) passed/.exec(sum[1])?.[1]); }
  }
  const files = tests.filter((t) => t.kind === "file").length;
  return { runner: "pytest", tests, failed: Math.max(0, failed - files), passed, files, whole };
}

function cargo({ lines, base }: Reading): Read | null {
  if (!lines.some((l) => /^test result: FAILED\./.test(l))) return null;
  const by = new Map<string, FailedTest>();
  const test = (name: string) => { const t = by.get(name) ?? { titles: name.split("::"), kind: "test" as const, file: null, path: null, why: null }; by.set(name, t); return t; };
  let now: FailedTest | null = null, says = false, failed = 0, passed = 0;
  for (const l of lines) {
    const bad = /^test (.+?)(?: - should panic)? \.\.\. FAILED$/.exec(l), head = /^---- (.+) stdout ----$/.exec(l), sum = /^test result: \w+\. (\d+) passed; (\d+) failed;/.exec(l);
    if (bad?.[1]) { test(bad[1]); continue; }
    if (head?.[1]) { now = test(head[1]); says = false; continue; }
    if (sum) { passed += num(sum[1]); failed += num(sum[2]); now = null; }
    if (l === "failures:") now = null;
    if (!now) continue;
    const at: RegExpExecArray | null = /^thread '.*' (?:\(\d+\) )?panicked at (.+):(\d+):(\d+):$/.exec(l);
    if (at?.[1] && now.why === null) {
      says = true;
      if (!NOT_YOURS.test(at[1])) { now.file = at[1]; now.path = base === null ? null : resolvePath(at[1], fromRoot(at[1], base)); now.line = num(at[2]); now.col = num(at[3]); }
    } else if (l && says && now.why === null) now.why = cut(l);
  }
  return { runner: "cargo", tests: [...by.values()], failed, passed, files: 0, whole: [] };
}

function go({ lines }: Reading): Read | null {
  const tests: FailedTest[] = [];
  let pending: FailedTest[] = [], now: FailedTest | null = null, first: string | null = null;
  for (const l of lines) {
    const bad = /^( *)--- FAIL: (\S+) \([\d.]+s\)$/.exec(l), end = /^FAIL\s+(\S+)\s+[\d.]+s$/.exec(l);
    if (bad?.[2]) {
      const titles = bad[2].split("/"), up = pending.findIndex((t) => titles.length > t.titles.length && t.titles.every((x, i) => x === titles[i]));
      if (up >= 0 && pending[up]?.why === null) pending.splice(up, 1); // it failed because of this one
      now = { titles, kind: "test", file: null, path: null, why: null };
      pending.push(now);
      continue;
    }
    if (end?.[1]) { for (const t of pending) t.pkg = end[1]; tests.push(...pending); pending = []; now = null; first = null; continue; }
    const log = /^\s+([^\s:/]+_test\.go):(\d+): (.*)$/.exec(l), panic = /^panic: (.+?)(?: \[recovered\].*)?$/.exec(l), frame = /^\s+(\/.+_test\.go):(\d+) \+0x/.exec(l);
    if (!now) continue;
    // Only the file's name is printed. Which folder it is in, a package's name does not say.
    if (log?.[1]) { if (now.why === null) { now.file = log[1]; now.line = num(log[2]); now.why = cut(log[3] ?? ""); } }
    else if (panic?.[1]) { first ??= panic[1]; now.why ??= cut(`panic: ${panic[1]}`); }
    else if (frame?.[1] && first !== null && now.path === null && !NOT_YOURS.test(frame[1])) { now.file = now.path = frame[1]; now.line = num(frame[2]); }
  }
  return tests.length ? { runner: "go", tests, failed: tests.length, passed: 0, files: 0, whole: [] } : null;
}

/** Go prints a file's bare name: it is in the command's own folder only when the command ran that one package. */
export function goFolder(command: string | null, cwd: string): string | null {
  const words = command === null ? null : shellWords(command), home = workFolder(command, cwd);
  if (!words || home === null || words[0]?.value !== "go" || words[1]?.value !== "test") return null;
  const named = words.slice(2).filter((w, i, all) => !w.value.startsWith("-") && !takesNext(all[i - 1], FLAGS.go)).map((w) => w.value);
  if (named.length > 1 || named.some((w) => !/^\.{1,2}(?:\/|$)/.test(w) || w.includes("..."))) return null;
  return named[0] ? resolvePath(named[0], home) : home;
}

// ------------------------------------------------------------------ run only these again

interface Word { raw: string; value: string }
/** One simple command as its words, as typed and as meant; null when the line holds more than one command, or a value only a shell can work out. */
export function shellWords(line: string): Word[] | null {
  const out: Word[] = [];
  let raw = "", value = "", quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? "";
    if (quote) {
      raw += c;
      if (c === quote) quote = "";
      else if (quote === '"' && (c === "$" || c === "`")) return null;
      else if (quote === '"' && c === "\\" && /["\\$`]/.test(line[i + 1] ?? "")) { const n = line[++i] ?? ""; raw += n; value += n; }
      else value += c;
    } else if (/\s/.test(c)) { if (c === "\n" || c === "\r") return null; if (raw) out.push({ raw, value }); raw = value = ""; }
    else if (/[;&|<>()$`#!]/.test(c)) return null;
    else if (c === "'" || c === '"') { quote = c; raw += c; }
    else if (c === "\\") { const n = line[++i]; if (!n) return null; raw += c + n; value += n; }
    else { raw += c; value += c; }
  }
  if (quote) return null;
  if (raw) out.push({ raw, value });
  return out;
}

/** Every sign a pattern would read as its own. */
const literal = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
const anyOf = (names: string[]) => { const all = [...new Set(names)].map(literal); return all.length === 1 ? (all[0] ?? "") : `(${all.join("|")})`; };
const uniq = (a: (string | null | undefined)[]): string[] => [...new Set(a.filter((x): x is string => !!x))];

interface Flags { /** Say which tests to run: replaced. */ drop: RegExp; /** ... and are followed by a value of their own. */ dropValue: RegExp; /** Kept, with the next word. */ value: RegExp; /** Kept, alone. */ alone: RegExp }
const FLAGS: Record<TestRunner, Flags> = {
  vitest: { drop: /^--(?:changed|related)$/, dropValue: /^(?:-t|--testNamePattern)$/, value: /^(?:-c|--config|-r|--root|--dir|--mode|--project|--reporter|--environment|--pool|--maxWorkers|--minWorkers|--outputFile|--testTimeout|--retry|--bail)$/, alone: /^(?:--run|--coverage|--globals|--silent|--no-[\w-]+|--passWithNoTests|--dom)$/ },
  jest: { drop: /^(?:-o|--onlyChanged|-f|--onlyFailures|--runTestsByPath|--lastCommit|--findRelatedTests)$/, dropValue: /^(?:-t|--testNamePattern|--testPathPatterns?|--changedSince|--shard)$/, value: /^(?:-c|--config|-w|--maxWorkers|--env|--reporters|--rootDir|--testTimeout)$/, alone: /^(?:-i|--runInBand|--ci|--coverage|--verbose|--silent|--no-[\w-]+|--passWithNoTests|-b|--bail|--forceExit|--detectOpenHandles)$/ },
  node: { drop: /^--test-only$/, dropValue: /^--test-(?:name|skip)-pattern$/, value: /^(?:-r|--require|--import|--loader|--experimental-loader|--conditions|-C|--env-file|--test-reporter|--test-reporter-destination|--test-concurrency|--test-timeout)$/, alone: /^--(?:test|enable-source-maps|no-warnings|experimental-[\w-]+)$/ },
  pytest: { drop: /^(?:--lf|--last-failed|--ff|--failed-first|--nf|--sw|--stepwise)$/, dropValue: /^-k$/, value: /^(?:-c|-n|-p|-o|-W|--rootdir|--cov|--tb|--durations|--maxfail)$/, alone: /^(?:-[qvsxl]+|--quiet|--verbose|--exitfirst)$/ },
  cargo: { drop: /^--no-fail-fast$/, dropValue: /^$/, value: /^(?:-p|--package|--test|--bin|--example|--features|-F|--target|--manifest-path|--profile|-j|--jobs|--color|--exclude|--target-dir)$/, alone: /^(?:-[qrv]+|--lib|--doc|--bins|--tests|--release|--workspace|--all|--all-features|--no-default-features|--all-targets|--locked|--offline|--frozen|--quiet|--verbose)$/ },
  go: { drop: /^$/, dropValue: /^--?(?:run|skip)$/, value: /^--?(?:count|timeout|tags|parallel|p|cpu|coverprofile|covermode|coverpkg|mod|ldflags|gcflags|shuffle)$/, alone: /^--?(?:v|race|short|failfast|cover|json)$/ },
};

const takesNext = (w: Word | undefined, f: Flags) => !!w && (f.value.test(w.value) || f.dropValue.test(w.value));
/** What stays of the words after the runner's name; null when it is not known whether a word belongs to the option before it. */
function kept(words: readonly Word[], f: Flags): string[] | null {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as Word, name = w.value.split("=")[0] ?? "", next = words[i + 1];
    if (!w.value.startsWith("-") || w.value === "--") continue; // which files: said anew
    if (f.drop.test(name)) continue;
    if (f.dropValue.test(name)) { if (!w.value.includes("=")) i++; continue; }
    out.push(w.raw);
    if (w.value.includes("=")) continue;
    if (f.value.test(name)) { if (!next) return null; out.push(next.raw); i++; }
    else if (next && !next.value.startsWith("-") && !f.alone.test(name)) return null;
  }
  return out;
}

const NAMES: Record<TestRunner, RegExp> = { vitest: /(?:^|\/)vitest(?:\.mjs)?$/, jest: /(?:^|\/)jest(?:\.js)?$/, node: /(?:^|\/)(?:node|tsx)$/, pytest: /(?:^|\/)(?:pytest|py\.test)$/, cargo: /(?:^|\/)cargo$/, go: /(?:^|\/)go$/ };
/** Where a runner stands in a line of words: at its start, or after what only starts it. */
function runnerAt(words: readonly Word[], runner: TestRunner): number {
  const i = words.findIndex((w) => NAMES[runner].test(w.value));
  const before = words.slice(0, Math.max(0, i)).map((w) => w.value);
  return before.every((w) => /^(?:[A-Za-z_]\w*=.*|cross-env|npx|pnpx|bunx|pnpm|yarn|bun|npm|exec|dlx|x|--|time|env|python[\d.]*|py|-m|poetry|uv|pipenv|run|\S*\/python[\d.]*)$/.test(w)) ? i : -1;
}

/** What a package's script runs, as npm, pnpm, yarn or bun print it before they start it. Null when it is not there, or not surely this one. */
export function scriptSaid(raw: readonly string[], name: string): string | null {
  const lines = raw.map((l) => stripAnsi(l.slice(0, LINE_LIMIT)).trimEnd()), long: string[] = [], short: string[] = [];
  lines.forEach((l, i) => {
    const m = /^> (?:\S+@\S* )?(\S+)(?: \/.+)?$/.exec(l), next = /^> (.+)$/.exec(lines[i + 1] ?? "")?.[1];
    if (m?.[1] === name && next) long.push(next);
    if (/^\$ \S/.test(l)) short.push(l.slice(2));
  });
  return long.length === 1 ? (long[0] ?? null) : !long.length && short.length === 1 ? (short[0] ?? null) : null;
}

const MANAGERS = /^(?:npm|pnpm|yarn|bun)$/;
export interface TestCommand { /** As typed. */ command: string; /** What a package's script ran, when it was one. */ script: string | null; /** The folder the line was typed in. */ cwd: string }

/** The command a run of tests came from, with the script it stands for; read once, from the person's own command. */
export function testCommand(command: string | null, cwd: string, lines: readonly string[]): TestCommand | null {
  if (command === null) return null;
  const name = scriptOf(shellWords(command))?.name;
  return { command, cwd, script: name === undefined ? null : scriptSaid(lines, name) };
}

/** "npm test", "npm run unit -- x", "pnpm unit": the name of the script, and how many words start it. */
function scriptOf(words: readonly Word[] | null): { name: string; upTo: number } | null {
  if (!words || !MANAGERS.test(words[0]?.value ?? "")) return null;
  let i = 1;
  const run = /^(?:run|run-script)$/.test(words[i]?.value ?? "");
  if (run) i++;
  const name = words[i]?.value ?? "";
  // An option before the name may send it to another package; `pnpm vitest` starts the program itself.
  if (!name || name.startsWith("-") || /^(?:exec|x|dlx)$/.test(name) || (!run && Object.values(NAMES).some((n) => n.test(name)))) return null;
  if (!run && words[0]?.value === "bun") return null; // `bun test` is bun's own runner
  return { name: !run && words[0]?.value === "npm" && /^(?:t|tst)$/.test(name) ? "test" : name, upTo: i + 1 };
}

export type Again = { command: string } | { say: string };
const MAX_COMMAND = 2000;
const NO = {
  missing: "Some of the failed tests are not in the output any more, so they can't be run alone. Use Run again",
  command: "Mini can't tell how to run only these with this command. Use Run again",
  names: "A name here can't be typed safely as a command. Use Run again",
  long: "There are too many to name in one command. Use Run again",
} as const;

/** The runner's own command for just the failed ones, from the command that ran them all; or why there is none. */
export function onlyFailed(run: TestRunFound, from: TestCommand | null, quote: Quote): Again {
  if (run.missing || !run.tests.length) return { say: NO.missing };
  const typed = from && shellWords(from.command);
  if (!from || !typed) return { say: NO.command };
  const { runner, tests } = run, flags = FLAGS[runner], script = scriptOf(typed), told = script && from.script !== null ? shellWords(from.script) : null;
  if (script && !(told && runnerAt(told, runner) >= 0)) return { say: NO.command };
  // Node takes its options only before the files, which a script has no room for: the script's own line is run instead.
  const words = script && runner === "node" ? (told ?? []) : typed;
  let at: number, head: string[];
  if (script && runner !== "node") { at = script.upTo; head = typed.slice(0, at).map((w) => w.raw); }
  else {
    at = runnerAt(words, runner) + 1;
    if (!at) return { say: NO.command };
    if (/^(?:run|test|watch)$/.test(words[at]?.value ?? "") && /^(?:vitest|cargo|go)$/.test(runner)) at++;
    else if (runner === "cargo" || runner === "go") return { say: NO.command };
    head = words.slice(0, at).map((w) => w.raw);
  }
  const rest = words.slice(at), dash = runner === "cargo" ? rest.findIndex((w) => w.value === "--") : -1;
  const keep = kept(dash < 0 ? rest : rest.slice(0, dash), flags), late = dash < 0 ? [] : kept(rest.slice(dash + 1), { drop: /^--(?:exact|ignored)$/, dropValue: /^--skip$/, value: /^(?:--test-threads|--color|--format)$/, alone: /^(?:-q|--nocapture|--show-output|--include-ignored)$/ });
  if (!keep || !late) return { say: NO.command };

  const files = uniq(tests.map((t) => t.file)), whole = tests.some((t) => t.kind === "file"), full = tests.map((t) => t.titles.join(" "));
  if (runner !== "cargo" && runner !== "go" && (tests.some((t) => !t.file) || files.some((f) => f.startsWith("-")))) return { say: NO.command };
  let add: string[];
  switch (runner) {
    // A file that did not start has no names yet: then the files are run whole.
    case "vitest": add = whole ? files : [...files, "-t", `^ ?${anyOf(full)}$`]; break;
    case "jest": add = ["--runTestsByPath", ...files, ...(whole ? [] : ["-t", `^${anyOf(full)}$`])]; break;
    case "node": {
      // It must stand in the folder the names are read from.
      if (tests.some((t) => t.file && t.path && !t.file.startsWith("/") && resolvePath(t.file, from.cwd) !== t.path)) return { say: NO.command };
      add = [...(whole ? [] : ["--test-name-pattern", `^${anyOf(full)}$`]), ...files]; break;
    }
    case "pytest": add = tests.map((t) => (t.kind === "file" ? t.titles[0] ?? "" : [t.file, ...t.titles].join("::"))); break;
    case "cargo": add = ["--", ...late, "--exact", ...tests.map((t) => t.titles.join("::"))]; break;
    case "go": {
      const only = tests.length === 1 ? tests[0] : undefined, pkgs = uniq(tests.map((t) => t.pkg));
      if (!pkgs.length || pkgs.some((p) => p === "command-line-arguments")) return { say: NO.command };
      add = [...pkgs, "-run", only ? only.titles.map((t) => `^${literal(t)}$`).join("/") : `^${anyOf(tests.map((t) => t.titles[0] ?? ""))}$`]; break;
    }
  }
  const quoted = add.map((w, i) => (runner === "cargo" && i > 0 && i <= late.length ? w : quote(w)));
  if (quoted.includes(null)) return { say: NO.names };
  const sep = script && runner !== "node" && typed[0]?.value === "npm" ? ["--"] : [];
  const command = [...head, ...sep, ...keep, ...quoted].join(" ");
  return command.length > MAX_COMMAND ? { say: NO.long } : { command };
}

// ------------------------------------------------------------------ words

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** "3 tests failed", "1 test file did not run", "3 tests failed, 1 file did not run". */
export function testWords(r: Pick<TestRunFound, "failed" | "files">): string {
  if (!r.failed) return `${many(r.files, "test file")} did not run`;
  return `${many(r.failed, "test")} failed${r.files ? `, ${many(r.files, "file")} did not run` : ""}`;
}
export const passWords = (n: number): string => (n === 1 ? "It passes now." : n === 2 ? "Both pass now." : `All ${n} pass now.`);
export const testName = (t: Pick<FailedTest, "titles">): string => t.titles.join(" › ");
