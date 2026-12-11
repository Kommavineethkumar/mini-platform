// Run-health storage: the stamp, the recent ring and the Issue book, written once per run, safely, and never for a chat
// that was deleted while the run was being stamped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ISSUES_KEY, RING_KEY, backfillStamps, readIssues, readRing, runStampKey, stampRun } from "../src/core/run-health-store";
import type { RunStamp } from "../src/core/run-health";
import type { Issue } from "../src/core/run-health-issues";
import type { RingRow } from "../src/core/run-health-rules";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";

const SECRET = "PRIVATE-PROMPT-TEXT";

// The fixtures' times are small numbers; the clock is pinned beside them so the ring's age limit (`ageDays`) keeps them.
// Tests of the age limit pass their own `now`.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(10_000);
});
afterEach(() => { vi.useRealTimers(); });

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run =>
  ({ id, conversationId, startedAt: 1000, endedAt: 2000, status: "done", steps: [], origin: "worker", ...o }) as unknown as Run;

const bot = (id: string): Conversation =>
  ({
    id, bot: true, title: "Scout", titleSet: true, createdAt: 1, updatedAt: 30,
    items: [{ kind: "user", id: "u1", text: SECRET, at: 10 }], history: [{ role: "user", content: SECRET }],
  }) as unknown as Conversation;

const errorStep = (action: string) => ({ id: `s_${action}`, kind: "tool", action, title: SECRET, status: "error" });

async function setup() {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(bot("b1"));
  return { kv, store };
}

const stampOf = (kv: MemoryKv, runId: string): RunStamp => {
  const v = kv.data.get(runStampKey(runId));
  if (!v) throw new Error(`no stamp for ${runId}`);
  return v as RunStamp;
};

const row = (i: number, o: Partial<RingRow> = {}): RingRow => ({ runId: `old${i}`, subject: "bot:b1", startedAt: i, status: "done", hits: [{ id: "finished_clean" }], ...o });

/** A declared action id, the shape a stamp keeps. */
const TOOL = "web.fetch.v1";
/** Two earlier runs of the bot errored in TOOL, so one more error in it is a tool broken across runs: an Issue opens at once. */
const seedBrokenTool = (kv: MemoryKv) => kv.set(RING_KEY, { v: 1, rows: [row(1, { errTools: [TOOL] }), row(2, { errTools: [TOOL] })] });

describe("stampRun", () => {
  it("stamps a run and writes the stamp, ring row and no free text", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1", { steps: [errorStep(TOOL)] as never, segments: [{ type: "text", text: SECRET }] as never });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("stamped");
    const stamp = stampOf(kv, "r1");
    expect(stamp.signals.length).toBeGreaterThan(0);
    expect(JSON.stringify(stamp)).not.toContain(SECRET);
    const ring = await readRing(kv);
    expect(ring.rows).toHaveLength(1);
    expect(ring.rows[0]?.runId).toBe("r1");
    expect(JSON.stringify(ring)).not.toContain(SECRET);
  });

  it("stamping the same run twice leaves one stamp and one ring row", async () => {
    const { kv, store } = await setup();
    // A tool broken across runs opens an Issue at once, so the book has something to leave unchanged.
    await seedBrokenTool(kv);
    const r = run("r1", "b1", { steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    const now = () => 2500;
    expect(await stampRun(store, kv, r, { now })).toBe("stamped");
    const firstStamp = stampOf(kv, "r1");
    const firstBook = await readIssues(kv);
    expect(firstBook.issues.length).toBeGreaterThan(0);
    expect(await stampRun(store, kv, r, { now })).toBe("stamped");
    expect(stampOf(kv, "r1")).toEqual(firstStamp);
    // The two seeded rows plus exactly one row for this run.
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["old1", "old2", "r1"]);
    expect(await readIssues(kv)).toEqual(firstBook);
    expect(firstBook.issues[0]?.count).toBe(1);
  });

  it("skips a conversation deleted before the write", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    await store.deleteConversation("b1");
    expect(await stampRun(store, kv, r)).toBe("skipped_deleted");
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
    expect(kv.data.has(RING_KEY)).toBe(false);
  });

  it("skips a run whose conversation was never stored", async () => {
    const { kv, store } = await setup();
    expect(await stampRun(store, kv, run("r9", "nope"))).toBe("skipped_deleted");
    expect(kv.data.has(runStampKey("r9"))).toBe(false);
  });

  it("a conversation deleted between the ring and the stamp write leaves no stamp", async () => {
    class DeletingKv extends MemoryKv {
      onStampWrite: () => Promise<void> = async () => undefined;
      override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
        if (key.startsWith("runstamp:")) await this.onStampWrite();
        return super.compareExchange(key, expected, replacement);
      }
    }
    const kv = new DeletingKv();
    const store = new AgentStore(kv);
    kv.onStampWrite = () => store.deleteConversation("b1");
    await store.saveConversation(bot("b1"));
    const r = run("r1", "b1");
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("skipped_deleted");
    expect([...kv.data.keys()].filter((k) => k.startsWith("runstamp:"))).toEqual([]);
  });

  it("store without compareExchange fails closed", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    const plain = { get: kv.get.bind(kv), set: kv.set.bind(kv) };
    expect(await stampRun(store, plain, r)).toBe("failed");
    expect(kv.data.has(RING_KEY)).toBe(false);
    expect(kv.data.has(ISSUES_KEY)).toBe(false);
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
  });

  it("a throwing KV does not throw", async () => {
    const { store } = await setup();
    const boom = async () => { throw new Error("kv down"); };
    const dead = { get: boom, set: boom, delete: boom, compareExchange: boom };
    await expect(stampRun(store, dead, run("r1", "b1"))).resolves.toBe("failed");
  });

  it("a throwing store does not throw", async () => {
    const { kv, store } = await setup();
    store.getConversation = async () => { throw new Error("store down"); };
    await expect(stampRun(store, kv, run("r1", "b1"))).resolves.toBe("failed");
  });

  it("keeps the ring at 1000 rows, dropping the oldest", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: Array.from({ length: 1000 }, (_, i) => row(i + 1, { startedAt: i + 1 })) });
    const r = run("r1", "b1", { startedAt: 5000, endedAt: 6000 });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("stamped");
    const rows = (await readRing(kv)).rows;
    expect(rows).toHaveLength(1000);
    expect(rows.some((x) => x.runId === "old1")).toBe(false);
    expect(rows.at(-1)?.runId).toBe("r1");
    expect(rows[0]?.runId).toBe("old2");
  });

  it("keeps the ring oldest first even when a run older than the newest is stamped", async () => {
    const { kv, store } = await setup();
    const late = run("late", "b1", { startedAt: 9000, endedAt: 9500 });
    const early = run("early", "b1", { startedAt: 3000, endedAt: 3500 });
    await store.saveRun(late);
    await store.saveRun(early);
    await stampRun(store, kv, late);
    await stampRun(store, kv, early);
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["early", "late"]);
  });

  it("reads only the same subject's earlier rows for the rules", async () => {
    const { kv, store } = await setup();
    // Three earlier runs of this bot errored in TOOL: the fourth with that error is a broken tool across runs.
    await kv.set(RING_KEY, { v: 1, rows: [row(1, { errTools: [TOOL] }), row(2, { errTools: [TOOL] }), row(3, { subject: "chats", errTools: [TOOL] })] });
    const r = run("r1", "b1", { startedAt: 5000, steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    await stampRun(store, kv, r);
    // Two bot rows plus this run is 3 of 5: it fires; the other subject's row did not count.
    expect(stampOf(kv, "r1").signals.some((h) => h.id === "broken_tool_across_runs")).toBe(true);
  });
});

describe("readRing and readIssues", () => {
  it("return an empty value for a missing or malformed record", async () => {
    const kv = new MemoryKv();
    expect(await readRing(kv)).toEqual({ v: 1, rows: [] });
    expect(await readIssues(kv)).toEqual({ v: 1, issues: [] });
    await kv.set(RING_KEY, { v: 2, rows: "x" });
    await kv.set(ISSUES_KEY, 7);
    expect(await readRing(kv)).toEqual({ v: 1, rows: [] });
    expect(await readIssues(kv)).toEqual({ v: 1, issues: [] });
  });
});

describe("backfillStamps", () => {
  it("backfill stamps a run saved without settle", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("r1", "b1"));
    expect(await backfillStamps(store, kv)).toEqual({ stamped: 1, skipped: 0 });
    expect(stampOf(kv, "r1").backfilled).toBe(true);
    expect((await backfillStamps(store, kv)).stamped).toBe(0);
  });

  it("backfill stamps newest first and honours the limit", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("a", "b1", { startedAt: 1000 }));
    await store.saveRun(run("b", "b1", { startedAt: 3000 }));
    await store.saveRun(run("c", "b1", { startedAt: 2000 }));
    expect((await backfillStamps(store, kv, { limit: 2 })).stamped).toBe(2);
    expect(kv.data.has(runStampKey("b"))).toBe(true);
    expect(kv.data.has(runStampKey("c"))).toBe(true);
    expect(kv.data.has(runStampKey("a"))).toBe(false);
  });

  it("backfill skips ephemeral, dry-run and sub-agent runs", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("e", "b1", { ephemeral: true } as never));
    await store.saveRun(run("d", "b1", { dryRun: true }));
    await store.saveRun(run("s", "b1", { parentRunId: "p" }));
    const out = await backfillStamps(store, kv);
    expect(out.stamped).toBe(0);
    expect([...kv.data.keys()].filter((k) => k.startsWith("runstamp:"))).toEqual([]);
  });

  it("backfill leaves a live running run alone", async () => {
    const now = 1_000_000;
    const { kv, store } = await setup();
    await store.saveRun(run("live", "b1", { status: "running", endedAt: undefined, resume: { heartbeatAt: now - 5000 } } as never));
    expect(await backfillStamps(store, kv, { now: () => now })).toEqual({ stamped: 0, skipped: 1 });
    expect(kv.data.has(runStampKey("live"))).toBe(false);
  });

  it("backfill marks a stale running run as unknown_outcome", async () => {
    const now = 1_000_000;
    const { kv, store } = await setup();
    await store.saveRun(run("stale", "b1", { status: "running", endedAt: undefined, resume: { heartbeatAt: now - 60_000 } } as never));
    expect((await backfillStamps(store, kv, { now: () => now })).stamped).toBe(1);
    expect(stampOf(kv, "stale").signals.map((h) => h.id)).toContain("unknown_outcome");
  });

  it("a later settle overwrites a backfilled stamp identically", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    await backfillStamps(store, kv);
    expect(await stampRun(store, kv, r)).toBe("stamped");
    expect((await readRing(kv)).rows).toHaveLength(1);
    expect(stampOf(kv, "r1").backfilled).toBeUndefined();
  });

  it("does not throw when the store fails", async () => {
    const { kv, store } = await setup();
    store.listRuns = async () => { throw new Error("index down"); };
    await expect(backfillStamps(store, kv)).resolves.toEqual({ stamped: 0, skipped: 0 });
  });
});

/** A KV whose compare-and-swap throws for the keys `failOn` names. */
class FlakyKv extends MemoryKv {
  failOn: (key: string) => boolean = () => false;
  override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    if (this.failOn(key)) throw new Error("write failed");
    return super.compareExchange(key, expected, replacement);
  }
}

const failedHit = { id: "run_failed" as const, key: "unknown" };
const failedRun = (id: string, startedAt: number) => run(id, "b1", { startedAt, endedAt: startedAt + 100, status: "error" });
const cleanRun = (id: string, startedAt: number) => run(id, "b1", { startedAt, endedAt: startedAt + 100, segments: [{ type: "text", text: "ok" }] as never });
const openIssue = (o: Partial<Issue> = {}): Issue => ({
  fp: "bot:b1|run_failed|unknown", subject: "bot:b1", signal: "run_failed", key: "unknown",
  state: "open", openedAt: 1000, lastSeenAt: 4000, count: 2, runIds: ["x1", "x2"], cleanSince: 0, ...o,
});

describe("stampRun judges a run against the runs before it", () => {
  it("does not open an Issue on the strength of hits in newer runs", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: [5000, 6000, 7000].map((t) => row(t, { startedAt: t, hits: [failedHit] })) });
    const r = failedRun("older", 1000);
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => 10_000 })).toBe("stamped");
    expect((await readIssues(kv)).issues).toEqual([]);
  });

  it("does not resolve an Issue on the strength of newer clean rows", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: [5000, 6000, 7000, 8000, 9000].map((t) => row(t, { startedAt: t })) });
    await kv.set(ISSUES_KEY, { v: 1, issues: [openIssue()] });
    const r = cleanRun("older", 1000);
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => 10_000 })).toBe("stamped");
    expect((await readIssues(kv)).issues[0]).toMatchObject({ state: "open", cleanSince: 1 });
  });

  it("backfill over runs saved in mixed order matches stamping them one by one in start order", async () => {
    const now = () => 50_000;
    const runs = [failedRun("c", 3000), failedRun("a", 1000), cleanRun("d", 4000), failedRun("b", 2000)];
    const backfilled = await setup();
    for (const r of runs) await backfilled.store.saveRun(r);
    expect((await backfillStamps(backfilled.store, backfilled.kv, { now })).stamped).toBe(4);
    const direct = await setup();
    for (const r of [...runs].sort((x, y) => x.startedAt - y.startedAt)) {
      await direct.store.saveRun(r);
      await stampRun(direct.store, direct.kv, r, { now });
    }
    expect((await readIssues(direct.kv)).issues.length).toBeGreaterThan(0);
    expect(await readRing(backfilled.kv)).toEqual(await readRing(direct.kv));
    expect(await readIssues(backfilled.kv)).toEqual(await readIssues(direct.kv));
  });
});

describe("stampRun writes the stamp last", () => {
  // Each store holds the bot and a tool broken across runs, so stamping r1 opens an Issue at once.
  const brokenToolStore = async (kv: FlakyKv) => {
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await seedBrokenTool(kv);
    return store;
  };
  const brokenRun = () => run("r1", "b1", { steps: [errorStep(TOOL)] as never });

  it("an Issue write that throws leaves no stamp, and a later backfill records the hit once", async () => {
    const kv = new FlakyKv();
    const store = await brokenToolStore(kv);
    const r = brokenRun();
    await store.saveRun(r);
    kv.failOn = (key) => key === ISSUES_KEY;
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("failed");
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
    kv.failOn = () => false;
    expect(await backfillStamps(store, kv, { now: () => 2500 })).toEqual({ stamped: 1, skipped: 0 });
    const book = await readIssues(kv);
    expect(book.issues).toHaveLength(1);
    expect(book.issues[0]).toMatchObject({ count: 1, runIds: ["r1"] });
  });

  it("a stamp write that throws after the Issue write is repaired by stamping again", async () => {
    const reference = new FlakyKv();
    const refStore = await brokenToolStore(reference);
    const r = brokenRun();
    await refStore.saveRun(r);
    expect(await stampRun(refStore, reference, r, { now: () => 2500 })).toBe("stamped");

    const kv = new FlakyKv();
    const store = await brokenToolStore(kv);
    await store.saveRun(r);
    kv.failOn = (key) => key.startsWith("runstamp:");
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("failed");
    kv.failOn = () => false;
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
    expect(await readIssues(kv)).toEqual(await readIssues(reference));
    expect((await readIssues(kv)).issues[0]?.count).toBe(1);
  });
});

describe("backfillStamps and unfinished runs", () => {
  it("never stamps a waiting run, whatever its heartbeat", async () => {
    const now = 1_000_000;
    const { kv, store } = await setup();
    await store.saveRun(run("w", "b1", { status: "waiting", endedAt: undefined, resume: { heartbeatAt: now - 60_000 } } as never));
    expect(await backfillStamps(store, kv, { now: () => now })).toEqual({ stamped: 0, skipped: 1 });
    expect(kv.data.has(runStampKey("w"))).toBe(false);
  });

  it("stamps a run again when its status changed since the stamp", async () => {
    const now = 1_000_000;
    const { kv, store } = await setup();
    const resume = { heartbeatAt: now - 60_000 } as never;
    await store.saveRun(run("r1", "b1", { status: "running", endedAt: undefined, resume }));
    expect((await backfillStamps(store, kv, { now: () => now })).stamped).toBe(1);
    expect(stampOf(kv, "r1").status).toBe("running");
    await store.saveRun(run("r1", "b1", { status: "done", resume }));
    expect(await backfillStamps(store, kv, { now: () => now })).toEqual({ stamped: 1, skipped: 0 });
    const rows = (await readRing(kv)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("done");
    expect(stampOf(kv, "r1").status).toBe("done");
    const before = structuredClone([...kv.data.entries()]);
    expect(await backfillStamps(store, kv, { now: () => now })).toEqual({ stamped: 0, skipped: 0 });
    expect([...kv.data.entries()]).toEqual(before);
  });
});

describe("a bad stored element does not block stamping", () => {
  it("drops non-row elements from the ring", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: [null, row(1), 7, { runId: "x", subject: "bot:b1" }, row(2)] });
    const r = run("r1", "b1", { startedAt: 5000 });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("stamped");
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["old1", "old2", "r1"]);
    expect((kv.data.get(RING_KEY) as { rows: unknown[] }).rows).toHaveLength(3);
  });

  it("drops non-Issue elements from the Issue book", async () => {
    const kv = new MemoryKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await seedBrokenTool(kv);
    await kv.set(ISSUES_KEY, { v: 1, issues: [null, 3, { fp: "x" }, openIssue({ lastSeenAt: 2400 })] });
    expect((await readIssues(kv)).issues.map((i) => i.signal)).toEqual(["run_failed"]);
    const r = run("r1", "b1", { steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
    const stored =(kv.data.get(ISSUES_KEY) as { issues: Issue[] }).issues;
    expect(stored.map((i) => i.signal).sort()).toEqual(["broken_tool_across_runs", "run_failed"]);
  });
});

describe("validators cover everything the engine dereferences", () => {
  const badRows: Array<[string, unknown]> = [
    ["no hits", { ...row(3), hits: undefined }],
    ["string hits", { ...row(4), hits: "finished_clean" }],
    ["null in hits", { ...row(5), hits: [null] }],
    ["hit without id", { ...row(6), hits: [{ key: "k" }] }],
    ["numeric errTools", { ...row(7), errTools: 7 }],
  ];
  const badIssues: Array<[string, unknown]> = [
    ["no runIds", openIssue({ runIds: undefined as never })],
    ["string runIds", openIssue({ runIds: "x1" as never })],
    ["null runIds", openIssue({ runIds: null as never })],
  ];

  it("keeps only well-formed rows, and a new run of the same subject still stamps", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: [row(1), ...badRows.map(([, r]) => r), row(2, { errTools: [TOOL] })] });
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["old1", "old2"]);
    const r = run("r1", "b1", { startedAt: 5000, status: "error", steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => 6000 })).toBe("stamped");
  });

  it.each(badIssues)("drops an Issue with %s, and a run that hits its subject still stamps", async (_name, bad) => {
    const { kv, store } = await setup();
    const good = openIssue({ fp: "bot:b1|slow_run|", signal: "slow_run" });
    delete good.key;
    await kv.set(ISSUES_KEY, { v: 1, issues: [bad, good] });
    expect((await readIssues(kv)).issues).toEqual([good]);
    const r = failedRun("r1", 5000);
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => 6000 })).toBe("stamped");
  });

  it("still accepts what the code writes: an empty hits array and an empty run-id list", async () => {
    const { kv } = await setup();
    const empty = openIssue({ fp: "bot:b1|slow_run|", signal: "slow_run", runIds: [] });
    await kv.set(RING_KEY, { v: 1, rows: [row(1, { hits: [] })] });
    await kv.set(ISSUES_KEY, { v: 1, issues: [empty] });
    expect((await readRing(kv)).rows).toHaveLength(1);
    expect((await readIssues(kv)).issues).toEqual([empty]);
  });

  it("keeps the ring row and the Issue that stampRun wrote", async () => {
    const kv = new MemoryKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await seedBrokenTool(kv);
    const r = run("r1", "b1", { status: "error", steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
    const written = kv.data.get(RING_KEY) as { rows: Array<{ runId: string; errTools?: string[] }> };
    expect(written.rows.find((x) => x.runId === "r1")?.errTools).toEqual([TOOL]);
    expect((await readRing(kv)).rows).toEqual(written.rows);
    const issues = (kv.data.get(ISSUES_KEY) as { issues: Issue[] }).issues;
    expect(issues.length).toBeGreaterThan(0);
    expect((await readIssues(kv)).issues).toEqual(issues);
  });
});

describe("readRing and readIssues never reject", () => {
  const rejecting = { get: async () => { throw new Error("kv down"); }, set: async () => undefined };

  it("return the empty ring when the storage read throws", async () => {
    await expect(readRing(rejecting)).resolves.toEqual({ v: 1, rows: [] });
  });

  it("return the empty book when the storage read throws", async () => {
    await expect(readIssues(rejecting)).resolves.toEqual({ v: 1, issues: [] });
  });
});

const DAY = 86_400_000;
const chat = (id: string): Conversation =>
  ({ id, bot: false, title: "Chat", titleSet: true, createdAt: 1, updatedAt: 30, items: [], history: [] }) as unknown as Conversation;
const issueOf = (subject: string, runIds: string[], o: Partial<Issue> = {}): Issue => ({
  fp: `${subject}|run_failed|unknown`, subject, signal: "run_failed", key: "unknown", state: "open",
  openedAt: 1000, lastSeenAt: 1000, count: runIds.length, runIds, cleanSince: 0, ...o,
});
const stampKeys = (kv: MemoryKv) => [...kv.data.keys()].filter((k) => k.startsWith("runstamp:")).sort();
const ringIds = async (kv: MemoryKv) => (await readRing(kv)).rows.map((r) => r.runId).sort();

/** b1 (a bot) with runs r1 and r2, chat c2 with run x1, all stamped. */
async function stampedTwoChats() {
  const { kv, store } = await setup();
  await store.saveConversation(chat("c2"));
  const runs = [run("r1", "b1", { startedAt: 1000 }), run("r2", "b1", { startedAt: 1100 }), run("x1", "c2", { startedAt: 1200 })];
  for (const r of runs) await store.saveRun(r);
  for (const r of runs) expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
  return { kv, store };
}

describe("deleting a chat removes its run-health records", () => {
  it("removes the stamps and ring rows of the deleted chat's runs and leaves another chat's", async () => {
    const { kv, store } = await stampedTwoChats();
    expect(stampKeys(kv)).toEqual(["runstamp:r1", "runstamp:r2", "runstamp:x1"]);
    await store.deleteConversation("b1");
    expect(await store.isDeleted("b1")).toBe(true);
    expect(stampKeys(kv)).toEqual(["runstamp:x1"]);
    expect(await ringIds(kv)).toEqual(["x1"]);
  });

  it("deleting a bot removes its Issues and leaves another bot's", async () => {
    const { kv, store } = await setup();
    await store.saveConversation(bot("b2"));
    await store.saveRun(run("r1", "b1"));
    await kv.set(ISSUES_KEY, { v: 1, issues: [issueOf("bot:b1", ["r1"]), issueOf("bot:b2", ["q1", "q2"])] });
    await store.deleteConversation("b1");
    expect((await readIssues(kv)).issues.map((i) => i.subject)).toEqual(["bot:b2"]);
    expect((await readIssues(kv)).issues[0]?.runIds).toEqual(["q1", "q2"]);
  });

  it("a chats Issue loses the deleted runs' ids and keeps the rest", async () => {
    const { kv, store } = await stampedTwoChats();
    await kv.set(ISSUES_KEY, { v: 1, issues: [issueOf("chats", ["x1", "y9"]), issueOf("bot:b1", ["r1", "r2"])] });
    await store.deleteConversation("c2");
    const issues = (await readIssues(kv)).issues;
    expect(issues.find((i) => i.subject === "chats")?.runIds).toEqual(["y9"]);
    expect(issues.find((i) => i.subject === "bot:b1")?.runIds).toEqual(["r1", "r2"]);
    expect(stampKeys(kv)).toEqual(["runstamp:r1", "runstamp:r2"]);
    expect(await ringIds(kv)).toEqual(["r1", "r2"]);
  });

  it("a malformed ring and book still let the deletion through", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("r1", "b1"));
    await kv.set(runStampKey("r1"), { runId: "r1" });
    await kv.set(RING_KEY, "not a ring");
    await kv.set(ISSUES_KEY, { v: 7, issues: "nope" });
    await store.deleteConversation("b1");
    expect(await store.isDeleted("b1")).toBe(true);
    expect(stampKeys(kv)).toEqual([]);
  });

  it("a ring that cannot be read still lets the deletion through", async () => {
    class RingThrowsKv extends MemoryKv {
      override async get<T = unknown>(key: string): Promise<T | undefined> {
        if (key === RING_KEY || key === ISSUES_KEY) throw new Error("disk error");
        return super.get<T>(key);
      }
    }
    const kv = new RingThrowsKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await store.saveRun(run("r1", "b1"));
    await kv.set(runStampKey("r1"), { runId: "r1" });
    await store.deleteConversation("b1");
    expect(await store.isDeleted("b1")).toBe(true);
    expect(stampKeys(kv)).toEqual([]);
  });

  it("storage that refuses the run-health swaps still deletes the chat and the stamp keys, leaving ring and book as they were", async () => {
    class NoHealthSwapKv extends MemoryKv {
      override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
        if (key.startsWith("rh:")) throw Object.assign(new Error("no compare-and-swap"), { code: "atomic_unavailable" });
        return super.compareExchange(key, expected, replacement);
      }
    }
    const kv = new NoHealthSwapKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await store.saveRun(run("r1", "b1"));
    await kv.set(runStampKey("r1"), { runId: "r1" });
    const ring = { v: 1, rows: [row(1, { runId: "r1" })] };
    const book = { v: 1, issues: [issueOf("bot:b1", ["r1"])] };
    await kv.set(RING_KEY, ring);
    await kv.set(ISSUES_KEY, book);
    await store.deleteConversation("b1");
    expect(await store.isDeleted("b1")).toBe(true);
    expect(stampKeys(kv)).toEqual([]);
    expect(kv.data.get(RING_KEY)).toEqual(ring);
    expect(kv.data.get(ISSUES_KEY)).toEqual(book);
  });

  it("a chat deleted while its run was being stamped keeps no ring row and no Issue of that run", async () => {
    class DeletingKv extends MemoryKv {
      onRingWrite: (() => Promise<void>) | undefined;
      override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
        const hook = this.onRingWrite;
        if (key === RING_KEY && hook) { this.onRingWrite = undefined; await hook(); }
        return super.compareExchange(key, expected, replacement);
      }
    }
    const kv = new DeletingKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await seedBrokenTool(kv);
    const r = run("r1", "b1", { status: "error", steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    // The deletion runs (and cleans up) just before this run's ring row lands.
    kv.onRingWrite = () => store.deleteConversation("b1");
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("skipped_deleted");
    expect(stampKeys(kv)).toEqual([]);
    expect((await readRing(kv)).rows.map((x) => x.runId)).not.toContain("r1");
    expect((await readIssues(kv)).issues.filter((i) => i.subject === "bot:b1")).toEqual([]);
  });

  it("reads an old stored stamp and ring row that still carry circuitOpened", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1", { startedAt: 2000 });
    await store.saveRun(r);
    await kv.set(RING_KEY, { v: 1, rows: [{ ...row(1), circuitOpened: true, hits: [{ id: "circuit_opened" }] }] });
    await kv.set(runStampKey("old"), { runId: "old", status: "done", circuitOpened: true, signals: [{ id: "circuit_opened", level: "bad" }] });
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["old1"]);
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["old1", "r1"]);
    expect(stampOf(kv, "r1")).not.toHaveProperty("circuitOpened");
  });
});

describe("ring rows age out", () => {
  const NOW = 100 * DAY;
  it("drops rows older than the age limit when a run is stamped", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: [row(1, { startedAt: NOW - 31 * DAY }), row(2, { startedAt: NOW - 29 * DAY })] });
    const r = run("r1", "b1", { startedAt: NOW - 1000, endedAt: NOW - 500 });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => NOW })).toBe("stamped");
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["old2", "r1"]);
  });

  it("still caps the ring by count", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: Array.from({ length: 1000 }, (_, i) => row(i, { startedAt: NOW - 10 * DAY + i })) });
    const r = run("r1", "b1", { startedAt: NOW - 1000, endedAt: NOW - 500 });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r, { now: () => NOW })).toBe("stamped");
    const rows = (await readRing(kv)).rows;
    expect(rows).toHaveLength(1000);
    expect(rows[0]?.runId).toBe("old1");
    expect(rows.at(-1)?.runId).toBe("r1");
  });

  it("backfill skips runs older than the age limit", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("old", "b1", { startedAt: NOW - 31 * DAY, endedAt: NOW - 31 * DAY + 100 }));
    await store.saveRun(run("new", "b1", { startedAt: NOW - 29 * DAY, endedAt: NOW - 29 * DAY + 100 }));
    expect(await backfillStamps(store, kv, { now: () => NOW })).toEqual({ stamped: 1, skipped: 1 });
    expect(stampKeys(kv)).toEqual(["runstamp:new"]);
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["new"]);
  });
});
