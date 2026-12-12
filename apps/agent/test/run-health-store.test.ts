// Run-health storage: the stamp, the recent ring and the Issue book, written once per run, safely, and never for a chat
// that was deleted while the run was being stamped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALERT_DEVICE_KEY, FLOOR_KEY, alertBotKey, dropKey } from "../src/core/run-health-records";
import { planBotAlert } from "../src/core/run-health-alerts";
import { ISSUES_KEY, RING_KEY, backfillStamps, changeIssueState, clearRunHealth, raiseFloor, readHealthChecked, readIssues, readRing, recordCircuitClosed, recordCircuitOpened, runHealthSettingOf, runStampKey, stampRun } from "../src/core/run-health-store";
import { THRESHOLDS } from "../src/core/run-health";
import type { RunStamp } from "../src/core/run-health";
import type { Issue } from "../src/core/run-health-issues";
import type { RingRow } from "../src/core/run-health-rules";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, KvStore, Run } from "../src/core/types";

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
    // 10 subjects of 100 rows: the per-subject cap (100) leaves them all, so only the total cap (1000) trims.
    await kv.set(RING_KEY, { v: 1, rows: Array.from({ length: 1000 }, (_, i) => row(i + 1, { startedAt: i + 1, subject: `bot:s${i % 10}` })) });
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
    expect(await backfillStamps(store, kv, { now: () => now })).toEqual({ stamped: 0, skipped: 0 });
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

  it("deleting a bot removes its alert state and leaves another bot's and the device's", async () => {
    const { kv, store } = await setup();
    await store.saveConversation(bot("b2"));
    await kv.set(alertBotKey("b1"), { v: 1 });
    await kv.set(alertBotKey("b2"), { v: 1 });
    await kv.set(ALERT_DEVICE_KEY, 5);
    await store.deleteConversation("b1");
    expect(kv.data.has(alertBotKey("b1"))).toBe(false);
    expect(kv.data.has(alertBotKey("b2"))).toBe(true);
    expect(kv.data.has(ALERT_DEVICE_KEY)).toBe(true);
  });

  it("a refused alert-state delete does not fail the bot's deletion", async () => {
    class RefusingKv extends MemoryKv {
      override async delete(key: string): Promise<void> {
        if (key.startsWith("rh:alert:")) throw new Error("storage refuses");
        return super.delete(key);
      }
    }
    const kv = new RefusingKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await store.saveRun(run("r1", "b1"));
    await kv.set(runStampKey("r1"), { runId: "r1" });
    await kv.set(alertBotKey("b1"), { v: 1 });
    await store.deleteConversation("b1");
    expect(await store.isDeleted("b1")).toBe(true);
    expect(stampKeys(kv)).toEqual([]);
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

  it("deleting a filed bot chat removes its runs' stamps, ring rows and ids, and keeps the live bot's Issues and runs", async () => {
    const { kv, store } = await setup();
    await store.modifyConversation("b1", (c) => { c.items = [{ kind: "user", id: "u1", text: SECRET, at: 10 }, { kind: "run", id: "i_r1", runId: "r1", at: 20 }]; });
    const runs = [run("r1", "b1", { startedAt: 1000 }), run("r2", "b1", { startedAt: 1100 })];
    for (const r of runs) await store.saveRun(r);
    for (const r of runs) expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
    await kv.set(ISSUES_KEY, { v: 1, issues: [issueOf("bot:b1", ["r1", "r2"]), issueOf("chats", ["r1", "q1"], { fp: "chats|run_failed|unknown" })] });
    const filed = await store.startBotFresh("b1");
    if (!filed.ok) throw new Error(filed.reason);
    await store.modifyConversation("b1", (c) => { c.items = [{ kind: "run", id: "i_r2", runId: "r2", at: 50 }]; c.lastRunId = "r2"; });

    expect(await store.deleteBotPastChat("b1", filed.past.id)).toBe(true);

    expect(stampKeys(kv)).toEqual(["runstamp:r2"]);
    expect(await ringIds(kv)).toEqual(["r2"]);
    const issues = (await readIssues(kv)).issues;
    expect(issues.find((i) => i.subject === "bot:b1")?.runIds).toEqual(["r2"]);
    expect(issues.find((i) => i.subject === "chats")?.runIds).toEqual(["q1"]);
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
    await kv.set(RING_KEY, { v: 1, rows: Array.from({ length: 1000 }, (_, i) => row(i, { startedAt: NOW - 10 * DAY + i, subject: `bot:s${i % 10}` })) });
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
    expect(await backfillStamps(store, kv, { now: () => NOW })).toEqual({ stamped: 1, skipped: 0 });
    expect(stampKeys(kv)).toEqual(["runstamp:new"]);
    expect((await readRing(kv)).rows.map((x) => x.runId)).toEqual(["new"]);
  });
});

const issueRec = (o: Partial<Issue> = {}): Issue => ({
  fp: `bot:b1|broken_tool_across_runs|${TOOL}`, subject: "bot:b1", signal: "broken_tool_across_runs", key: TOOL,
  state: "open", openedAt: 1000, lastSeenAt: 2000, count: 3, runIds: ["r1", "r2", "r3"], cleanSince: 0, ...o,
});

describe("a value from a newer version is left alone", () => {
  it("a newer ring is not rewritten and nothing is stamped", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 2, rows: ["future"] });
    const r = run("r1", "b1", { steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("failed");
    expect(kv.data.get(RING_KEY)).toEqual({ v: 2, rows: ["future"] });
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
  });
  it("a newer Issue book is not rewritten and the stamp is not written", async () => {
    const { kv, store } = await setup();
    await kv.set(ISSUES_KEY, { v: 2, issues: ["future"] });
    const r = run("r1", "b1");
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("failed");
    expect(kv.data.get(ISSUES_KEY)).toEqual({ v: 2, issues: ["future"] });
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
  });
  it("a version-1 value of the wrong shape is still replaced", async () => {
    const { kv, store } = await setup();
    await kv.set(RING_KEY, { v: 1, rows: "nope" });
    const r = run("r1", "b1");
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("stamped");
    expect((await readRing(kv)).rows).toHaveLength(1);
  });
});

describe("changeIssueState", () => {
  it("applies the person's choice once and says when nothing changed", async () => {
    const { kv } = await setup();
    const issue = issueRec();
    await kv.set(ISSUES_KEY, { v: 1, issues: [issue] });
    expect(await changeIssueState(kv, issue.fp, { kind: "mute" }, () => 5000)).toBe("changed");
    expect((await readIssues(kv)).issues[0]?.state).toBe("muted");
    expect(await changeIssueState(kv, issue.fp, { kind: "mute" }, () => 5000)).toBe("unchanged");
    expect(await changeIssueState(kv, "bot:b1|run_failed|", { kind: "resolve" }, () => 5000)).toBe("unchanged");
  });
  it("says unchanged when a lost swap's retry finds nothing left to change", async () => {
    class RacingKv extends MemoryKv {
      onIssuesSwap: (() => Promise<void>) | undefined;
      override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
        const hook = this.onIssuesSwap;
        if (key === ISSUES_KEY && hook) { this.onIssuesSwap = undefined; await hook(); }
        return super.compareExchange(key, expected, replacement);
      }
    }
    const kv = new RacingKv();
    const issue = issueRec();
    await kv.set(ISSUES_KEY, { v: 1, issues: [issue] });
    // Another tab mutes the same Issue after our first attempt read the book but before its swap.
    kv.onIssuesSwap = async () => { await kv.set(ISSUES_KEY, { v: 1, issues: [{ ...issue, state: "muted" }] }); };
    expect(await changeIssueState(kv, issue.fp, { kind: "mute" }, () => 5000)).toBe("unchanged");
  });
  it("fails, writing nothing, on a newer book and on a host without compare-and-swap", async () => {
    const { kv } = await setup();
    await kv.set(ISSUES_KEY, { v: 2, issues: [] });
    expect(await changeIssueState(kv, "x", { kind: "resolve" }, () => 1)).toBe("failed");
    expect(kv.data.get(ISSUES_KEY)).toEqual({ v: 2, issues: [] });
    const plain = { get: (k: string) => kv.get(k), set: (k: string, v: unknown) => kv.set(k, v) } as unknown as KvStore;
    expect(await changeIssueState(plain, "x", { kind: "resolve" }, () => 1)).toBe("failed");
  });
});

describe("clearRunHealth", () => {
  const stampTwo = async () => {
    const { kv, store } = await setup();
    for (const [id, at] of [["r1", 1000], ["r2", 1100]] as const) {
      const r = run(id, "b1", { startedAt: at, endedAt: at + 100, steps: [errorStep(TOOL)] as never });
      await store.saveRun(r);
      await stampRun(store, kv, r);
    }
    return { kv, store };
  };
  it("removes the ring, the Issues and every stamp, and records a floor", async () => {
    const { kv, store } = await stampTwo();
    expect(await clearRunHealth(store, kv, () => 9000)).toEqual({ removed: 2 });
    expect(kv.data.has(RING_KEY)).toBe(false);
    expect(kv.data.has(ISSUES_KEY)).toBe(false);
    expect(kv.data.has(runStampKey("r1")) || kv.data.has(runStampKey("r2"))).toBe(false);
    expect(kv.data.get(FLOOR_KEY)).toBe(9000);
  });
  it("a later sweep does not bring back what was cleared, but stamps newer runs", async () => {
    const { kv, store } = await stampTwo();
    await clearRunHealth(store, kv, () => 9000);
    const newer = run("r3", "b1", { startedAt: 9500, endedAt: 9600 });
    await store.saveRun(newer);
    expect(await backfillStamps(store, kv, { now: () => 10_000 })).toEqual({ stamped: 1, skipped: 0 }); // the two older runs are below the floor: not listed at all
    expect(kv.data.has(runStampKey("r3"))).toBe(true);
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
  });
  /** A store like a host without `delete`: a removal is a `null` write. */
  const noDelete = (inner: MemoryKv): KvStore => ({ get: (k) => inner.get(k), set: (k, v) => inner.set(k, v), compareExchange: (k, e, r) => inner.compareExchange(k, e, r) });
  describe("dropKey", () => {
    it("deletes where the store can", async () => {
      const mem = new MemoryKv();
      await mem.set("k", 1);
      await dropKey(mem, "k");
      expect(mem.data.has("k")).toBe(false);
    });
    it("leaves null over a present key where the store has no delete", async () => {
      const mem = new MemoryKv();
      await mem.set("k", 1);
      await dropKey(noDelete(mem), "k");
      expect(mem.data.get("k")).toBeNull();
    });
    it("writes nothing over an absent key where the store has no delete", async () => {
      const mem = new MemoryKv();
      await dropKey(noDelete(mem), "k");
      expect(mem.data.has("k")).toBe(false);
    });
  });
  it("writes null where the host has no delete, and readers see it as empty", async () => {
    const { kv, store } = await stampTwo();
    expect(await clearRunHealth(store, noDelete(kv), () => 9000)).toEqual({ removed: 2 });
    expect((await readIssues(kv)).issues).toEqual([]);
    expect((await readRing(kv)).rows).toEqual([]);
  });

  describe("alert state", () => {
    const alertState = { v: 1, deadLetters: ["d1"], runs: ["r1"], sent: {} };
    const seedAlerts = async () => {
      const { kv, store } = await stampTwo();
      await store.saveConversation(bot("b2"));
      for (const id of ["b1", "b2", "b9"]) await kv.set(alertBotKey(id), alertState); // b9 has no conversation
      await kv.set(ALERT_DEVICE_KEY, { v: 1, sent: [9000], suppressed: 0 });
      await kv.set("bot-runs:b1", { keep: 1 });
      await kv.set("run:r1", { keep: 2 });
      return { kv, store };
    };
    it("removes the alert state of every known bot and of the device, and nothing else", async () => {
      const { kv, store } = await seedAlerts();
      expect(await clearRunHealth(store, kv, () => 9000)).toEqual({ removed: 2 });
      for (const k of [alertBotKey("b1"), alertBotKey("b2"), ALERT_DEVICE_KEY, RING_KEY, ISSUES_KEY]) expect(await kv.get(k)).toBeUndefined();
      expect(await kv.get("bot-runs:b1")).toEqual({ keep: 1 });
      expect(await kv.get("run:r1")).toEqual({ keep: 2 });
    });
    it("leaves the state of a bot with no conversation to expire by retention", async () => {
      const { kv, store } = await seedAlerts();
      await clearRunHealth(store, kv, () => 9000);
      expect(await kv.get(alertBotKey("b9"))).toEqual(alertState);
    });
    it("a delete that fails for one alert key does not stop the others and does not throw", async () => {
      const { kv, store } = await seedAlerts();
      const flaky = {
        get: (k: string) => kv.get(k), set: (k: string, v: unknown) => kv.set(k, v), compareExchange: (k: string, a: unknown, b: unknown) => kv.compareExchange(k, a, b),
        delete: (k: string) => (k === alertBotKey("b1") ? Promise.reject(new Error("locked")) : kv.delete(k)),
      } as unknown as KvStore;
      await expect(clearRunHealth(store, flaky, () => 9000)).resolves.toBeUndefined(); // an alert record was not removed: not "Cleared."
      expect(await kv.get(alertBotKey("b1"))).toEqual(alertState);
      for (const k of [alertBotKey("b2"), ALERT_DEVICE_KEY, RING_KEY, ISSUES_KEY]) expect(await kv.get(k)).toBeUndefined();
    });
    it("a failing bot list is not a Clear, but the ring, the book and the device record are dropped anyway", async () => {
      const { kv, store } = await seedAlerts();
      vi.spyOn(store, "listConversations").mockRejectedValue(new Error("x"));
      expect(await clearRunHealth(store, kv, () => 9000)).toBeUndefined();
      for (const k of [ALERT_DEVICE_KEY, RING_KEY, ISSUES_KEY]) expect(await kv.get(k)).toBeUndefined();
    });
    it("on a store without delete, alert records are left as null and Clear counts no stamp", async () => {
      const mem = new MemoryKv();
      const store = new AgentStore(noDelete(mem));
      await store.saveConversation(bot("b1"));
      await mem.set(ALERT_DEVICE_KEY, { v: 1, sent: [9000], suppressed: 0 });
      await mem.set(alertBotKey("b1"), alertState);
      expect(await clearRunHealth(store, noDelete(mem), () => 9000)).toEqual({ removed: 0 });
      expect(mem.data.get(ALERT_DEVICE_KEY)).toBeNull();
      expect(mem.data.get(alertBotKey("b1"))).toBeNull();
    });
    it("deleting a bot on a store without delete is refused before its alert record is reached", async () => {
      const mem = new MemoryKv();
      const store = new AgentStore(noDelete(mem));
      await store.saveConversation(bot("b1"));
      await mem.set(alertBotKey("b1"), alertState);
      await mem.set(ALERT_DEVICE_KEY, { v: 1, sent: [9000], suppressed: 0 });
      await expect(store.deleteConversation("b1")).rejects.toThrow();
      expect(mem.data.get(alertBotKey("b1"))).toEqual(alertState);
      expect(mem.data.get(ALERT_DEVICE_KEY)).toEqual({ v: 1, sent: [9000], suppressed: 0 });
    });
    it("a circuit that opens after a Clear alerts again, from a fresh state", async () => {
      const { kv, store } = await seedAlerts();
      await kv.set(alertBotKey("b1"), { ...alertState, circuitAt: 500, sent: {} });
      await clearRunHealth(store, kv, () => 9000);
      const fresh = await kv.get<never>(alertBotKey("b1"));
      expect(fresh).toBeUndefined();
      const baseline = planBotAlert(fresh, { id: "b1", title: "Scout" }, { circuitAt: 600, deadLetterIds: [] }, 9500);
      expect(baseline.candidate).toBeUndefined(); // what is already open after a Clear is the baseline
      const later = planBotAlert(baseline.next, { id: "b1", title: "Scout" }, { circuitAt: 700, deadLetterIds: [] }, 9600);
      expect(later.candidate?.kind).toBe("circuit_opened");
      expect(await kv.get(FLOOR_KEY)).toBe(9000);
    });
  });
});

describe("readHealthChecked", () => {
  it("returns the book and the ring, and undefined when the store cannot be read or holds a newer version's value", async () => {
    const { kv } = await setup();
    await kv.set(ISSUES_KEY, { v: 1, issues: [issueRec()] });
    expect((await readHealthChecked(kv))?.book.issues).toHaveLength(1);
    expect((await readHealthChecked(kv))?.ring.rows).toEqual([]);
    await kv.set(ISSUES_KEY, { v: 2, issues: [] });
    expect(await readHealthChecked(kv)).toBeUndefined(); // "no issues" would be false: this version cannot read it
    vi.spyOn(kv, "get").mockRejectedValue(new Error("locked"));
    expect(await readHealthChecked(kv)).toBeUndefined();
    expect((await readIssues(kv)).issues).toEqual([]); // the stamp path's reader says "empty" here, which is right for it and wrong for a view
  });
});

describe("backfillStamps: stricter and cheaper", () => {
  it("repairs a stamp with the right status and no signals array", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    await kv.set(runStampKey("r1"), { v: 1, runId: "r1", status: "done" });
    expect(await backfillStamps(store, kv)).toEqual({ stamped: 1, skipped: 0 });
    expect(Array.isArray(stampOf(kv, "r1").signals)).toBe(true);
  });
  it("reads no run record when every stamp is current", async () => {
    const { kv, store } = await setup();
    for (const id of ["r1", "r2"]) {
      const r = run(id, "b1", { startedAt: id === "r1" ? 1000 : 1100 });
      await store.saveRun(r);
      await stampRun(store, kv, r);
    }
    const read = vi.spyOn(store, "getRun");
    expect(await backfillStamps(store, kv)).toEqual({ stamped: 0, skipped: 0 });
    expect(read).not.toHaveBeenCalled();
  });
  it("sub-agent, dry and waiting runs neither use up the window nor are ever read", async () => {
    const { kv, store } = await setup();
    for (let n = 0; n < 250; n++) await store.saveRun(run(`c${n}`, "b1", { startedAt: 5000 + n, endedAt: 5001 + n, parentRunId: "p" }));
    await store.saveRun(run("d1", "b1", { startedAt: 6000, endedAt: 6001, dryRun: true }));
    await store.saveRun(run("w1", "b1", { startedAt: 6001, status: "waiting" } as never));
    for (const n of [1, 2, 3]) await store.saveRun(run(`t${n}`, "b1", { startedAt: 1000 + n, endedAt: 1100 + n }));
    const read = vi.spyOn(store, "getRun");
    expect(await backfillStamps(store, kv, { now: () => 10_000 })).toEqual({ stamped: 3, skipped: 0 });
    expect(read.mock.calls.map(([id]) => id).sort()).toEqual(["t1", "t2", "t3"]); // the 252 runs that are never stamped cost nothing
    for (const n of [1, 2, 3]) expect(kv.data.has(runStampKey(`t${n}`))).toBe(true);
  });
  it("stamps at most `batch` runs a call, oldest first, and says when it stopped with runs left", async () => {
    const { kv, store } = await setup();
    for (let n = 1; n <= 8; n++) await store.saveRun(run(`r${n}`, "b1", { startedAt: 1000 + n, endedAt: 1050 + n }));
    expect(await backfillStamps(store, kv, { now: () => 10_000, batch: 5 })).toEqual({ stamped: 5, skipped: 0, more: true });
    expect(kv.data.has(runStampKey("r5"))).toBe(true);
    expect(kv.data.has(runStampKey("r6"))).toBe(false);
    expect(await backfillStamps(store, kv, { now: () => 10_000, batch: 5 })).toEqual({ stamped: 3, skipped: 0 });
    expect(await backfillStamps(store, kv, { now: () => 10_000, batch: 5 })).toEqual({ stamped: 0, skipped: 0 });
  });
});

describe("stampRun: a restamp does not count a hit twice", () => {
  it("stamping a run again after its id left the Issue's last five ids leaves the count alone", async () => {
    const { kv, store } = await setup();
    await seedBrokenTool(kv); // two earlier runs of the bot errored in TOOL: each new error is a broken tool at once
    const runs = [1, 2, 3, 4, 5, 6].map((n) => run(`r${n}`, "b1", { startedAt: 1000 + n * 100, endedAt: 1050 + n * 100, steps: [errorStep(TOOL)] as never }));
    for (const r of runs) { await store.saveRun(r); await stampRun(store, kv, r); }
    expect((await readIssues(kv)).issues[0]).toMatchObject({ count: 6, runIds: ["r2", "r3", "r4", "r5", "r6"] });
    await stampRun(store, kv, runs[0] as Run);
    expect((await readIssues(kv)).issues[0]?.count).toBe(6);
  });
  it("a run whose ring row was written but whose book write failed is counted once by the next stamp", async () => {
    const kv = new FlakyKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    await seedBrokenTool(kv);
    await kv.set(ISSUES_KEY, { v: 1, issues: [issueRec({ lastSeenAt: 0, count: 3, runIds: ["x1", "x2", "x3"] })] });
    const r = run("r1", "b1", { steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    kv.failOn = (key) => key === ISSUES_KEY;
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("failed");
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
    kv.failOn = () => false;
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("stamped");
    expect((await readIssues(kv)).issues[0]).toMatchObject({ count: 4, runIds: ["x1", "x2", "x3", "r1"] });
  });
  it("a ring that turns into a newer version between two attempts of one stamp is left alone and nothing is stamped", async () => {
    const kv = new FlakyKv();
    const store = new AgentStore(kv);
    await store.saveConversation(bot("b1"));
    const r = run("r1", "b1", { steps: [errorStep(TOOL)] as never });
    await store.saveRun(r);
    // attempt one reads the old ring and loses the swap to a newer version's write; attempt two sees `v: 2` and must not reuse attempt one's stamp
    vi.spyOn(kv, "compareExchange").mockImplementationOnce(async () => { await kv.set(RING_KEY, { v: 2, rows: ["future"] }); return false; });
    expect(await stampRun(store, kv, r, { now: () => 2500 })).toBe("failed");
    expect(kv.data.get(RING_KEY)).toEqual({ v: 2, rows: ["future"] });
    expect((await readIssues(kv)).issues).toEqual([]);
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
  });
});

describe("backfillStamps: a run that cannot be stamped", () => {
  const seed = async (store: AgentStore, n: number) => {
    for (let i = 1; i <= n; i++) await store.saveRun(run(`r${i}`, "b1", { startedAt: 1000 + i, endedAt: 1050 + i }));
  };
  it("holds no batch slot and does not say `more`", async () => {
    const { kv, store } = await setup();
    await seed(store, 4);
    const real = store.getConversation.bind(store);
    vi.spyOn(store, "getConversation").mockImplementation(async (id) => { if (id === "b1" && vi.mocked(store.getConversation).mock.calls.length === 1) throw new Error("boom"); return real(id); });
    const out = await backfillStamps(store, kv, { now: () => 10_000, batch: 3 });
    expect(out).toEqual({ stamped: 3, skipped: 1 });
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
    expect(kv.data.has(runStampKey("r4"))).toBe(true);
  });
  it("makes at most batch x sweepTriesPerBatch attempts a pass", async () => {
    const { kv, store } = await setup();
    await seed(store, 20);
    vi.spyOn(store, "getConversation").mockRejectedValue(new Error("boom"));
    const read = vi.spyOn(store, "getRun");
    const out = await backfillStamps(store, kv, { now: () => 10_000, batch: 2 });
    expect(out).toEqual({ stamped: 0, skipped: 6 });
    expect(read).toHaveBeenCalledTimes(6);
  });
  it("is left alone until stampRetryMs have passed when the caller remembers it", async () => {
    const { kv, store } = await setup();
    await seed(store, 1);
    const failed = new Map<string, number>();
    const spy = vi.spyOn(store, "getConversation").mockRejectedValue(new Error("boom"));
    await backfillStamps(store, kv, { now: () => 10_000, failed });
    expect(failed.get("r1")).toBe(10_000 + 3_600_000);
    const read = vi.spyOn(store, "getRun");
    await backfillStamps(store, kv, { now: () => 20_000, failed });
    expect(read).not.toHaveBeenCalled();
    spy.mockRestore();
    expect((await backfillStamps(store, kv, { now: () => 10_000 + 3_600_001, failed })).stamped).toBe(1);
    expect(failed.has("r1")).toBe(false);
  });
  it("does not remember a chat that was deleted", async () => {
    const { kv, store } = await setup();
    await seed(store, 1);
    vi.spyOn(store, "isDeleted").mockResolvedValue(true);
    const failed = new Map<string, number>();
    await backfillStamps(store, kv, { now: () => 10_000, failed });
    expect(failed.size).toBe(0);
  });
});

describe("a Clear that lands while a run is being stamped", () => {
  it("takes a backfilled run's records back", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    const real = store.isDeleted.bind(store);
    vi.spyOn(store, "isDeleted").mockImplementation(async (id) => { await kv.set(FLOOR_KEY, 5000); return real(id); });
    expect(await stampRun(store, kv, r, { backfilled: true })).toBe("skipped_cleared");
    expect(kv.data.has(runStampKey("r1"))).toBe(false);
    expect((await readRing(kv)).rows).toEqual([]);
  });
  it("backfillStamps reads the floor again per run: a Clear between two runs of one pass stops the rest, before any write", async () => {
    const { kv, store } = await setup();
    for (let i = 1; i <= 3; i++) await store.saveRun(run(`r${i}`, "b1", { startedAt: 1000 + i, endedAt: 1050 + i }));
    const real = store.getRun.bind(store);
    const reads = vi.spyOn(store, "getRun").mockImplementation(async (id) => {
      const found = await real(id);
      if (id === "r2") await kv.set(FLOOR_KEY, 5000);
      return found;
    });
    const conv = vi.spyOn(store, "getConversation");
    const out = await backfillStamps(store, kv, { now: () => 10_000 });
    expect(reads).toHaveBeenCalledTimes(3);
    expect(out).toEqual({ stamped: 1, skipped: 2 });
    expect(kv.data.has(runStampKey("r1"))).toBe(true);
    expect(kv.data.has(runStampKey("r2"))).toBe(false);
    expect(kv.data.has(runStampKey("r3"))).toBe(false);
    // r1 is the only run that reached `stampRun`; nothing was written, then taken back, for r2 or r3.
    expect(conv).toHaveBeenCalledTimes(1);
  });
  it("a cleared run's records are taken back without touching an Issue a later run of the same bot opened", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    const later = openIssue({ subject: "bot:b1", runIds: ["post-clear"], fp: "bot:b1|run_failed|unknown" });
    const real = store.isDeleted.bind(store);
    vi.spyOn(store, "isDeleted").mockImplementation(async (id) => {
      await kv.set(FLOOR_KEY, 5000);
      await kv.set(ISSUES_KEY, { v: 1, issues: [...((await readIssues(kv)).issues), later] });
      return real(id);
    });
    expect(await stampRun(store, kv, r, { backfilled: true })).toBe("skipped_cleared");
    expect((await readIssues(kv)).issues).toEqual([later]);
  });
  it("a cleared run's own Issue goes with it, and a run id it shared with a later run is only unlinked", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    const mine = openIssue({ fp: "bot:b1|run_failed|a", runIds: ["r1"] });
    const shared = openIssue({ fp: "bot:b1|run_failed|b", runIds: ["r1", "post-clear"] });
    const real = store.isDeleted.bind(store);
    vi.spyOn(store, "isDeleted").mockImplementation(async (id) => {
      await kv.set(FLOOR_KEY, 5000);
      await kv.set(ISSUES_KEY, { v: 1, issues: [mine, shared] });
      return real(id);
    });
    expect(await stampRun(store, kv, r, { backfilled: true })).toBe("skipped_cleared");
    expect((await readIssues(kv)).issues).toEqual([{ ...shared, runIds: ["post-clear"] }]);
  });
  it("a deleted chat still takes back every Issue of its bot", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1");
    await store.saveRun(r);
    const other = openIssue({ subject: "bot:b1", runIds: ["r9"], fp: "bot:b1|run_failed|unknown" });
    await kv.set(ISSUES_KEY, { v: 1, issues: [other] });
    const real = store.isDeleted.bind(store);
    let calls = 0;
    vi.spyOn(store, "isDeleted").mockImplementation(async (id) => (++calls === 2 ? true : real(id)));
    expect(await stampRun(store, kv, r)).toBe("skipped_deleted");
    expect((await readIssues(kv)).issues).toEqual([]);
  });
  it("clearRunHealth does not count a tombstoned stamp as removed", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("r1", "b1"));
    await kv.set(runStampKey("r1"), null);
    expect(await clearRunHealth(store, kv, () => 10_000)).toEqual({ removed: 0 });
  });
});

describe("stampRun ring cap per subject", () => {
  const seedChats = async (store: AgentStore) => store.saveConversation(chat("c1"));
  const rowsOf = (n: number, subject: string, from: number) =>
    Array.from({ length: n }, (_, i) => row(from + i, { runId: `${subject}-${i}`, subject, startedAt: from + i }));

  it("a busy chat cannot push a bot's rows out of the ring", async () => {
    const { kv, store } = await setup();
    await seedChats(store);
    await kv.set(RING_KEY, { v: 1, rows: [...rowsOf(5, "bot:b1", 1), ...rowsOf(1000, "chats", 100)] });
    const r = run("new", "c1", { startedAt: 2000, endedAt: 2500 });
    await store.saveRun(r);
    expect(await stampRun(store, kv, r)).toBe("stamped");
    const rows = (await readRing(kv)).rows;
    expect(rows.filter((x) => x.subject === "chats")).toHaveLength(THRESHOLDS.ringPerSubject);
    expect(rows.at(-1)?.runId).toBe("new");
    expect(rows.filter((x) => x.subject === "bot:b1")).toHaveLength(5);
  });

  it("caps each subject independently", async () => {
    const { kv, store } = await setup();
    await seedChats(store);
    await kv.set(RING_KEY, { v: 1, rows: [...rowsOf(150, "bot:b1", 1), ...rowsOf(150, "chats", 200)].sort((a, b) => a.startedAt - b.startedAt) });
    for (const [id, conv, at] of [["nb", "b1", 3000], ["nc", "c1", 3001]] as const) {
      const r = run(id, conv, { startedAt: at, endedAt: at + 10 });
      await store.saveRun(r);
      await stampRun(store, kv, r);
    }
    const rows = (await readRing(kv)).rows;
    expect(rows.filter((x) => x.subject === "bot:b1")).toHaveLength(100);
    expect(rows.filter((x) => x.subject === "chats")).toHaveLength(100);
    expect(rows.length).toBeLessThanOrEqual(THRESHOLDS.ringMax);
  });

  it("still holds the total cap with 11 subjects of 100 rows", async () => {
    const { kv, store } = await setup();
    const rows = Array.from({ length: 11 }, (_, s) => rowsOf(100, `bot:s${s}`, 1 + s * 100)).flat();
    await kv.set(RING_KEY, { v: 1, rows });
    const r = run("r1", "b1", { startedAt: 5000, endedAt: 5100 });
    await store.saveRun(r);
    await stampRun(store, kv, r);
    const after = (await readRing(kv)).rows;
    expect(after).toHaveLength(THRESHOLDS.ringMax);
    expect(after.at(-1)?.runId).toBe("r1");
    expect(after[0]?.runId).toBe("bot:s1-1");
  });
});

describe("raiseFloor and runHealthSettingOf", () => {
  const rejecting = (kv: MemoryKv, which: "get" | "set"): KvStore =>
    ({ get: (k: string) => (which === "get" ? Promise.reject(new Error("locked")) : kv.get(k)), set: () => Promise.reject(new Error("locked")) }) as unknown as KvStore;

  it("raises the floor, never lowers it, and replaces a stored non-number", async () => {
    const kv = new MemoryKv();
    expect(await raiseFloor(kv, 5000)).toBe("raised");
    expect(kv.data.get(FLOOR_KEY)).toBe(5000);
    expect(await raiseFloor(kv, 4000)).toBe("unchanged");
    expect(kv.data.get(FLOOR_KEY)).toBe(5000);
    expect(await raiseFloor(kv, 6000)).toBe("raised");
    expect(kv.data.get(FLOOR_KEY)).toBe(6000);
    await kv.set(FLOOR_KEY, "x");
    expect(await raiseFloor(kv, 100)).toBe("raised");
    expect(kv.data.get(FLOOR_KEY)).toBe(100);
  });
  it("answers failed, and never throws, when the store cannot be read or written", async () => {
    const kv = new MemoryKv();
    expect(await raiseFloor(rejecting(kv, "get"), 5000)).toBe("failed");
    expect(await raiseFloor(rejecting(kv, "set"), 5000)).toBe("failed");
  });
  it("works on a store without compareExchange (a plain write)", async () => {
    const kv = new MemoryKv();
    const plain = { get: (k: string) => kv.get(k), set: (k: string, v: unknown) => kv.set(k, v) } as unknown as KvStore;
    expect(await raiseFloor(plain, 5000)).toBe("raised");
    expect(kv.data.get(FLOOR_KEY)).toBe(5000);
  });
  it("runHealthSettingOf passes true, false and undefined through; any other value is not an off", async () => {
    const kv = new MemoryKv();
    expect(await runHealthSettingOf(true, kv, () => 2000)).toBe(true);
    expect(await runHealthSettingOf(undefined, kv, () => 2000)).toBeUndefined();
    expect(await runHealthSettingOf("false", kv, () => 2000)).toBeUndefined();
    expect(await runHealthSettingOf(0, kv, () => 2000)).toBeUndefined();
    expect(kv.data.has(FLOOR_KEY)).toBe(false);
    expect(await runHealthSettingOf(false, kv, () => 2000)).toBe(false);
    expect(kv.data.get(FLOOR_KEY)).toBe(2000);
  });
  it("runHealthSettingOf still answers false when the store throws", async () => {
    expect(await runHealthSettingOf(false, rejecting(new MemoryKv(), "get"), () => 2000)).toBe(false);
    expect(await runHealthSettingOf(false, rejecting(new MemoryKv(), "set"), () => 2000)).toBe(false);
  });
  it("a run from the off period is not stamped later; a Clear never lowers the floor", async () => {
    const { kv, store } = await setup();
    await store.saveRun(run("x", "b1", { startedAt: 1000, endedAt: 1100 }));
    await store.saveRun(run("y", "b1", { startedAt: 3000, endedAt: 3100 }));
    await runHealthSettingOf(false, kv, () => 2000);
    await backfillStamps(store, kv, { now: () => 10_000 });
    expect(kv.data.has(runStampKey("y"))).toBe(true);
    expect(kv.data.has(runStampKey("x"))).toBe(false);
    await clearRunHealth(store, kv, () => 1500);
    expect(kv.data.get(FLOOR_KEY)).toBe(2000);
    await clearRunHealth(store, kv, () => 2500);
    expect(kv.data.get(FLOOR_KEY)).toBe(2500);
  });
  it("a Clear that cannot record its floor reports undefined", async () => {
    const { kv, store } = await setup();
    expect(await clearRunHealth(store, rejecting(kv, "set"))).toBeUndefined();
  });
});

describe("circuit Issues in the store", () => {
  const FP = "bot:b1|circuit_opened|";
  /** Counts the writes the Issue book receives. */
  class CountingKv extends MemoryKv {
    swaps = 0;
    override async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
      const ok = await super.compareExchange(key, expected, replacement);
      if (key === ISSUES_KEY && ok) this.swaps += 1;
      return ok;
    }
  }
  it("records an opening once and shows it in readIssues", async () => {
    const kv = new CountingKv();
    expect(await recordCircuitOpened(kv, "b1", 500, () => 10_000)).toBe("recorded");
    expect(await recordCircuitOpened(kv, "b1", 500, () => 10_000)).toBe("unchanged");
    expect(kv.swaps).toBe(1);
    expect((await readIssues(kv)).issues).toMatchObject([{ fp: FP, state: "open", openedAt: 500, count: 1, runIds: [] }]);
  });
  it("is removed by clearRunHealth with the rest", async () => {
    const { kv, store } = await setup();
    await recordCircuitOpened(kv, "b1", 5000, () => 10_000);
    await clearRunHealth(store, kv);
    expect((await readIssues(kv)).issues).toEqual([]);
  });
  it("leaves a newer version's book exactly as it is, and fails", async () => {
    const kv = new MemoryKv();
    await kv.set(ISSUES_KEY, { v: 2, issues: [] });
    expect(await recordCircuitOpened(kv, "b1", 500)).toBe("failed");
    expect(await recordCircuitClosed(kv, "b1")).toBe("failed");
    expect(kv.data.get(ISSUES_KEY)).toEqual({ v: 2, issues: [] });
  });
  it("never throws when the atomic write does", async () => {
    class Throwing extends MemoryKv {
      override async compareExchange(): Promise<boolean> { throw new Error("disk"); }
    }
    expect(await recordCircuitOpened(new Throwing(), "b1", 500)).toBe("failed");
    const open = new Throwing();
    await open.set(ISSUES_KEY, { v: 1, issues: [{ fp: FP, subject: "bot:b1", signal: "circuit_opened", state: "open", openedAt: 1, lastSeenAt: 1, count: 1, runIds: [], cleanSince: 0 }] });
    expect(await recordCircuitClosed(open, "b1")).toBe("failed");
  });
  it("ignores an opening older than the last Clear, and records a newer one", async () => {
    const kv = new CountingKv();
    await kv.set(FLOOR_KEY, 600);
    expect(await recordCircuitOpened(kv, "b1", 500, () => 10_000)).toBe("unchanged");
    expect(kv.swaps).toBe(0);
    expect(kv.data.get(ISSUES_KEY)).toBeUndefined();
    expect(await recordCircuitOpened(kv, "b1", 700, () => 10_000)).toBe("recorded");
  });
  it("is not undone by a circuit that is still open after a Clear", async () => {
    const { kv, store } = await setup();
    expect(await recordCircuitOpened(kv, "b1", 500, () => 10_000)).toBe("recorded");
    await clearRunHealth(store, kv, () => 5000);
    expect(await recordCircuitOpened(kv, "b1", 500, () => 10_000)).toBe("unchanged");
    expect((await readIssues(kv)).issues).toEqual([]);
    expect(await recordCircuitOpened(kv, "b1", 6000, () => 10_000)).toBe("recorded");
  });
  it("closes the Issue when the circuit closes, and a later opening brings it back", async () => {
    const kv = new MemoryKv();
    await recordCircuitOpened(kv, "b1", 500, () => 10_000);
    expect(await recordCircuitClosed(kv, "b1", () => 10_500)).toBe("closed");
    expect((await readIssues(kv)).issues[0]).toMatchObject({ state: "resolved", resolvedReason: "clean", resolvedAt: 10_500 });
    expect(await recordCircuitClosed(kv, "b1", () => 10_600)).toBe("unchanged");
    expect(await recordCircuitOpened(kv, "b1", 11_000, () => 11_000)).toBe("recorded");
    expect((await readIssues(kv)).issues[0]).toMatchObject({ state: "open", cameBack: true, count: 2 });
  });
  it("leaves a muted Issue and an empty book as they are", async () => {
    const kv = new MemoryKv();
    expect(await recordCircuitClosed(kv, "b1")).toBe("unchanged");
    await kv.set(ISSUES_KEY, { v: 1, issues: [{ fp: FP, subject: "bot:b1", signal: "circuit_opened", state: "muted", openedAt: 1, lastSeenAt: 1, count: 1, runIds: [], cleanSince: 0 }] });
    expect(await recordCircuitClosed(kv, "b1")).toBe("unchanged");
  });
});
