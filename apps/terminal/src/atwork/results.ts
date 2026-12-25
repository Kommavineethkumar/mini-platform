// Labs: Sessions by what they are doing. How many tests failed, from what the runner printed at its end. Pure.

interface Reader { at: RegExp; /** Every line of it counts (cargo prints one per crate), not only the last. */ all?: true; read(m: RegExpExecArray): number }
const n = (s: string | undefined): number => Number(s ?? 0);
const inLine = (words: RegExp) => (m: RegExpExecArray): number => { let sum = 0; for (const x of m[0].matchAll(words)) sum += n(x[1]); return sum; };
const FAILED = /(\d+) (?:failed|errors?|failures?)\b/gi;

/** The closing lines of the common runners. The first one that is there answers. */
const READERS: readonly Reader[] = [
  { at: /^\s*Tests:?\s+.*\b(?:passed|failed|skipped|total|todo)\b.*$/, read: inLine(/(\d+) failed/g) }, // Vitest, Jest
  { at: /^\s*test result: .*$/, all: true, read: inLine(/(\d+) failed/g) }, // cargo
  { at: /^(?:# |ℹ )fail (\d+)\s*$/, read: (m) => n(m[1]) }, // node --test
  { at: /^=+ .*\b(?:passed|failed|errors?|skipped|deselected)\b.* in [\d.:]+.*$/, read: inLine(FAILED) }, // pytest
  { at: /^\s*Tests run: \d+, Failures: (\d+), Errors: (\d+)/, read: (m) => n(m[1]) + n(m[2]) }, // Maven
  { at: /^Tests: \d+, Assertions: .*$/, read: inLine(/(?:Failures|Errors): (\d+)/g) }, // PHPUnit
  { at: /\bFailed!\s+- Failed:\s+(\d+)/, all: true, read: (m) => n(m[1]) }, // dotnet
  { at: /^\s*\d+ (?:examples?|runs?|tests? completed)\b.*$/, read: inLine(FAILED) }, // RSpec, Minitest, Gradle
  { at: /^FAILED \((.*)\)$/, read: inLine(/(?:failures|errors)=(\d+)/g) }, // unittest
  { at: /^\s*(\d+) failing\s*$/, read: (m) => n(m[1]) }, // Mocha, Cypress
  { at: /^\s*(\d+) fail\s*$/, read: (m) => n(m[1]) }, // Bun
  { at: /^\s*(?:FAILED \| )?.*\b(\d+) (?:failed|failures?)\b.*$/i, read: (m) => n(m[1]) }, // Deno, Playwright and whoever says it plainly
];

/** How many tests failed, or null when nothing here says so. `lines`: the end of the output, without colours. */
export function countFailed(lines: readonly string[]): number | null {
  for (const r of READERS) {
    let sum: number | null = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = r.at.exec(lines[i] ?? "");
      if (!m) continue;
      sum = (sum ?? 0) + r.read(m);
      if (!r.all) break;
    }
    if (sum !== null) return sum || null;
  }
  // go test says no total: each failed test has a line of its own, and the ones inside another are set in.
  const go = lines.filter((l) => /^--- FAIL: /.test(l)).length;
  return go || null;
}

const WAITS = /Waiting for file changes|Watch Usage|\bwatching for (?:file )?changes\b|press h to show help, press q to quit/i;
/** A runner that stays and runs the tests again on each change, between two runs. */
export const watching = (lines: readonly string[]): boolean => lines.slice(-12).some((l) => WAITS.test(l));
