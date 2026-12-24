// One set of failed tests through its tries: the run that found them, the command for only those (ui/kit/src/testResults.ts), and
// whether they pass now. For the line after a failure (afterFailBar.tsx), and for what the Editor is told (lastRun.ts). Pure: no DOM,
// no SDK, kept in memory; nothing is run here.
import { platformKind } from "@mini/kit/src/platform";
import { quoteWord, type Quote } from "@mini/kit/src/projectNames";
import { type Again, type FailedTest, findTests, onlyFailed, passedCount, passWords, type TestCommand, testCommand, type TestRunFound, testWords } from "@mini/kit/src/testResults";
import type { CmdEntry } from "./cmdLog";
import type { Left } from "./afterFail";

export type TestEntry = Pick<CmdEntry, "command" | "cwd" | "exit">;
export interface TestTry {
  /** Which tests failed; null when they pass. */
  run: TestRunFound | null;
  /** The command for only those, or why there is none. */
  again: Again | null;
  /** The tests that failed before and pass now. */
  passed: FailedTest[] | null;
  /** Fewer than the ones that were run again. */
  left: Left | null;
}
interface Batch { from: TestCommand | null; filter: string | null; cwd: string; tests: FailedTest[] }

/** cmd and PowerShell read most signs in their own way, and npm hands them on once more: plain words only. */
const windowsPlain: Quote = (word) => (/^[\w@+=:./\\-]+$/.test(word) && !/^[@=]/.test(word) ? word : null);
const nameOf = (t: FailedTest) => JSON.stringify([t.pkg, t.titles]);

/** What the same lines said of tests before: the line after a failure and the Editor ask about the same finished run. */
const known = new WeakMap<readonly string[], { command: string | null; cwd: string; run: TestRunFound | null }>();
/** Each gets tests of its own, because `ended` fills in where they are. */
function testsIn(lines: readonly string[], e: TestEntry): TestRunFound | null {
  const kept = known.get(lines), was = kept?.command === e.command && kept.cwd === e.cwd ? kept : { command: e.command, cwd: e.cwd, run: findTests(lines, e) };
  known.set(lines, was);
  return was.run && { ...was.run, tests: was.run.tests.map((t) => ({ ...t })) };
}

export class TestTries {
  private batch: Batch | null = null;
  constructor(private readonly quote: Quote = platformKind() === "windows" ? windowsPlain : quoteWord) {}

  /** This is the command made here for only the failed ones. */
  asked(e: TestEntry): boolean { const b = this.batch; return !!b && b.filter !== null && e.command === b.filter && e.cwd === b.cwd; }
  /** ... or the one they failed in. */
  about(e: TestEntry): boolean { const b = this.batch; return !!b && (this.asked(e) || (!!b.from && e.command === b.from.command && e.cwd === b.cwd)); }

  /** A command ended. Null: it says nothing of tests. */
  ended(e: TestEntry, lines: readonly string[]): TestTry | null {
    const was = this.batch, asked = this.asked(e);
    if (e.exit === 0) {
      if (!was || !this.about(e)) return null;
      this.batch = null;
      const tests = was.tests.filter((t) => t.kind === "test"), n = passedCount(lines);
      // A test that was renamed or left out makes a run pass as well: it has to have counted as many. Go does not count.
      const go = n === null && /^go test\b/.test(e.command ?? "") && !lines.some((l) => /no tests to run|no test files/.test(l));
      return tests.length && tests.length === was.tests.length && (go || (n ?? 0) >= tests.length) ? { run: null, again: null, passed: tests, left: null } : null;
    }
    const run = testsIn(lines, e);
    if (!run) return null;
    // Run by package, Go still prints a bare name: the folder is the one it was found in before.
    if (asked && was) for (const t of run.tests) if (t.path === null) t.path = was.tests.find((x) => nameOf(x) === nameOf(t) && x.file === t.file)?.path ?? null;
    const from = asked && was ? was.from : testCommand(e.command, e.cwd, lines), again = onlyFailed(run, from, this.quote);
    this.batch = { from, filter: "command" in again ? again.command : null, cwd: e.cwd, tests: run.tests };
    return { run, again, passed: null, left: asked && was && run.tests.length < was.tests.length && !run.missing ? { now: run.tests.length, of: was.tests.length } : null };
  }
}

/** "3 tests failed", "1 of 3 tests still fails", "All 3 pass now." */
export function tryWords(t: TestTry): string | null {
  if (t.passed) return passWords(t.passed.length);
  if (t.left && !t.run?.files) return `${t.left.now} of ${t.left.of} tests still ${t.left.now === 1 ? "fails" : "fail"}`;
  return t.run && testWords(t.run);
}
