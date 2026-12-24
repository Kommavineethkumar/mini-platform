// A chat's deletion keeps a durable run manifest (in its pending tombstone) from before anything is removed until its
// deleter confirms every run gone: no crash, concurrent deleter, lost index entry, missing record or late run save loses a
// run id, and completion is never inferred from the record's absence. Interleavings are forced by holding storage calls.
import { describe, expect, it } from "vitest";
import { AgentStore, K, MemoryKv, RUN_TOMBSTONE, tombstoneKey } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";

class TestKv extends MemoryKv {
  hold: ((key: string, replacement?: unknown) => Promise<void> | undefined) | undefined;
  fail: ((key: string) => boolean) | undefined;
  override async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
    await this.hold?.(key, replacement);
    if (this.fail?.(key)) throw new Error("storage offline");
    return super.compareExchange(key, expected, replacement);
  }
  override async delete(key: string): Promise<void> {
    await this.hold?.(key);
    if (this.fail?.(key)) throw new Error("storage offline");
    return super.delete(key);
  }
}

function gate() {
  let open!: () => void;
  let reached!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const arrived = new Promise<void>((r) => (reached = r));
  return { open, done: false, reached: arrived, wait: () => { reached(); return opened; } };
}

const conv = (id: string, runs: string[] = []): Conversation =>
  ({ id, title: `Chat ${id}`, items: runs.map((runId) => ({ kind: "run", runId })), history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;
const run = (id: string, conversationId: string, sub?: string): Run => ({ id, conversationId, startedAt: 1, steps: sub ? [{ kind: "tool", subRunId: sub }] : [] }) as unknown as Run;
const listed = async (s: AgentStore) => (await s.listConversations()).map((c) => c.id);
const indexed = async (s: AgentStore) => (await s.listRuns()).map((r) => r.id);

/** Chat `id`: a transcript run (with a sub-run) and a run only the run index names (a crashed start). */
async function chat(s: AgentStore, id: string) {
  await s.saveConversation(conv(id, [`t_${id}`]));
  await s.saveRun(run(`t_${id}`, id, `sub_${id}`), false);
  await s.saveRun(run(`sub_${id}`, id), false);
  await s.saveRun(run(`idx_${id}`, id));
}
/** Run `rid`'s record is a live run (not absent, not the permanent fence a deletion leaves). */
const live = (kv: TestKv, rid: string) => {
  const v = kv.data.get(K.run(rid));
  return v !== undefined && JSON.stringify(v) !== JSON.stringify(RUN_TOMBSTONE);
};
const runKeys = (kv: TestKv, id: string) => [`t_${id}`, `sub_${id}`, `idx_${id}`].filter((r) => live(kv, r));

describe("deletion run manifest (review P1)", () => {
  it("run index entries go only after their run records; a crash and a lost index entry never lose an index-only run", async () => {
    const kv = new TestKv();
    const a = new AgentStore(kv);
    await chat(a, "c1");
    kv.fail = (k) => k === K.run("idx_c1");
    await expect(a.deleteConversation("c1")).rejects.toThrow("storage offline");
    kv.fail = undefined;
    // Its index entry is still there (nothing removed it before its record went)...
    expect((await kv.get<{ id: string }[]>(K.runIndex))?.map((r) => r.id)).toContain("idx_c1");
    expect(await a.deletionState("c1")).toBe("pending");
    // ...and even when the index loses it (another writer, an older version), the manifest still names it.
    await kv.set(K.runIndex, []);
    const b = new AgentStore(kv);
    await b.deleteConversation("c1");
    expect(runKeys(kv, "c1")).toEqual([]);
    expect(await b.deletionState("c1")).toBe("done");
    // DC3: a finished tombstone keeps no run ids, no summary.
    expect(kv.data.get(tombstoneKey("c1"))).toEqual({ at: expect.any(Number) });
    expect(kv.data.get(K.deleting)).toEqual([]);
  });

  it("two deleters interleaved (one held mid-way while the other finishes): every run goes, the deletion ends done", async () => {
    const kv = new TestKv();
    const a = new AgentStore(kv);
    await chat(a, "c2");
    const g = gate();
    kv.hold = (key) => { if (!(key === K.run("idx_c2") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const first = a.deleteConversation("c2");
    await g.reached;
    const b = new AgentStore(kv);
    await b.deleteConversation("c2");
    expect(await b.deletionState("c2")).toBe("done");
    g.open();
    await first;
    expect(runKeys(kv, "c2")).toEqual([]);
    expect(await indexed(b)).toEqual([]);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await a.deletionState("c2")).toBe("done");
  });

  it("a second deleter that starts after the first crashed, with the record and index entries already gone, uses the manifest", async () => {
    const kv = new TestKv();
    const a = new AgentStore(kv);
    await chat(a, "c3");
    kv.fail = (k) => k === K.run("t_c3");
    await expect(a.deleteConversation("c3")).rejects.toThrow("storage offline");
    kv.fail = undefined;
    await kv.delete(K.conv("c3"));
    await kv.set(K.runIndex, []);
    await new AgentStore(kv).deleteConversation("c3");
    expect(runKeys(kv, "c3")).toEqual([]);
    expect(await a.deletionState("c3")).toBe("done");
  });

  it("a record missing before cleanup is not completion: the chat stays listed from its tombstone, pending, until a retry", async () => {
    const kv = new TestKv();
    const a = new AgentStore(kv);
    await chat(a, "c4");
    kv.fail = (k) => k === K.run("sub_c4");
    await expect(a.deleteConversation("c4")).rejects.toThrow("storage offline");
    kv.fail = undefined;
    // The record and its list entry disappear before cleanup finished.
    await kv.delete(K.conv("c4"));
    await kv.set(K.convIndex, []);
    const b = new AgentStore(kv);
    expect(await listed(b)).toEqual(["c4"]);
    expect(await b.reindexConversation("c4")).toBe(true);
    expect(await b.deletionState("c4")).toBe("pending");
    expect(live(kv, "sub_c4")).toBe(true);
    await b.deleteConversation("c4");
    expect(runKeys(kv, "c4")).toEqual([]);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await b.deletionState("c4")).toBe("done");
  });

  it("a run saved while the deletion is pending joins the manifest; one saved after it is done is removed at once", async () => {
    const kv = new TestKv();
    const a = new AgentStore(kv);
    await chat(a, "c5");
    kv.fail = (k) => k === K.run("t_c5");
    await expect(a.deleteConversation("c5")).rejects.toThrow("storage offline");
    kv.fail = undefined;
    // Unindexed, not in the transcript: only the manifest can name it. The save is refused (never written).
    await expect(a.saveRun(run("late_c5", "c5"), false)).rejects.toThrow("deleted");
    expect((kv.data.get(tombstoneKey("c5")) as { runs: string[] }).runs).toContain("late_c5");
    await a.deleteConversation("c5");
    expect(live(kv, "late_c5")).toBe(false);
    await expect(a.saveRun(run("after_c5", "c5"))).rejects.toThrow("deleted");
    expect(live(kv, "after_c5")).toBe(false);
    expect(await indexed(a)).toEqual([]);
  });

  it("a completion racing a late run save looks again: the swap to done fails and the late run is removed first", async () => {
    const kv = new TestKv();
    const a = new AgentStore(kv);
    await chat(a, "c6");
    const g = gate();
    kv.hold = (key, replacement) =>
      key === tombstoneKey("c6") && replacement && !(replacement as { pending?: boolean }).pending && !g.done ? (g.done = true, g.wait()) : undefined;
    const deleting = a.deleteConversation("c6");
    await g.reached;
    await expect(new AgentStore(kv).saveRun(run("race_c6", "c6"), false)).rejects.toThrow("deleted");
    g.open();
    await deleting;
    expect(live(kv, "race_c6")).toBe(false);
    expect(runKeys(kv, "c6")).toEqual([]);
    expect(await a.deletionState("c6")).toBe("done");
  });
});
