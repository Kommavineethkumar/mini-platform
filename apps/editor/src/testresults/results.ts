// The last result of each test, as Terminal told it (`coding.lastrun` 1.2, `run.tests`), for the marks beside the tests in the Editor.
// Kept in memory while "Errors from your last run, in the code" (Labs, `labsRunErrors`) is on. A result is a fact of the moment it ran:
// a file written since then has none, and a test edited since says so. Nothing is worked out that a runner did not say.
import type { Text } from "@codemirror/state";
import type { LastRun } from "@mini/sdk/last-run";

export interface TestResult { passed: boolean; /** When its run ended and began, Unix ms. */ endedAt: number; startedAt: number; run: string; words?: string }
/** One test in the text: the groups around it, and its own name. */
export interface TestNames { path: readonly string[]; name: string }
interface FileResults { tests: Map<string, TestResult>; /** Every test ran then: one that is not in `tests` passed. */ whole: TestResult | null }
/** What the Editor knows of an open file on disk; null when that is not sure. */
export interface OnDisk { text: Text; mtime: number }

/** Whether the name a runner printed is this test. */
export function isTest(file: string, printed: string, t: TestNames): boolean {
  const own = [...t.path, t.name].join(" > ");
  if (file.endsWith(".py")) return printed.replace(/\[.*\]$/, "") === own; // one of its parameters
  if (file.endsWith(".go")) return printed === own || printed.startsWith(`${own} > `); // a part of it
  if (file.endsWith(".rs")) return printed === own || printed.endsWith(` > ${own}`); // the modules above the file
  return printed === own;
}

export class TestResults {
  private readonly files = new Map<string, FileResults>();
  private readonly subs = new Set<() => void>();
  /** The run told last. */
  newest = "";
  /** Set by the hook that hears Terminal: it knows the open files. */
  disk: (path: string) => OnDisk | null = () => null;

  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private tell(): void { for (const fn of [...this.subs]) fn(); }

  hear(run: LastRun | null, root: string | null): void {
    if (!run?.tests || !root || run.running || run.id === this.newest) return;
    this.newest = run.id;
    const about = { endedAt: run.endedAt, startedAt: run.endedAt - run.took, run: run.id };
    const inside = (p: string) => (p.startsWith(root) ? p.slice(root.length) : null);
    for (const p of run.tests.whole) { const file = inside(p); if (file !== null) this.files.set(file, { tests: new Map(), whole: { ...about, passed: true } }); }
    for (const t of run.tests.list) {
      const file = inside(t.path);
      if (file === null) continue;
      const f = this.files.get(file) ?? { tests: new Map(), whole: null };
      f.tests.set(t.name, { ...about, passed: !!t.passed, ...(t.words ? { words: t.words } : {}) });
      this.files.set(file, f);
    }
    this.tell();
  }

  clear(): void {
    if (!this.newest && !this.files.size) return;
    this.newest = ""; this.files.clear(); this.tell();
  }

  /** For each of a file's tests its last result, or undefined. */
  of(file: string, tests: readonly TestNames[]): (TestResult | undefined)[] {
    const f = this.files.get(file);
    if (!f) return tests.map(() => undefined);
    const named = [...f.tests];
    // A failed name that is none of these (worked out while it ran) could be any of them: then nobody is said to have passed.
    const sure = named.every(([name, r]) => r.passed || tests.some((t) => isTest(file, name, t)));
    return tests.map((t) => {
      const mine = named.filter(([name]) => isTest(file, name, t)).map(([, r]) => r);
      return mine.find((r) => !r.passed) ?? mine[0] ?? (sure && f.whole ? f.whole : undefined);
    });
  }
}
/** One for the page: what hears Terminal (../runerrors) and what marks the text (../scripts) are loaded at different times. */
export const testResults = new TestResults();

// ------------------------------------------------------------------ words

export function agoWords(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000), say = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"} ago`;
  return min < 1 ? "just now" : min < 60 ? say(min, "minute") : min < 1440 ? say(Math.floor(min / 60), "hour") : say(Math.floor(min / 1440), "day");
}
export const CHANGED_SINCE = "Changed since the last run";
export const resultWords = (r: TestResult, newest: string, now: number): string => `${r.passed ? "Passed" : "Failed"} in ${r.run === newest ? "the last" : "an earlier"} run, ${agoWords(r.endedAt, now)}`;
