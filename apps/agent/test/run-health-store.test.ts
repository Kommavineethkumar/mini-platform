// Run-health storage: the stamp, the recent ring and the Issue book, written once per run, safely, and never for a chat
// that was deleted while the run was being stamped.
import { describe, expect, it } from "vitest";
import { ISSUES_KEY, RING_KEY, backfillStamps, readIssues, readRing, runStampKey, stampRun } from "../src/core/run-health-store";
import type { RunStamp } from "../src/core/run-health";
import type { RingRow } from "../src/core/run-health-rules";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";

const SECRET = "PRIVATE-PROMPT-TEXT";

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

describe("stampRun", () => {
  it("stamps a run and writes the stamp, ring row and no free text", async () => {
    const { kv, store } = await setup();
    const r = run("r1", "b1", { steps: [errorStep("web.fetch")] as never, segments: [{ type: "text", text: SECRET }] as never });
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
    // A circuit opening opens an Issue at once, so the book has something to leave unchanged.
    await store.saveConversation({ ...bot("b1"), botHealth: { runs: 1, failures: 1, circuitOpen: true, circuitOpenedAt: 1500 } } as unknown as Conversation);
    const r = run("r1", "b1");
    await store.saveRun(r);
    const now = () => 2500;
    expect(await stampRun(store, kv, r, { now })).toBe("stamped");
    const firstStamp = stampOf(kv, "r1");
    const firstBook = await readIssues(kv);
    expect(firstBook.issues.length).toBeGreaterThan(0);
    expect(await stampRun(store, kv, r, { now })).toBe("stamped");
    expect(stampOf(kv, "r1")).toEqual(firstStamp);
    expect((await readRing(kv)).rows).toHaveLength(1);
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
    // Three earlier runs of this bot errored in "web.fetch": the fourth with that error is a broken tool across runs.
    await kv.set(RING_KEY, { v: 1, rows: [row(1, { errTools: ["web.fetch"] }), row(2, { errTools: ["web.fetch"] }), row(3, { subject: "chats", errTools: ["web.fetch"] })] });
    const r = run("r1", "b1", { startedAt: 5000, steps: [errorStep("web.fetch")] as never });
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
