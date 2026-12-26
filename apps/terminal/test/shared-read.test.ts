// One reading of a finished command's output for everyone who asks at its end: the line after a failure, the Editor's errors, a
// repeat and the Agent's check. A running command, and one that moved in the terminal, is read again.
import type { Terminal } from "@xterm/xterm";
import { expect, it, vi } from "vitest";
import { LastCommand } from "../src/lastCommand";
import { findProblems } from "../src/problems";
import { TestTries } from "../src/testTries";

function pane(rows: string[]) {
  const read = vi.fn((i: number) => (rows[i] === undefined ? undefined : { isWrapped: false, translateToString: () => rows[i] as string }));
  const b = { type: "normal", baseY: 0, get cursorY() { return rows.length - 1; }, cursorX: 0, get length() { return rows.length; }, getLine: read };
  const last = new LastCommand({ buffer: { normal: b, active: b } } as unknown as Terminal, () => "/w");
  const mark = (line: number) => ({ line, isDisposed: false, dispose() {} });
  return { last, read, start: () => { last.log.named("npm run typecheck"); last.mark({ kind: "commandExecuted" } as never, mark(0)); }, end: () => last.mark({ kind: "commandFinished", exitCode: 2 } as never, mark(rows.length - 1)), rows };
}

it("reads the rows once for all, and only while nothing changed", () => {
  vi.useFakeTimers();
  try {
    const p = pane(["src/a.ts(3,5): error TS2322: No.", "src/b.ts(4,1): error TS2304: Not found.", ""]);
    p.start();
    const e = p.last.entry;
    if (!e) throw new Error("no command");
    p.last.lines(e); const running = p.read.mock.calls.length; p.last.lines(e);
    expect(p.read.mock.calls.length).toBe(running * 2);
    p.end(); p.read.mockClear();
    const first = p.last.lines(e), n = p.read.mock.calls.length;
    expect(first?.lines.filter(Boolean)).toHaveLength(2); expect(n).toBeGreaterThan(0);
    expect(p.last.lines(e)?.lines).toBe(first?.lines); expect(p.read.mock.calls.length).toBe(n);
    vi.advanceTimersByTime(1000);
    p.last.lines(e); expect(p.read.mock.calls.length).toBe(n * 2);
  } finally { vi.useRealTimers(); }
});

it("finds the errors once in the same lines, and gives each reader tests of its own", () => {
  const lines = ["src/a.ts(3,5): error TS2322: No."], at = { command: "tsc", cwd: "/w" };
  expect(findProblems(lines, at)).toBe(findProblems(lines, at));
  expect(findProblems(lines, { ...at, cwd: "/other" }).files[0]?.path).not.toBe(findProblems(lines, at).files[0]?.path);
  const run = ["--- FAIL: TestCart (0.00s)", "    cart_test.go:7: wrong", "FAIL", "FAIL\tshop/cart\t0.1s"], e = { command: "go test ./...", cwd: "/w", exit: 1 };
  const a = new TestTries().ended(e, run)?.run, b = new TestTries().ended(e, run)?.run;
  expect(a?.tests).toEqual(b?.tests); expect(a?.tests.length).toBeGreaterThan(0); expect(a?.tests[0]).not.toBe(b?.tests[0]);
});
