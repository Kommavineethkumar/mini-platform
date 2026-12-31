import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkActionPreview } from "@mini/types";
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
  it("rejects control characters such as Ctrl-C, Ctrl-D, escape and DEL, and a tab, which would complete a name at the prompt", () => {
    for (const c of ["\t", "\x03", "\x04", "\x1b[A", "\x15", "\x7f"]) expect(parseRun({ sessionId: "a", command: `ls${c}` }).ok).toBe(false);
    expect(parseRun({ sessionId: "a", command: "rm impor\t" })).toEqual({ ok: false, error: "command must be a single line of plain text, without newlines, tabs or control characters." });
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
  it("does not cut an emoji in half at the character bound", () => {
    // Each emoji is two UTF-16 units; the trailing "b" puts the cut in the middle of one.
    const t = runTail(`${"😀".repeat(RUN_TAIL_CHARS)}b`);
    expect(t.truncated).toBe(true);
    expect(t.text.charCodeAt(0)).toBe(0xd83d);
    expect(t.text === `${"😀".repeat(RUN_TAIL_CHARS / 2 - 1)}b`).toBe(true);
  });
});

/** A host whose session list is read from `states`, one entry per look (the last one repeats). */
function fake(states: object[]) {
  let n = 0;
  const calls: { method: string; args: unknown }[] = [];
  const ctx = {
    log: () => {},
    cap: async (_c: string, method: string, args: unknown) => {
      calls.push({ method, args });
      if (method === "list") return [{ id: "pty_1", status: "running", ...states[Math.min(n++, states.length - 1)] }];
      if (method === "snapshot") return { text: "out\nmore\n" };
      return {};
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}
const run = (input: unknown, ctx: WorkerCtx) => (worker["terminal.run.v1"] as (i: unknown, c: WorkerCtx) => Promise<unknown>)(input, ctx);

const on = { shellIntegration: true };

describe("terminal.run.v1", () => {
  it("types the command, waits for the shell to finish and reports the exit code and output", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandRunning: false, lastExitCode: 0, commandsEnded: 4 }, { ...on, commandRunning: true, commandsEnded: 4 }, { ...on, commandRunning: false, lastExitCode: 2, commandsEnded: 5 }]);
    const p = run({ sessionId: "pty_1", command: "npm test" }, f.ctx);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toEqual({ ok: true, sessionId: "pty_1", finished: true, exitCode: 2, output: "out\nmore", truncated: false, covered: false, shellIntegration: true });
    expect(f.calls.find((c) => c.method === "write")?.args).toEqual({ id: "pty_1", data: "\x05 \x15npm test\r" });
  });
  it("covers a long key before the output is cut, so no end of it is left without its name", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandsEnded: 4 }, { ...on, commandsEnded: 5, lastExitCode: 0 }]), cap = f.ctx.cap as unknown as (c: string, m: string, a: unknown) => Promise<unknown>;
    const ctx = { ...f.ctx, cap: async (c: string, m: string, a: unknown) => (m === "snapshot" ? { text: `SECRET_TOKEN=${"k9".repeat(RUN_TAIL_CHARS)}\nend` } : cap(c, m, a)) } as unknown as WorkerCtx;
    const p = run({ sessionId: "pty_1", command: "env" }, ctx);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toMatchObject({ output: "SECRET_TOKEN=[covered]\nend", covered: true, truncated: false });
  });
  it("hands over what this command printed and not what stood there before", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandRunning: false, commandsEnded: 1 }, { ...on, commandRunning: false, lastExitCode: 0, commandsEnded: 2 }]), cap = f.ctx.cap;
    // The host keeps the end of all that was printed; `maxBytes` is how much of it is asked for.
    let kept = "$ cat .env\nTOKEN=abc\n$ ";
    f.ctx.cap = (async (c: string, method: string, args: { maxBytes?: number }) => {
      if (method === "write") kept += "true\n$ ";
      return method === "snapshot" ? { text: kept.slice(-(args.maxBytes ?? 0)), bytes: kept.length } : (cap as (...a: unknown[]) => unknown)(c, method, args);
    }) as typeof cap;
    const p = run({ sessionId: "pty_1", command: "true" }, f.ctx);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toMatchObject({ finished: true, exitCode: 0, output: "true\n$" });
  });
  it("answers for a command that ended the shell, instead of failing as if it had not run", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandRunning: false, commandsEnded: 1 }, { ...on, status: "exited", exitCode: 3, commandsEnded: 1 }]);
    const p = run({ sessionId: "pty_1", command: "npm test || exit 3" }, f.ctx);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toMatchObject({ ok: true, finished: true, exitCode: 3, note: "The command ended the shell, so this session is closed." });
  });
  it("does not say that the command ended the shell when the session is gone because its tab was closed", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandRunning: false, lastExitCode: 0, commandsEnded: 1 }, { ...on, commandRunning: true, commandsEnded: 1 }]), cap = f.ctx.cap as unknown as (...a: unknown[]) => Promise<unknown>;
    let looks = 0;
    f.ctx.cap = (async (...a: unknown[]) => {
      if (a[1] === "list" && ++looks > 2) return [];
      if (a[1] === "snapshot" && looks > 2) throw new Error("no such terminal session");
      return cap(...a);
    }) as typeof f.ctx.cap;
    const p = run({ sessionId: "pty_1", command: "npm run build" }, f.ctx);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toMatchObject({ exitCode: null, output: "", note: "This session was closed while the command ran, so nobody can tell how it ended." });
  });
  it("sees a command that started and ended between two looks, and does not take the earlier exit code for it", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandRunning: false, lastExitCode: 0, commandsEnded: 1 }, { ...on, commandRunning: false, lastExitCode: 1, commandsEnded: 2 }]);
    const p = run({ sessionId: "pty_1", command: "false" }, f.ctx);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toMatchObject({ finished: true, exitCode: 1 });
  });
  it("does not call a command finished because output moved while the shell still says it runs", async () => {
    vi.useFakeTimers();
    // The echo of the typed line moves lastOutputAt at once; the shell has not reported an end.
    const f = fake([{ ...on, commandRunning: false, lastExitCode: 0, commandsEnded: 3, lastOutputAt: 1 }, { ...on, commandRunning: false, lastExitCode: 0, commandsEnded: 3, lastOutputAt: 2 }]);
    const p = run({ sessionId: "pty_1", command: "npm test", waitSeconds: 4 }, f.ctx);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toMatchObject({ finished: false, exitCode: null, note: expect.stringMatching(/not cancelled and is still running/) });
  });
  it("does not say that a line the shell never ran is still running, and leaves no open quote for the next one", async () => {
    for (const [said, writes] of [["$ echo hi )\nbash: syntax error near unexpected token `)'\n$ ", 1], ["% echo \"it\ndquote> ", 2]] as const) {
      vi.useFakeTimers();
      const f = fake([{ ...on, commandRunning: false, commandsEnded: 3, foreground: null }]), cap = f.ctx.cap as unknown as (...a: unknown[]) => Promise<unknown>;
      f.ctx.cap = (async (...a: unknown[]) => (a[1] === "snapshot" ? { text: said, bytes: said.length } : cap(...a))) as typeof f.ctx.cap;
      const p = run({ sessionId: "pty_1", command: "echo" }, f.ctx);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await p).toMatchObject({ finished: true, exitCode: null, output: said.trimEnd(), note: expect.stringContaining("never said that it ran this line") });
      expect(f.calls.filter((c) => c.method === "write").slice(1).map((c) => c.args)).toEqual(writes === 2 ? [{ id: "pty_1", data: "\x03" }] : []);
      vi.useRealTimers();
    }
  });
  it("gives up at the wait with finished=false, no exit code and a note that the command was left running", async () => {
    vi.useFakeTimers();
    const f = fake([{ ...on, commandRunning: false }, { ...on, commandRunning: true }]);
    const p = run({ sessionId: "pty_1", command: "sleep 99", waitSeconds: 2 }, f.ctx);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toMatchObject({ finished: false, exitCode: null, note: expect.stringContaining("still running") });
  });
  it("on a shell with no integration types the command, answers at once and says it cannot tell when it ends", async () => {
    vi.useFakeTimers();
    const f = fake([{ commandRunning: false, lastExitCode: null, lastOutputAt: 1 }, { commandRunning: false, lastOutputAt: 2 }]);
    const p = run({ sessionId: "pty_1", command: "npm test" }, f.ctx);
    await vi.advanceTimersByTimeAsync(2000);
    const r = await p;
    expect(r).toMatchObject({ finished: false, exitCode: null, shellIntegration: false, note: expect.stringContaining("no shell integration") });
    expect(f.calls.filter((c) => c.method === "list")).toHaveLength(1);
    expect(f.calls.find((c) => c.method === "write")?.args).toEqual({ id: "pty_1", data: "npm test\r" });
  });
  it("refuses a busy, unknown or ended session without writing", async () => {
    for (const [states, id, re, code] of [[[{ commandRunning: true }], "pty_1", /already running/, "conflict"], [[{}], "nope", /does not exist/, "not_found"], [[{ status: "exited", exitCode: 0 }], "pty_1", /ended/, "conflict"]] as const) {
      const f = fake([...states]);
      await expect(run({ sessionId: id, command: "ls" }, f.ctx)).rejects.toMatchObject({ message: expect.stringMatching(re), code });
      expect(f.calls.some((c) => c.method === "write")).toBe(false);
    }
  });
  it("says that wrong input is wrong input, not a broken Terminal", async () => {
    await expect(run({ sessionId: "pty_1", command: "a\nb" }, fake([{}]).ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("is declared as an external worker action", () => {
    expect(manifest.actions.find((a) => a.id === "terminal.run.v1")).toMatchObject({ sideEffect: "external", handler: "worker" });
  });
  it("carries a ⌘K palette preview that names the command and is valid against its input schema (the approval card builds its own in card.rs)", () => {
    const a = manifest.actions.find((x) => x.id === "terminal.run.v1") as { preview?: unknown; input: unknown } | undefined;
    const checked = checkActionPreview(a?.preview, a?.input);
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.keys).toEqual(["command"]);
  });
});
