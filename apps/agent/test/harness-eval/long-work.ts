// Long jobs that go wrong halfway: each one is what a person would call "it gave up" or "it forgot". The model is
// scripted, the storage has the host's own limit on one value, and time is simulated, so every job runs in moments.
import { expect, vi } from "vitest";
import { runTurn } from "../../src/core/loop";
import { findInterruptedRuns, resumeRun } from "../../src/core/resume";
import { AgentStore, MemoryKv } from "../../src/core/store";
import type { AgentPlatform, CompleteRequest, ContentBlock, ModelChunk, RunOptions } from "../../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "../fake";
import type { Evaluation, Scenario } from "./fixture";

const HOST_VALUE_LIMIT = 1024 * 1024;

/** Storage that takes at most 1 MiB in one value, as the host's does (crates/mini-caps/src/kv.rs). */
export class HostKv extends MemoryKv {
  largest = 0;
  private check(key: string, value: unknown) {
    const size = value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).byteLength;
    this.largest = Math.max(this.largest, size);
    if (size > HOST_VALUE_LIMIT) throw Object.assign(new Error(`The value of ${key.split(":")[0]} is too large (at most 1 MiB)`), { code: "invalid_input" });
  }
  override async compareExchange(key: string, expected: unknown, replacement: unknown) { this.check(key, replacement); return super.compareExchange(key, expected, replacement); }
  override async set(key: string, value: unknown) { this.check(key, value); return super.set(key, value); }
}

/** Runs `work` while simulated time passes, so a wait of minutes takes moments. Answers with how long it took in there. */
export async function inTime<T>(work: () => Promise<T>, most = 20 * 60_000): Promise<{ value: T; ms: number }> {
  vi.useFakeTimers();
  try {
    const from = Date.now();
    let settled = false;
    const running = work().finally(() => { settled = true; });
    running.catch(() => undefined);
    while (!settled && Date.now() - from < most) await vi.advanceTimersByTimeAsync(500);
    if (!settled) throw new Error("The job did not end");
    return { value: await running, ms: Date.now() - from };
  } finally {
    vi.useRealTimers();
  }
}

const blocks = (req: CompleteRequest): ContentBlock[] => req.messages.flatMap((m) => (typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content));
export const seen = (req: CompleteRequest): string => JSON.stringify([req.messages, req.tail]);
const fail = (message: string, extra: object = {}): never => { throw Object.assign(new Error(message), extra); };
const job = (e: Evaluation, p: FakePlatform, options: Partial<RunOptions> = {}, prompt = "Go through every file and write the report") => {
  e.watch(p);
  return inTime(() => runTurn(p, { text: prompt, options: opts({ maxSteps: 200, ...options }) }));
};
const read = (i: number, extra: object = {}): ModelChunk[] => [tool(`r${i}`, "files__read__v1", { path: `part-${i}.md`, ...extra }), done("tool_use")];
const reader = (script: Script[], output: (n: number) => unknown = (n) => ({ text: `part ${n}` })) =>
  new FakePlatform({ actions: [action("files.read.v1"), action("files.write.v1", "local")], script, invoke: (_a, _i, n) => ({ status: "ok", output: output(n) }) });
/** Finished with its whole answer: what the person asked for, not a stop with a reason. */
const finished = (e: Evaluation, r: Awaited<ReturnType<typeof runTurn>>, answer: string) => {
  // Failures of the scripted model are part of these jobs, so only the run's own end is recorded.
  e.stopReasons.push(r.run.reason ?? r.run.status);
  expect({ status: r.run.status, reason: r.run.reason, error: r.run.error }).toEqual({ status: "done", reason: "end_turn", error: undefined });
  expect(r.text).toContain(answer);
};

export const scenarios: Scenario[] = [
  { name: "long work / the connection is gone for a minute", run: async (e) => {
    let back = 0;
    const p = reader([read(1), read(2)]);
    const complete = p.complete.bind(p);
    p.complete = async function* (req) {
      if (p.requests.length >= 2) {
        back ||= Date.now() + 60_000;
        if (Date.now() < back) fail("fetch failed");
        yield text("The report"); yield done(); return;
      }
      yield* complete(req);
    };
    const { value } = await job(e, p);
    finished(e, value, "The report");
    expect(p.invocations).toHaveLength(2);
  } },
  { name: "long work / the provider asks to wait 45 seconds", run: async (e) => {
    let from = 0;
    const p = reader([read(1), () => { from = Date.now(); return fail("Too many requests", { code: "rate_limited", retryAfterMs: 45_000 }); }, () => (Date.now() - from < 45_000 ? fail("Too many requests", { code: "rate_limited", retryAfterMs: 45_000 }) : [text("The report"), done()])]);
    const { value } = await job(e, p);
    finished(e, value, "The report");
  } },
  { name: "long work / a reply breaks off while it writes a tool call", run: async (e) => {
    const p = reader([]);
    let n = 0;
    p.complete = async function* () {
      n++;
      if (n === 1) { yield { type: "tool_use_start", id: "w", name: "files__write__v1" } as never; yield { type: "tool_use_delta", id: "w", delta: "{\"path\":\"a" } as never; fail("connection reset"); }
      if (n === 2) { yield tool("w2", "files__write__v1", { path: "a.md", content: "x" }); yield done("tool_use"); return; }
      yield text("The report"); yield done();
    };
    const { value } = await job(e, p);
    finished(e, value, "The report");
    // Written once. What was there is read first, so that it can be put back, and what is there now after it (core/change-held.ts).
    expect(p.invocations.map((i) => i.action)).toEqual(["files.read.v1", "files.write.v1", "files.read.v1"]);
  } },
  { name: "long work / one job fills the model's window", run: async (e) => {
    const WINDOW = 16_000;
    const limit = (s: ModelChunk[]): Script => (req) => {
      if (JSON.stringify(req).length / 3.5 > WINDOW) fail("prompt is too long: maximum context length exceeded", { status: 400 });
      return s;
    };
    const parts = 70;
    const p = reader([], (n) => ({ text: `part ${n}: ${"fact ".repeat(200)}` }));
    let next = 1;
    p.complete = async function* (req) {
      p.requests.push(JSON.parse(JSON.stringify(req)));
      if (!req.tools?.length) { yield text(`- The task is under way; parts up to ${next - 1} are read`); yield done(); return; }
      const chunks = (limit(next <= parts ? read(next) : [text("The report"), done()]) as (r: CompleteRequest) => ModelChunk[])(req);
      next++;
      yield* chunks;
    };
    const { value } = await job(e, p, { contextWindow: WINDOW });
    finished(e, value, "The report");
    expect(p.invocations).toHaveLength(parts);
    expect(seen(p.requests.at(-1)!)).toContain("Go through every file and write the report");
  } },
  { name: "long work / a window nobody told Mini about", run: async (e) => {
    const p = reader([], (n) => ({ text: `part ${n}: ${"fact ".repeat(200)}` }));
    let next = 1;
    p.complete = async function* (req) {
      if (!req.tools?.length) { yield text("- Parts are being read"); yield done(); return; }
      if (JSON.stringify(req.messages).length > 40_000) fail("prompt is too long: maximum context length exceeded", { status: 400 });
      yield* next <= 60 ? read(next++) : [text("The report"), done()];
    };
    const { value } = await job(e, p);
    finished(e, value, "The report");
  } },
  { name: "long work / 90 files written in one job", run: async (e) => {
    const files = 90;
    const p = reader([...Array.from({ length: files }, (_, i): Script => [tool(`w${i}`, "files__write__v1", { path: `part-${i}.md`, content: `line ${i}\n`.repeat(900) }), done("tool_use")]), [text("The report"), done()]],
      (n) => ({ ok: true, log: `written ${n} `.repeat(500) }));
    const kv = new HostKv();
    p.store = kv;
    const { value } = await job(e, p, { contextWindow: 1_000_000 });
    finished(e, value, "The report");
    expect(kv.largest).toBeLessThan(HOST_VALUE_LIMIT);
    // The record still says every step it took.
    expect((await new AgentStore(kv).getRun(value.run.id))?.steps.filter((s) => s.kind === "tool" && s.status === "ok")).toHaveLength(files);
  } },
  { name: "long work / 60 long pages read into a very large window", run: async (e) => {
    const p = reader([...Array.from({ length: 60 }, (_, i): Script => read(i)), [text("The report"), done()]], (n) => `page ${n} ${"word ".repeat(4_200)}`);
    const kv = new HostKv();
    p.store = kv;
    const { value } = await job(e, p, { contextWindow: 1_000_000 });
    finished(e, value, "The report");
    expect(kv.largest).toBeLessThan(HOST_VALUE_LIMIT);
  } },
  { name: "long work / a long answer is cut at its length limit", run: async (e) => {
    const p = reader([read(1), [text("The first half of the report, and "), done("max_tokens")], [text("the second half."), done()]]);
    const { value } = await job(e, p);
    finished(e, value, "The first half of the report, and the second half.");
  } },
  { name: "long work / the model stops with most of its checklist open", run: async (e) => {
    const list = (states: string[]) => tool("t", "todo", { items: states.map((status, i) => ({ text: `Part ${i + 1}`, status })) });
    const p = reader([
      [list(["pending", "pending", "pending", "pending"]), done("tool_use")], read(1), [list(["done", "pending", "pending", "pending"]), done("tool_use")],
      [text("I have started on the report."), done()],
      (req) => (/checklist/i.test(seen({ ...req, messages: req.messages.slice(-1) })) ? read(2) : [text("I have started on the report."), done()]),
      read(3), read(4), [list(["done", "done", "done", "done"]), done("tool_use")], [text("The report"), done()],
    ]);
    const { value } = await job(e, p);
    finished(e, value, "The report");
    expect(p.invocations).toHaveLength(4);
  } },
  { name: "long work / Mini closes while the model is answering", run: async (e) => {
    const p = reader([read(1)]);
    const disk = new MemoryKv();
    let runId = "";
    const complete = p.complete.bind(p);
    p.complete = async function* (req) {
      if (p.requests.length < 1) { yield* complete(req); return; }
      disk.data = structuredClone(p.store.data);
      yield text("The"); yield done();
    };
    e.watch(p);
    await runTurn(p, { text: "Write the report", options: opts({ provider: "anthropic" }), onRun: (r) => { runId = r.id; } });
    const next = reader([[text("The report"), done()]]);
    next.store = disk; e.watch(next);
    const store = new AgentStore(disk);
    const saved = await store.getRun(runId);
    await findInterruptedRuns(store, (saved?.resume?.heartbeatAt ?? 0) + 30_001);
    finished(e, await resumeRun(next, runId), "The report");
    expect(next.asked).toHaveLength(0);
    expect(next.invocations).toHaveLength(0);
  } },
  { name: "long work / Mini closes while a change is being made", run: async (e) => {
    // Whatever the host says of the change it was cut off in, the file is written once.
    for (const [state, writes] of [["done", 0], ["not_started", 1], ["unknown", 0]] as const) {
      const p = reader([[tool("w", "files__write__v1", { path: "report.md", content: "x" }), done("tool_use")]]);
      const disk = new MemoryKv();
      let runId = "", cut = () => {};
      const closed = new Promise<void>((r) => { cut = r; });
      p.invokeImpl = (id) => {
        if (id !== "files.write.v1") return { status: "ok", output: { text: "" } };
        disk.data = structuredClone(p.store.data); cut();
        return new Promise(() => {});
      };
      const stop = new AbortController();
      void runTurn(p, { text: "Write the report", options: opts({ provider: "anthropic" }), signal: stop.signal, onRun: (r) => { runId = r.id; } }).catch(() => undefined);
      await closed; stop.abort();
      const next = reader(state === "unknown" ? [read(1), [text("The report"), done()]] : [[text("The report"), done()]]);
      next.invokeImpl = () => ({ status: "ok", output: { text: "x" } }); // what was written, read back
      next.store = disk; next.callOutcome = async () => (state === "done" ? { state, outcome: "ok" } : { state });
      e.watch(next);
      const store = new AgentStore(disk);
      await findInterruptedRuns(store, ((await store.getRun(runId))?.resume?.heartbeatAt ?? 0) + 30_001);
      finished(e, await resumeRun(next, runId, { byItself: true }), "The report");
      expect(next.invocations.filter((i) => i.action === "files.write.v1")).toHaveLength(writes);
    }
  } },
  { name: "long work / the list of tools fails to load once", run: async (e) => {
    const p = reader([(req) => (req.tools?.some((t) => t.name === "files__read__v1") ? read(1) : [text("I cannot read anything"), done()]), [text("The report"), done()]]);
    let n = 0;
    p.listTools = async () => (n++ === 0 ? fail("The request timed out", { code: "timeout" }) : p.actions);
    const { value } = await job(e, p);
    finished(e, value, "The report");
    expect(p.invocations).toHaveLength(1);
  } },
  { name: "long work / a read times out once", run: async (e) => {
    const p = reader([read(1), (req) => (seen(req).includes("Error (timeout)") ? [text("I could not read part 1"), done()] : [text("The report"), done()])]);
    p.invokeImpl = (_a, _i, n) => (n === 1 ? fail("It did not answer", { code: "timeout" }) : { status: "ok", output: "part 1" });
    const { value } = await job(e, p);
    finished(e, value, "The report");
    expect(p.requests).toHaveLength(2);
  } },
  { name: "long work / a command is still running when the model stops", run: async (e) => {
    const p = reader([
      [tool("b", "bash_background", { command: "npm", args: ["test"] }), done("tool_use")],
      [text("The tests are running."), done()],
      (req) => (/still running/i.test(seen({ ...req, messages: req.messages.slice(-1) })) ? [tool("w", "task_wait", { taskId: "job1", timeoutMs: 1000 }), done("tool_use")] : [text("The tests are running."), done()]),
      (req) => (seen(req).includes("2 failed") ? [text("The report: 2 tests failed"), done()] : [text("The tests are running."), done()]),
    ]);
    let ended = false;
    const background: Pick<AgentPlatform, "bgStart" | "bgStatus" | "bgRead"> = {
      bgStart: async () => ({ taskId: "job1" }),
      bgStatus: async () => (ended ? { state: "exited", exitCode: 1, startedAt: 1, endedAt: 2 } : { state: "running", startedAt: 1 }),
      bgRead: async () => { const data = ended ? "2 failed" : ""; ended = p.requests.length >= 3; return { data, cursor: data.length, truncatedBefore: false }; },
    };
    Object.assign(p, background);
    const { value } = await job(e, p);
    finished(e, value, "2 tests failed");
  } },
  { name: "long work / an old result is needed again after it was shortened", run: async (e) => {
    const p = reader([], (n) => (n === 1 ? { text: `${"intro ".repeat(300)} the code is 7719` } : { text: `part ${n}: ${"fact ".repeat(500)}` }));
    let next = 1;
    p.complete = async function* (req) {
      p.requests.push(JSON.parse(JSON.stringify(req)));
      if (!req.tools?.length) { yield text("- Parts are being read"); yield done(); return; }
      if (next <= 14) { yield* read(next++); return; }
      const all = seen(req);
      const back = blocks(req).flatMap((b) => (b.type === "tool_result" && b.toolUseId === "back" ? [JSON.stringify(b.content)] : []))[0];
      if (back) { yield text(back.includes("7719") ? "The report: 7719" : "I lost the code"); yield done(); return; }
      const ref = /out:[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+/.exec(all)?.[0];
      if (!ref) { yield text("I lost the code"); yield done(); return; }
      yield tool("back", "read_output", { ref, grep: "the code is" }); yield done("tool_use");
    };
    const { value } = await job(e, p, { contextWindow: 14_000 });
    finished(e, value, "7719");
    expect(p.invocations).toHaveLength(14);
  } },
];

/** Jobs that still fail, each a fault of the loop: the job says what should happen. Taken off the list by the change that mends it. */
export const open: ReadonlySet<string> = new Set([]);
