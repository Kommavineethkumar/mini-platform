import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { MAX_INPUT_CHARS, parseInput, utf8Bytes, withEnter } from "../src/input";

describe("parseInput", () => {
  it("accepts a command and appends Enter on request", () => {
    expect(parseInput({ sessionId: "pty_1", data: "ls", appendNewline: true })).toEqual({ ok: true, value: { sessionId: "pty_1", data: "ls\r" } });
    expect(parseInput({ sessionId: " pty_1 ", data: "ls" })).toEqual({ ok: true, value: { sessionId: "pty_1", data: "ls" } });
  });
  it("does not double the Enter", () => {
    expect(withEnter("ls\n", true)).toBe("ls\n");
    expect(withEnter("ls\r", true)).toBe("ls\r");
    expect(withEnter("ls", false)).toBe("ls");
  });
  it("allows control keystrokes but not NUL", () => {
    expect(parseInput({ sessionId: "a", data: "\x03" }).ok).toBe(true);
    expect(parseInput({ sessionId: "a", data: "a\0b" }).ok).toBe(false);
  });
  it("rejects bad shapes with a reason", () => {
    for (const bad of [null, [], "x", {}, { sessionId: "", data: "x" }, { sessionId: "  ", data: "x" }, { sessionId: 1, data: "x" }, { sessionId: "a", data: "" }, { sessionId: "a", data: 5 }, { sessionId: "a\n", data: "x" }, { sessionId: "a", data: "x", appendNewline: "yes" }, { sessionId: "a", data: "x", extra: 1 }, { sessionId: "a", data: "x".repeat(MAX_INPUT_CHARS + 1) }, { sessionId: "a".repeat(201), data: "x" }]) {
      const r = parseInput(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
    expect(parseInput({ sessionId: "a", data: "x".repeat(MAX_INPUT_CHARS) }).ok).toBe(true);
  });
});

describe("utf8Bytes", () => {
  it("counts like an encoder", () => {
    expect(utf8Bytes("abc")).toBe(3);
    expect(utf8Bytes("é")).toBe(2);
    expect(utf8Bytes("€")).toBe(3);
    expect(utf8Bytes("😀")).toBe(4);
    expect(utf8Bytes("\ud800")).toBe(3);
  });
});

/** A fake worker context: `host.pty list` answers `sessions`, every call and log line is recorded. */
function fake(sessions: unknown) {
  const calls: { cap: string; method: string; args: unknown }[] = [];
  const logs: string[] = [];
  const ctx = { cap: async (cap: string, method: string, args: unknown) => { calls.push({ cap, method, args }); return method === "list" ? sessions : {}; }, log: (...a: unknown[]) => { logs.push(a.map(String).join(" ")); } } as unknown as WorkerCtx;
  return { ctx, calls, logs, writes: () => calls.filter((c) => c.method === "write") };
}

describe("terminal.input.v1", () => {
  const run = (input: unknown, f: ReturnType<typeof fake>) => (worker["terminal.input.v1"] as (i: unknown, c: WorkerCtx) => Promise<unknown>)(input, f.ctx);
  it("writes { id, data } to a running session", async () => {
    const f = fake([{ id: "pty_1", status: "running" }]);
    expect(await run({ sessionId: "pty_1", data: "ls", appendNewline: true }, f)).toEqual({ ok: true, sessionId: "pty_1", bytes: 3 });
    expect(f.writes()).toEqual([{ cap: "host.pty", method: "write", args: { id: "pty_1", data: "ls\r" } }]);
  });
  it("accepts the { sessions } list shape", async () => {
    const f = fake({ sessions: [{ id: "pty_1", status: "running" }] });
    await run({ sessionId: "pty_1", data: "x" }, f);
    expect(f.writes()).toHaveLength(1);
  });
  it("rejects an unknown session without writing", async () => {
    const f = fake([{ id: "pty_1", status: "running" }]);
    await expect(run({ sessionId: "nope", data: "x" }, f)).rejects.toThrow(/nope/);
    expect(f.writes()).toEqual([]);
  });
  it("rejects an ended session without writing", async () => {
    const f = fake([{ id: "pty_1", status: "exited", exitCode: 0 }]);
    await expect(run({ sessionId: "pty_1", data: "x" }, f)).rejects.toThrow(/ended/);
    expect(f.writes()).toEqual([]);
  });
  it("never logs the data", async () => {
    const f = fake([{ id: "pty_1", status: "running" }]);
    await run({ sessionId: "pty_1", data: "hunter2-secret" }, f);
    expect(f.logs.length).toBeGreaterThan(0);
    expect(f.logs.join("\n")).not.toContain("hunter2");
    expect(f.logs.join("\n")).toContain("pty_1");
  });
  it("is declared as a worker action that reaches outside Mini, like running a command, and the manifest is valid", () => {
    expect(manifest.actions.find((a) => a.id === "terminal.input.v1")).toMatchObject({ sideEffect: "external", handler: "worker" });
    expect(checkManifest(manifest as never)).toEqual([]);
  });
});
