import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { afterCommand, CLEAR_LINE, parseFollow, parseMark, parseTask, reusable, SCROLLBACK_MAX, TASK_OUTPUT_BYTES, taskName } from "../src/task";
import worker from "../src/worker";

afterEach(() => vi.useRealTimers());
const free = { id: "pty_1", status: "running", customName: "npm test", shellIntegration: true, commandRunning: false, commandsEnded: 3, cwd: "/w", startCwd: "/w" };

/** A host whose sessions a test changes by hand; each `after` runs once its time has come. */
function host(sessions: Record<string, unknown>[], settings: Record<string, unknown> = {}) {
  const calls: { op: string; args: Record<string, unknown> }[] = [];
  const h = {
    sessions, calls, text: "", bytes: 100,
    ctx: { log: () => {}, settings, cap: async (_c: string, op: string, args: Record<string, unknown>) => {
      calls.push({ op, args });
      if (op === "list") return { sessions: h.sessions };
      if (op === "snapshot") return { text: h.text, bytes: h.bytes };
      if (op === "spawn") { const s = { ...free, id: "pty_9", customName: args.name, commandsEnded: 0, shellIntegration: false, cwd: args.cwd ?? "/w", startCwd: args.cwd ?? "/w" }; h.sessions = [...h.sessions, s]; return s; }
      return {};
    } } as unknown as WorkerCtx,
    of: (op: string) => calls.filter((c) => c.op === op).map((c) => c.args),
  };
  return h;
}
type Fn = (i: unknown, c: WorkerCtx) => Promise<Record<string, unknown>>;
const run = worker["terminal.task.run.v1"] as unknown as Fn, follow = worker["terminal.task.follow.v1"] as unknown as Fn, show = worker["terminal.session.open.v1"] as unknown as Fn;

describe("terminal.task.run.v1", () => {
  it("takes the session of another command only when that one is named, and renames it", async () => {
    const h = host([{ ...free }]);
    expect(await run({ command: "npm run lint", sessionId: "pty_1", earlier: "npm test" }, h.ctx)).toMatchObject({ started: true, sessionId: "pty_1", reused: true });
    expect(h.of("rename")).toEqual([{ id: "pty_1", name: "npm run lint" }]);
    expect(h.of("spawn")).toEqual([]);
    // A tab the person gave a name of their own, or one that is busy, is left alone.
    for (const s of [{ ...free, customName: "mine" }, { ...free, commandRunning: true }]) {
      const o = host([s]);
      expect(await run({ command: "npm run lint", sessionId: "pty_1", earlier: "npm test", onlyThere: true }, o.ctx)).toMatchObject({ started: false, why: "busy" });
      expect(o.of("rename")).toEqual([]);
    }
    expect(parseTask({ command: "a", earlier: "b" }).ok).toBe(false);
  });
  it("starts a session named after the command, waits for its prompt and types the line once", async () => {
    vi.useFakeTimers();
    const h = host([]);
    const p = run({ command: "npm test", cwd: "/w/web" }, h.ctx);
    await vi.advanceTimersByTimeAsync(250);
    expect(h.of("write")).toEqual([]);
    h.sessions = h.sessions.map((s) => ({ ...s, shellIntegration: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(await p).toEqual({ started: true, sessionId: "pty_9", mark: "0:100", cwd: "/w/web", shellIntegration: true, reused: false });
    expect(h.of("spawn")).toEqual([{ cols: 120, rows: 30, cwd: "/w/web", name: "npm test", shellIntegration: true }]);
    expect(h.of("write")).toEqual([{ id: "pty_9", data: "npm test\r" }]);
  });
  it("takes its own session again, with a clean line", async () => {
    const h = host([{ ...free }]);
    expect(await run({ command: "npm test", sessionId: "pty_1" }, h.ctx)).toMatchObject({ sessionId: "pty_1", mark: "3:100", reused: true });
    expect(h.of("spawn")).toEqual([]);
    expect(h.of("write")).toEqual([{ id: "pty_1", data: `${CLEAR_LINE}npm test\r` }]);
  });
  it.each([
    ["busy", { commandRunning: true }], ["renamed", { customName: "mine" }], ["in another folder", { cwd: "/w/other" }], ["ended", { status: "exited" }],
    ["an agent's", { agent: { id: "claude" } }], ["not saying what it does", { shellIntegration: false }],
  ])("never types into a session that is %s", async (_why, change) => {
    expect(reusable({ ...free, ...change }, "npm test")).toBe(false);
    vi.useFakeTimers();
    const h = host([{ ...free, ...change }]);
    const p = run({ command: "npm test", sessionId: "pty_1" }, h.ctx);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await p).toMatchObject({ sessionId: "pty_9", reused: false });
  });
  it("asked to run only there, it says why it did not and starts nothing", async () => {
    for (const [list, why] of [[[{ ...free, commandRunning: true }], "busy"], [[{ ...free, status: "exited" }], "closed"], [[], "closed"]] as const) {
      const h = host([...list]);
      expect(await run({ command: "npm test", sessionId: "pty_1", onlyThere: true }, h.ctx)).toMatchObject({ started: false, why });
      expect(h.calls.every((c) => c.op === "list")).toBe(true);
    }
    expect(parseTask({ command: "a", onlyThere: true }).ok).toBe(false);
  });
  it("with shell integration off it runs at once and says that nobody will know the end", async () => {
    const h = host([], { shellIntegration: false });
    expect(await run({ command: "ls" }, h.ctx)).toMatchObject({ shellIntegration: false });
    expect(h.of("spawn")[0]).toMatchObject({ shellIntegration: false });
  });
  it("types nothing when the new shell ends before its prompt", async () => {
    vi.useFakeTimers();
    const h = host([]);
    const p = run({ command: "ls" }, h.ctx).catch((e: Error) => e.message);
    h.sessions = [];
    await vi.advanceTimersByTimeAsync(50);
    h.sessions = [];
    await vi.advanceTimersByTimeAsync(200);
    expect(await p).toMatch(/ended before/);
    expect(h.of("write")).toEqual([]);
  });
  it("answers that no shell came up, as something to put right and not as a broken app", async () => {
    vi.useFakeTimers();
    const h = host([]), p = run({ command: "ls" }, h.ctx).catch((e: unknown) => e);
    h.sessions = [];
    await vi.advanceTimersByTimeAsync(50);
    h.sessions = [];
    await vi.advanceTimersByTimeAsync(200);
    expect(await p).toMatchObject({ code: "conflict", message: expect.stringMatching(/ended before/) });
  });
  it("refuses what is not one plain line", async () => {
    for (const bad of [null, {}, { command: " " }, { command: "a\nb" }, { command: "a\x03" }, { command: "rm impor\t" }, { command: "a", cwd: "" }, { command: "a", other: 1 }, { command: "a", sessionId: 3 }]) expect(parseTask(bad).ok).toBe(false);
  });
});

describe("terminal.task.run.v1 with waitSeconds", () => {
  it("answers with the exit code and the output when the command ends in time", async () => {
    vi.useFakeTimers();
    const h = host([{ ...free }]);
    const p = run({ command: "npm test", sessionId: "pty_1", waitSeconds: 30 }, h.ctx);
    await vi.advanceTimersByTimeAsync(100);
    h.sessions = [{ ...free, commandsEnded: 4, lastExitCode: 2 }];
    h.text = "$ npm test\nboom\n"; h.bytes = 160;
    await vi.advanceTimersByTimeAsync(400);
    expect(await p).toMatchObject({ started: true, sessionId: "pty_1", mark: "3:100", state: "finished", exitCode: 2, output: "$ npm test\nboom" });
  });

  it("says it is still running when the wait is over, with the mark to follow it by", async () => {
    vi.useFakeTimers();
    const h = host([{ ...free }]);
    const p = run({ command: "npm test", sessionId: "pty_1", waitSeconds: 1 }, h.ctx);
    h.sessions = [{ ...free, commandRunning: true }];
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await p).toMatchObject({ started: true, mark: "3:100", state: "running", exitCode: null });
  });

  it("still tells how a command ended in a shell that took long to start", async () => {
    vi.useFakeTimers();
    const at = async (shell: string) => {
      const h = host([]), cap = h.ctx.cap as unknown as (...a: unknown[]) => Promise<Record<string, unknown>>;
      h.ctx.cap = (async (...a: unknown[]) => { const r = await cap(...a); return a[1] === "spawn" ? (h.sessions = h.sessions.map((s) => ({ ...s, shell })))[0] : r; }) as typeof h.ctx.cap;
      let done = false;
      const p = run({ command: "npm test", waitSeconds: 30 }, h.ctx).finally(() => { done = true; });
      await vi.advanceTimersByTimeAsync(7_000);
      return { h, p, done };
    };
    const slow = await at("/bin/zsh");
    expect(slow.h.of("write")).toEqual([{ id: "pty_9", data: "npm test\r" }]);
    slow.h.sessions = slow.h.sessions.map((s) => ({ ...s, shellIntegration: true, commandsEnded: 1, lastExitCode: 1 }));
    slow.h.text = "$ npm test\nboom\n"; slow.h.bytes = 160;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await slow.p).toMatchObject({ state: "finished", exitCode: 1, output: "$ npm test\nboom", shellIntegration: true });
    // One that never tells is not waited for.
    const mute = await at("/bin/dash");
    expect(mute.done).toBe(true);
    expect(await mute.p).toMatchObject({ shellIntegration: false });
  });
  // What bash says of `echo "it`, and of `echo hi )`: a prompt comes back, or asks for more, and no start or end is told.
  it.each([
    ["a mistake in it", "$ npm test\nbash: syntax error near unexpected token `)'\n$ ", []],
    ["a quote left open, which it takes away again", "$ npm test\n> ", [{ id: "pty_1", data: "\x03" }]],
  ])("does not wait for a line that the shell never ran: one with %s", async (_what, text, after) => {
    vi.useFakeTimers();
    const s = { ...free, foreground: null, commandStartedAt: 5 }, h = host([s]);
    h.text = text;
    const p = run({ command: "npm test", sessionId: "pty_1", waitSeconds: 30 }, h.ctx);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await p).toMatchObject({ state: "finished", exitCode: null, output: text.trimEnd(), note: expect.stringContaining("never said that it ran this line") });
    expect(h.of("write").slice(1)).toEqual(after);
  });
  it("goes on waiting for a program the shell did not name, and says no more than that it is over when it is", async () => {
    vi.useFakeTimers();
    const h = host([{ ...free, foreground: { name: "node" } }]);
    let over = false;
    const p = run({ command: "npm test", sessionId: "pty_1", waitSeconds: 30 }, h.ctx).finally(() => { over = true; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(over).toBe(false);
    h.sessions = [{ ...free, foreground: null }];
    await vi.advanceTimersByTimeAsync(5_000);
    const r = await p;
    expect(r).toMatchObject({ state: "finished", exitCode: null });
    expect(r).not.toHaveProperty("note");
    expect(h.of("write")).toHaveLength(1);
  });

  it("waits for an agent that does not say, and not when it asks for 0", async () => {
    vi.useFakeTimers();
    for (const actor of [{ kind: "agent", runId: "r", appId: "a" }, { kind: "external", agentId: "e", name: "E" }] as const) {
      const h = host([{ ...free }]);
      const ctx = { ...h.ctx, actor } as WorkerCtx;
      const p = run({ command: "npm test", sessionId: "pty_1" }, ctx);
      await vi.advanceTimersByTimeAsync(100);
      h.sessions = [{ ...free, commandsEnded: 4, lastExitCode: 0 }];
      await vi.advanceTimersByTimeAsync(400);
      expect(await p).toMatchObject({ state: "finished", exitCode: 0 });
      expect(await run({ command: "npm test", sessionId: "pty_1", waitSeconds: 0 }, { ...host([{ ...free }]).ctx, actor } as WorkerCtx)).not.toHaveProperty("state");
    }
  });

  it("returns at once without it, and refuses a wait that is not a number", async () => {
    const h = host([{ ...free }]);
    expect(await run({ command: "npm test", sessionId: "pty_1" }, h.ctx)).not.toHaveProperty("state");
    expect(parseTask({ command: "a", waitSeconds: "2" }).ok).toBe(false);
  });
});

it("covers what looks like a password or a key in what it hands over, for everyone but the Editor that shows the person their own run", async () => {
  const text = `$ npm test\nAPI_TOKEN=abc123def456\nUnexpected token: '}'\n-----BEGIN PRIVATE KEY-----\n${"MIIEvQIBADANBgkqhkiG9w0BAQEFAASC".repeat(2)}\n-----END PRIVATE KEY-----`;
  const h = host([{ ...free, commandsEnded: 4, lastExitCode: 1 }]);
  h.text = text; h.bytes = 100 + text.length;
  const as = (actor: unknown) => ({ ...h.ctx, actor }) as WorkerCtx, at = { sessionId: "pty_1", mark: "3:100" };
  for (const actor of [undefined, { kind: "agent" }, { kind: "external" }, { kind: "user" }, { kind: "app", appId: "dev.mini.recipes" }]) {
    const said = await follow(at, as(actor));
    expect(said).toMatchObject({ covered: true, exitCode: 1 });
    expect(said.output).toContain("API_TOKEN=[covered]");
    expect(said.output).not.toMatch(/abc123|MIIEv/);
  }
  expect(await follow(at, as({ kind: "app", appId: "dev.mini.editor" }))).toMatchObject({ covered: false, output: text });
  for (const id of ["terminal.run.v1", "terminal.task.run.v1", "terminal.task.follow.v1", "terminal.output.v1"]) {
    const a = manifest.actions.find((x) => x.id === id) as { description: string; output: { properties: Record<string, unknown> } };
    expect([id, a.output.properties.covered, a.description.includes("reads [covered]")]).toEqual([id, { type: "boolean" }, true]);
  }
});

describe("terminal.task.follow.v1", () => {
  it("waits for the end and hands over this command's output and exit code only", async () => {
    vi.useFakeTimers();
    const h = host([{ ...free, commandRunning: true, commandsEnded: 3 }]);
    const p = follow({ sessionId: "pty_1", mark: "3:100" }, h.ctx);
    await vi.advanceTimersByTimeAsync(1_000);
    h.sessions = [{ ...free, commandsEnded: 4, lastExitCode: 2 }]; h.text = "$ npm test\nboom\n"; h.bytes = 160;
    await vi.advanceTimersByTimeAsync(300);
    expect(await p).toEqual({ state: "finished", exitCode: 2, output: "$ npm test\nboom", truncated: false, covered: false });
    expect(h.of("snapshot").at(-1)).toEqual({ id: "pty_1", maxBytes: 60 });
  });
  it("says it still runs when the wait is over, having looked less and less often", async () => {
    vi.useFakeTimers();
    const h = host([{ ...free, commandRunning: true }]);
    const p = follow({ sessionId: "pty_1", mark: "3:100", waitSeconds: 55 }, h.ctx);
    await vi.advanceTimersByTimeAsync(56_000);
    expect(await p).toMatchObject({ state: "running", exitCode: null });
    h.text = "$ npm test\nOverwrite? (y/n)"; h.bytes = 160;
    expect(await follow({ sessionId: "pty_1", mark: "3:100", waitSeconds: 0 }, h.ctx)).toEqual({ state: "running", exitCode: null, output: "$ npm test\nOverwrite? (y/n)", truncated: false, covered: false });
    h.bytes = 100_000;
    expect(await follow({ sessionId: "pty_1", mark: "3:100", waitSeconds: 0 }, h.ctx)).toMatchObject({ state: "running", output: "Overwrite? (y/n)" });
    expect(h.of("snapshot").at(-1)).toEqual({ id: "pty_1", maxBytes: 4096 });
    expect(h.of("list").length).toBeLessThan(95);
  });
  it("says the session is closed", async () => {
    expect(await follow({ sessionId: "pty_1", mark: "3:100" }, host([]).ctx)).toMatchObject({ state: "closed" });
    expect(await follow({ sessionId: "pty_1", mark: "3:100" }, host([{ ...free, status: "exited" }]).ctx)).toMatchObject({ state: "closed" });
  });
  it("hands over what a command that ended its shell printed, and the code the shell ended with", async () => {
    const h = host([{ ...free, status: "exited", exitCode: 1 }]);
    h.text = "$ npm test || exit 1\nboom\n"; h.bytes = 160;
    expect(await follow({ sessionId: "pty_1", mark: "3:100" }, h.ctx)).toEqual({ state: "closed", exitCode: 1, output: "$ npm test || exit 1\nboom", truncated: false, covered: false });
    // Closed after it had finished: it finished.
    h.sessions = [{ ...free, status: "exited", exitCode: 129, commandsEnded: 4, lastExitCode: 0 }];
    expect(await follow({ sessionId: "pty_1", mark: "3:100" }, h.ctx)).toMatchObject({ state: "finished", exitCode: 0 });
  });
  it("says that the session is closed, with what it had printed, when its tab goes while the last of it is read", async () => {
    vi.useFakeTimers();
    const h = host([{ ...free, status: "exited", exitCode: 129 }]), cap = h.ctx.cap as unknown as (...a: unknown[]) => Promise<unknown>;
    h.text = "$ npm test\nboom\n"; h.bytes = 160;
    let gone = false;
    h.ctx.cap = (async (...a: unknown[]) => { if (gone && a[1] === "snapshot") throw new Error("no such terminal session"); return cap(...a); }) as typeof h.ctx.cap;
    const p = follow({ sessionId: "pty_1", mark: "3:100" }, h.ctx).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(100);
    gone = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await p).toEqual({ state: "closed", exitCode: 129, output: "$ npm test\nboom", truncated: false, covered: false });
  });
  it("does not pass off a later command's exit code", async () => {
    expect(await follow({ sessionId: "pty_1", mark: "1:100" }, host([{ ...free, lastExitCode: 0 }]).ctx)).toMatchObject({ state: "finished", exitCode: null });
  });
  it("finds the start by the typed line once older output is gone", async () => {
    const h = host([{ ...free, commandsEnded: 4, lastExitCode: 1 }]);
    h.bytes = SCROLLBACK_MAX; h.text = "old\n$ npm test\nnew\n$ ";
    expect(await follow({ sessionId: "pty_1", mark: `3:${SCROLLBACK_MAX}` }, h.ctx)).toMatchObject({ output: "new\n$", truncated: false });
    expect(h.of("snapshot").at(-1)?.maxBytes).toBe(TASK_OUTPUT_BYTES);
  });
  it("refuses a mark it did not make", async () => {
    await expect(follow({ sessionId: "pty_1", mark: "x" }, host([{ ...free }]).ctx)).rejects.toMatchObject({ message: expect.stringMatching(/mark/), code: "invalid_input" });
    expect(parseMark("3:4")).toEqual({ ended: 3, bytes: 4 });
    for (const bad of [null, {}, { sessionId: "a" }, { sessionId: "a", mark: "1:1", waitSeconds: "2" }, { sessionId: "a", mark: "1:1", x: 1 }]) expect(parseFollow(bad).ok).toBe(false);
  });
});

describe("a long log", () => {
  /** A host that kept `kept`, and hands over the end of it that is asked for, as the real one does. */
  const long = (kept: string, change: Record<string, unknown> = {}) => {
    const h = host([{ ...free, commandsEnded: 4, lastExitCode: 1, ...change }]), cap = h.ctx.cap as unknown as (...a: unknown[]) => Promise<unknown>;
    kept = kept.slice(-SCROLLBACK_MAX);
    h.ctx.cap = (async (c: string, op: string, a: { maxBytes?: number }) => {
      const r = await cap(c, op, a);
      // A carriage return starts its line again: only what was written last is left of it.
      return op === "snapshot" ? { bytes: kept.length, text: kept.slice(-(a.maxBytes ?? 0)).split("\n").map((l) => l.split("\r").at(-1)).join("\n") } : r;
    }) as typeof h.ctx.cap;
    return h;
  };
  const before = "x".repeat(98) + "$ ", at = { sessionId: "pty_1", mark: "3:100" };
  const said = async (h: ReturnType<typeof long>, input: object = at) => (await follow({ waitSeconds: 0, ...input }, h.ctx)) as { state: string; output: string; truncated: boolean };

  it("is not cut at a line of its own that names the command", async () => {
    const h = long(`${before}npm test\n${"a line\n".repeat(60_000)}the failure\nTo try again: npm test\n$ `);
    const r = await said(h);
    expect(r.output.endsWith("a line\nthe failure\nTo try again: npm test\n$")).toBe(true);
    expect(r.output.length).toBeGreaterThan(200_000);
    expect(r.truncated).toBe(true);
  });
  it("with older output gone, begins at the typed line and not where the output names the command", async () => {
    const full = `${"old\n".repeat(SCROLLBACK_MAX / 4)}$ npm test\nRe-run npm test with --verbose\nthe failure\n$ `;
    expect(await said(long(full), { sessionId: "pty_1", mark: `3:${SCROLLBACK_MAX}` })).toMatchObject({ output: "Re-run npm test with --verbose\nthe failure\n$", truncated: false });
  });
  it("shows where a progress bar is that has drawn over itself many times", async () => {
    const bar = Array.from({ length: 900 }, (_, i) => `\rDownloading ${i} of 1000`).join("");
    expect(await said(long(`${before}npm test\n${bar}`, { commandsEnded: 3, commandRunning: true }))).toMatchObject({ state: "running", output: "npm test\nDownloading 899 of 1000" });
  });
  it("hands over the end of one very long line, with the secrets in it covered", async () => {
    const r = await said(long(`${before}npm test\n{"list":[${'"word",'.repeat(45_000)}"end"],"apiToken":"abc123def456"}\n$ `));
    expect(r.output.endsWith('"word","end"],"apiToken":"[covered]"}\n$')).toBe(true);
    expect(r.output.length).toBeLessThanOrEqual(TASK_OUTPUT_BYTES);
    expect(r.truncated).toBe(true);
    // The value itself is what is long: no end of it is handed over.
    const key = await said(long(`${before}npm test\nAPI_TOKEN=${"k9".repeat(140_000)}\n$ `));
    expect(key).toMatchObject({ output: "npm test\nAPI_TOKEN=[covered]\n$", covered: true });
  });
});

it("the output of a cut log", () => {
  expect(afterCommand("half a line\nmore\nend", "npm test", true)).toEqual({ text: "more\nend", truncated: true, lost: 11 });
  expect(taskName("x".repeat(200))).toHaveLength(80);
  expect(afterCommand(`a\n$ ${"x".repeat(200)}\nout`, taskName("x".repeat(200)), true)).toMatchObject({ text: "out", truncated: false });
});

it("terminal.session.open.v1 opens its own view at the session, and says when it is closed", async () => {
  const h = host([{ ...free }]);
  expect(await show({ sessionId: "pty_1" }, h.ctx)).toEqual({ shown: true });
  expect(h.of("open")).toEqual([{ viewId: "main", params: { sessionId: "pty_1" } }]);
  await expect(show({ sessionId: "pty_2" }, h.ctx)).rejects.toMatchObject({ message: "That terminal session is closed.", code: "not_found" });
});

it("the manifest says what each one does", () => {
  const of = (id: string) => manifest.actions.find((a) => a.id === id) as { sideEffect: string; handler: string; input: unknown; preview?: unknown };
  expect(of("terminal.task.run.v1")).toMatchObject({ sideEffect: "external", handler: "worker" });
  expect(of("terminal.task.follow.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  expect(of("terminal.session.open.v1")).toMatchObject({ sideEffect: "local", handler: "worker" });
  for (const id of ["terminal.task.run.v1", "terminal.session.open.v1"]) expect(checkActionPreview(of(id).preview, of(id).input).ok).toBe(true);
});
