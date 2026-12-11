import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { RUN_TAIL_CHARS, RUN_WAIT, RUN_WAIT_MAX, parseRun, runTail } from "../src/run";

afterEach(() => vi.useRealTimers());

describe("parseRun", () => {
  it("defaults and caps the wait", () => {
    expect(parseRun({ sessionId: "a", command: "ls" })).toEqual({ ok: true, value: { sessionId: "a", command: "ls", waitSeconds: RUN_WAIT } });
    expect(parseRun({ sessionId: "a", command: "ls", waitSeconds: 999 })).toMatchObject({ value: { waitSeconds: RUN_WAIT_MAX } });
    expect(parseRun({ sessionId: "a", command: "ls", waitSeconds: 0 })).toMatchObject({ value: { waitSeconds: 1 } });
  });
  it("rejects multi-line, empty and unknown input", () => {
    for (const bad of [null, {}, { sessionId: "a", command: "" }, { sessionId: "a", command: "a\nb" }, { sessionId: "a", command: "x", extra: 1 }, { sessionId: "", command: "x" }, { sessionId: "a", command: "x", waitSeconds: "5" }]) {
      expect(parseRun(bad).ok).toBe(false);
    }
  });
});

describe("runTail", () => {
  it("keeps the end, bounded", () => {
    expect(runTail("a\nb\n\n")).toEqual({ text: "a\nb", truncated: false });
    const t = runTail("x".repeat(RUN_TAIL_CHARS * 2));
    expect(t.text).toHaveLength(RUN_TAIL_CHARS);
    expect(t.truncated).toBe(true);
    expect(runTail(Array.from({ length: 500 }, (_, i) => `l${i}`).join("\n")).text.split("\n")).toHaveLength(200);
  });
});

/** A host whose session list is read from `states`, one entry per look (the last one repeats). */
function fake(states: object[]) {
  let n = 0;
  const calls: { method: string; args: any }[] = [];
  const ctx = {
    log: () => {},
    cap: async (_c: string, method: string, args: any) => {
      calls.push({ method, args });
      if (method === "list") return [{ id: "pty_1", status: "running", ...states[Math.min(n++, states.length - 1)] }];
      if (method === "snapshot") return { text: "out\nmore\n" };
      return {};
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}
const run = (input: unknown, ctx: WorkerCtx) => (worker["terminal.run.v1"] as (i: unknown, c: WorkerCtx) => Promise<any>)(input, ctx);

describe("terminal.run.v1", () => {
  it("types the command, waits for the shell to finish and reports the exit code and output", async () => {
    vi.useFakeTimers();
    const f = fake([{ commandRunning: false, lastExitCode: 0 }, { commandRunning: true }, { commandRunning: false, lastExitCode: 2 }]);
    const p = run({ sessionId: "pty_1", command: "npm test" }, f.ctx);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toEqual({ ok: true, sessionId: "pty_1", finished: true, exitCode: 2, output: "out\nmore", truncated: false });
    expect(f.calls.find((c) => c.method === "write")?.args).toEqual({ id: "pty_1", data: "npm test\r" });
  });
  it("gives up at the wait with finished=false and no exit code", async () => {
    vi.useFakeTimers();
    const f = fake([{ commandRunning: false }, { commandRunning: true }]);
    const p = run({ sessionId: "pty_1", command: "sleep 99", waitSeconds: 2 }, f.ctx);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toMatchObject({ finished: false, exitCode: null });
  });
  it("refuses a busy, unknown or ended session without writing", async () => {
    for (const [states, id, re] of [[[{ commandRunning: true }], "pty_1", /already running/], [[{}], "nope", /does not exist/], [[{ status: "exited", exitCode: 0 }], "pty_1", /ended/]] as const) {
      const f = fake([...states]);
      await expect(run({ sessionId: id, command: "ls" }, f.ctx)).rejects.toThrow(re);
      expect(f.calls.some((c) => c.method === "write")).toBe(false);
    }
  });
  it("is declared as an external worker action", () => {
    expect(manifest.actions.find((a) => a.id === "terminal.run.v1")).toMatchObject({ sideEffect: "external", handler: "worker" });
  });
});
