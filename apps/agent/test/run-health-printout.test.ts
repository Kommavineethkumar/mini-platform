// Run-health printout: counts which rules fired on the newest runs, from real runs stamped through the real store.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { PRINTOUT_GATE, buildPrintout } from "../src/core/run-health-printout";
import { ISSUES_KEY, RING_KEY, raiseFloor, runStampKey } from "../src/core/run-health-store";
import { AgentStore, MemoryKv } from "../src/core/store";
import { createWorkerPlatform } from "../src/platform/worker";
import type { Conversation, Run } from "../src/core/types";

const SECRET = "SECRET";
const NOW = () => 5_000_000;

const run = (id: string, startedAt: number, o: Partial<Run> = {}): Run =>
  ({
    id, conversationId: "b1", startedAt, endedAt: startedAt + 1000, status: "done", steps: [], origin: "worker",
    segments: [{ type: "text", text: "ok" }], ...o,
  }) as unknown as Run;

const bot = (extra: Record<string, unknown> = {}): Conversation =>
  ({
    id: "b1", bot: true, title: SECRET, titleSet: true, createdAt: 1, updatedAt: 30,
    items: [{ kind: "user", id: "u1", text: SECRET, at: 10 }], history: [{ role: "user", content: SECRET }], ...extra,
  }) as unknown as Conversation;

const errorSteps = (action: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: "tool", action, title: SECRET, status: "error" }));

async function setup(conv: Conversation = bot()) {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(conv);
  return { kv, store };
}

async function seed(store: AgentStore, runs: Run[]) {
  for (const r of runs) await store.saveRun(r);
}

/** A stamp written as given, so a test controls each hit exactly; backfill leaves a run that has one alone. */
const stampAs = (kv: MemoryKv, runId: string, status: string, signals: Array<{ id: string; level: string | null; key?: string }>) =>
  kv.set(runStampKey(runId), { runId, subject: "bot:b1", status, signals });

describe("buildPrintout", () => {
  it("counts rule hits across stamped runs", async () => {
    const { kv, store } = await setup();
    await seed(store, Array.from({ length: 6 }, (_, i) => run(`r${i}`, 1000 + i * 10, i < 4 ? { steps: errorSteps("web.fetch.v1", 3) as never } : {})));
    const p = await buildPrintout(store, kv, { limit: 200, now: NOW });
    expect(p.considered).toBe(6);
    const rule = p.rules.find((r) => r.id === "repeated_tool_error");
    expect(rule).toMatchObject({ id: "repeated_tool_error", level: "bad", runs: 4 });
    expect(rule?.sample.length).toBeLessThanOrEqual(5);
    expect(rule?.sample[0]).toMatchObject({ subject: "bot:b1", key: "web.fetch.v1" });
    expect(p.generatedAt).toBe(5_000_000);
  });

  it("caps the sample at 5 entries per rule", async () => {
    const { kv, store } = await setup();
    await seed(store, Array.from({ length: 8 }, (_, i) => run(`r${i}`, 1000 + i * 10, { steps: errorSteps("web.fetch.v1", 3) as never })));
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.rules.find((r) => r.id === "repeated_tool_error")).toMatchObject({ runs: 8 });
    expect(p.rules.find((r) => r.id === "repeated_tool_error")?.sample).toHaveLength(5);
  });

  it("backfills before counting", async () => {
    const { kv, store } = await setup();
    await seed(store, [run("r1", 1000), run("r2", 1010)]);
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.considered).toBe(2);
    expect(p.cleanLooking).toBe(2);
    expect(kv.data.has(runStampKey("r1"))).toBe(true);
  });

  // Eight cheap runs set the baseline; a cost spike needs >= 5 earlier runs, >= 3x their median and >= the dollar floor.
  const cheap = (n: number) => Array.from({ length: n }, (_, i) => run(`c${i}`, 1000 + i * 10, { cost: { usd: 0.01, unpriced: false } }));
  const spiky = (n: number) => Array.from({ length: n }, (_, i) => run(`s${i}`, 2000 + i * 10, { cost: { usd: 0.1, unpriced: false } }));

  it("flags a rule that fires on more than a handful of clean-looking runs", async () => {
    const { kv, store } = await setup();
    await seed(store, [...cheap(8), ...spiky(7)]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.rules.find((r) => r.id === "cost_spike")).toMatchObject({ level: "info", runs: 7 });
    expect(p.flagged).toEqual([{ id: "cost_spike", cleanLookingRunsHit: 7 }]);
    expect(p.flagged.some((f) => f.id === "finished_clean")).toBe(false);
  });

  it("does not flag a rule that fires on no more than the gate", async () => {
    const { kv, store } = await setup();
    await seed(store, [...cheap(8), ...spiky(PRINTOUT_GATE)]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.rules.find((r) => r.id === "cost_spike")?.runs).toBe(PRINTOUT_GATE);
    expect(p.flagged).toEqual([]);
  });

  it("does not count a hit on a run with another bad hit as clean-looking", async () => {
    const { kv, store } = await setup();
    // Each spiky run also fails a tool three times, so it is not clean-looking for cost_spike.
    await seed(store, [...cheap(8), ...spiky(7).map((r) => ({ ...r, steps: errorSteps("web.fetch.v1", 3) as never }))]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.rules.find((r) => r.id === "cost_spike")?.runs).toBe(7);
    expect(p.flagged.find((f) => f.id === "cost_spike")).toBeUndefined();
  });

  it("honours limit", async () => {
    const { kv, store } = await setup();
    await seed(store, Array.from({ length: 10 }, (_, i) => run(`r${i}`, 1000 + i * 10)));
    expect((await buildPrintout(store, kv, { limit: 3, now: NOW })).considered).toBe(3);
  });

  it("contains no free text", async () => {
    const { kv, store } = await setup();
    const r = run("r1", 1000, {
      status: "error", error: SECRET, steps: errorSteps("web.fetch.v1", 3) as never,
      segments: [{ type: "text", text: SECRET }] as never, attempts: [{ errorClass: "rate_limit", message: SECRET }] as never,
    } as Partial<Run>);
    await seed(store, [r]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.rules.length).toBeGreaterThan(0);
    expect(JSON.stringify(p)).not.toMatch(/SECRET/);
  });

  it("does not count a waiting run or a sub-agent run", async () => {
    const { kv, store } = await setup();
    await seed(store, [
      run("r1", 1000), run("r2", 1010),
      run("w1", 1020, { status: "waiting" as never }),
      run("sub1", 1030, { parentRunId: "r1" } as Partial<Run>),
    ]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.considered).toBe(2);
    expect(kv.data.has(runStampKey("w1"))).toBe(false);
    expect(kv.data.has(runStampKey("sub1"))).toBe(false);
  });

  it("does not throw on a malformed stored stamp and does not count it", async () => {
    const { kv, store } = await setup();
    await seed(store, [run("r1", 1000), run("w1", 1010, { status: "waiting" as never }), run("w2", 1020, { status: "waiting" as never }), run("w3", 1030, { status: "waiting" as never })]);
    await kv.set(runStampKey("w1"), "x");
    await kv.set(runStampKey("w2"), { runId: "w2" });
    await kv.set(runStampKey("w3"), { runId: 5, signals: [] });
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.considered).toBe(1);
  });

  it("ignores malformed hits inside a stored stamp", async () => {
    const { kv, store } = await setup();
    await seed(store, [run("w1", 1000, { status: "waiting" as never })]);
    await kv.set(runStampKey("w1"), { runId: "w1", subject: "bot:b1", status: "done", signals: ["x", null, { id: "toString" }, { id: "retry_storm", level: "bad" }] });
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.considered).toBe(1);
    expect(p.rules).toEqual([{ id: "retry_storm", level: "bad", runs: 1, sample: [{ runId: "w1", subject: "bot:b1" }] }]);
  });

  it("counts a run once in a rule that fired on two of its tools", async () => {
    const { kv, store } = await setup();
    await seed(store, [run("t1", 1000)]);
    await stampAs(kv, "t1", "done", [
      { id: "repeated_tool_error", level: "bad", key: "web.fetch.v1" },
      { id: "repeated_tool_error", level: "bad", key: "files.read.v1" },
    ]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.rules).toEqual([{ id: "repeated_tool_error", level: "bad", runs: 1, sample: [{ runId: "t1", subject: "bot:b1", key: "web.fetch.v1" }] }]);
  });

  it("flags a bad rule that fires on more than the gate's done runs with no other bad hit", async () => {
    const { kv, store } = await setup();
    const ids = Array.from({ length: PRINTOUT_GATE + 1 }, (_, i) => `g${i}`);
    await seed(store, ids.map((id, i) => run(id, 1000 + i * 10)));
    for (const id of ids) await stampAs(kv, id, "done", [{ id: "empty_answer", level: "bad" }]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.cleanLooking).toBe(0);
    expect(p.flagged).toEqual([{ id: "empty_answer", cleanLookingRunsHit: PRINTOUT_GATE + 1 }]);
  });

  it("flags a rule on exactly one more clean-looking run than the gate, and not on exactly the gate", async () => {
    const at = async (n: number) => {
      const { kv, store } = await setup();
      const ids = Array.from({ length: n }, (_, i) => `c${i}`);
      await seed(store, ids.map((id, i) => run(id, 1000 + i * 10)));
      for (const id of ids) await stampAs(kv, id, "done", [{ id: "cost_spike", level: "info" }, { id: "finished_clean", level: null }]);
      return buildPrintout(store, kv, { now: NOW });
    };
    expect((await at(PRINTOUT_GATE)).flagged).toEqual([]);
    expect((await at(PRINTOUT_GATE + 1)).flagged).toEqual([{ id: "cost_spike", cleanLookingRunsHit: PRINTOUT_GATE + 1 }]);
  });

  it("gives the same counts when called twice", async () => {
    const { kv, store } = await setup();
    await seed(store, [...Array.from({ length: 6 }, (_, i) => run(`r${i}`, 1000 + i * 10, { steps: errorSteps("web.fetch.v1", 3) as never })), run("w1", 1100, { status: "waiting" as never })]);
    const a = await buildPrintout(store, kv, { now: NOW });
    const b = await buildPrintout(store, kv, { now: NOW });
    expect(b).toEqual(a);
  });

  it("lists open Issues with exactly the named fields", async () => {
    const { kv, store } = await setup();
    // Two failed runs out of two: the run_failed Issue opens (2 of the last 5).
    await seed(store, [run("r1", 1000, { status: "error" }), run("r2", 1010, { status: "error" })]);
    const p = await buildPrintout(store, kv, { now: NOW });
    expect(p.openIssues).toEqual([{ fp: "bot:b1|run_failed|unknown", state: "open", count: 2 }]);
  });

  it("prints an empty store", async () => {
    const kv = new MemoryKv();
    const p = await buildPrintout(new AgentStore(kv), kv, { now: NOW });
    expect(p).toEqual({ generatedAt: 5_000_000, considered: 0, cleanLooking: 0, rules: [], openIssues: [], flagged: [] });
  });
});

interface KvArgs { key: string; value?: unknown; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

/** A ctx with just a key-value store behind `storage.kv`, enough for the worker's own store. */
describe("buildPrintout with the switch off", () => {
  it("returns the empty printout and writes no stamp, ring or Issue book", async () => {
    const { kv, store } = await setup();
    await seed(store, [run("r0", 1000)]);
    const out = await buildPrintout(store, kv, { now: NOW, off: true });
    expect(out).toEqual({ generatedAt: 5_000_000, considered: 0, cleanLooking: 0, rules: [], openIssues: [], flagged: [] });
    expect(await kv.get(runStampKey("r0"))).toBeUndefined();
    expect(await kv.get(RING_KEY)).toBeUndefined();
    expect(await kv.get(ISSUES_KEY)).toBeUndefined();
  });
});

function kvCtx() {
  const kv = new Map<string, unknown>();
  const ctx = {
    actor: { kind: "user" as const }, context: { workspace: "local:ws_1" }, settings: {}, log() {},
    async cap(cap: string, op: string, args: KvArgs = {} as KvArgs) {
      if (cap !== "storage.kv") throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      if (op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (op === "delete") return void kv.delete(args.key);
      if (op === "compareExchange") {
        const expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(kv.get(args.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, JSON.parse(JSON.stringify(args.replacement.value))); else kv.delete(args.key);
        return { swapped: true };
      }
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return ctx;
}

describe("agent.health.printout.v1", () => {
  it("is declared in the manifest as a read with no side effect, and the worker has a handler for it", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { properties: Record<string, unknown> } }[] };
    const declared = manifest.actions.find((a) => a.id === "agent.health.printout.v1");
    expect(declared).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(Object.keys(declared?.input.properties ?? {})).toEqual(["limit"]);
    expect(typeof (worker as Record<string, unknown>)["agent.health.printout.v1"]).toBe("function");
  });

  afterEach(() => { vi.useRealTimers(); });

  it("clamps limit the way agent.runs.list.v1 does", async () => {
    // The worker stamps on the wall clock: pin it beside the fixtures' times so the ring's age limit keeps their rows.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW());
    const ctx = kvCtx();
    const store = new AgentStore(createWorkerPlatform(ctx as never).store);
    await store.saveConversation(bot());
    await seed(store, Array.from({ length: 4 }, (_, i) => run(`r${i}`, 1000 + i * 10)));
    const considered = async (limit: unknown) => ((await worker["agent.health.printout.v1"]({ limit } as never, ctx as never)) as { considered: number }).considered;
    expect(await considered(0)).toBe(1);
    expect(await considered(-5)).toBe(1);
    expect(await considered(2.7)).toBe(2);
    expect(await considered(2)).toBe(2);
    expect(await considered(1e9)).toBe(4);
    expect(await considered("x")).toBe(4);
    expect(await considered(undefined)).toBe(4);
    expect(((await worker["agent.health.printout.v1"]({} as never, ctx as never)) as { considered: number }).considered).toBe(4);
  });

  it("answers nothing and stamps nothing with the switch off, and still stamps with it on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW());
    const call = async (settings: Record<string, unknown>) => {
      const ctx = kvCtx();
      ctx.settings = settings;
      const store = new AgentStore(createWorkerPlatform(ctx as never).store);
      await store.saveConversation(bot());
      await seed(store, [run("r0", 1000)]);
      const out = (await worker["agent.health.printout.v1"]({} as never, ctx as never)) as { considered: number };
      return { considered: out.considered, stamp: await createWorkerPlatform(ctx as never).store.get(runStampKey("r0")) };
    };
    const off = await call({ runHealth: false });
    expect(off.considered).toBe(0);
    expect(off.stamp).toBeUndefined();
    const on = await call({});
    expect(on.considered).toBe(1);
    expect(on.stamp).toBeDefined();
  });
});

describe("buildPrintout and the floor", () => {
  it("stamps no run that started before a raised floor, and stamps one after it", async () => {
    const { kv, store } = await setup();
    await seed(store, [run("before", 1000), run("after", 3000)]);
    expect(await raiseFloor(kv, 2000)).toBe("raised");
    await buildPrintout(store, kv, { now: NOW });
    expect(kv.data.has(runStampKey("before"))).toBe(false);
    expect(kv.data.has(runStampKey("after"))).toBe(true);
  });
});
