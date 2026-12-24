// Review P1 hardening of chat deletion: sub-agent runs are owned by their root chat and registered before their first
// write; run saves fail closed on tombstone, manifest and removal failures; a purge is confirmed by reading back (also on
// hosts without compare-and-swap); chats written back by versions older than tombstones are removed again; a bot's
// deletion claim (the fence older versions honor) is kept; a bot's unsent purge runs before its deletion completes.
import { describe, expect, it } from "vitest";
import {
  AgentStore, CATALOG_PAGE_MAX, ConversationDeletedError, ConversationDeletionUnsupportedError, K, MemoryKv, RUN_TOMBSTONE,
  runRegistryKey, tombstoneCatalogKey, tombstoneDigest, tombstoneKey,
} from "../src/core/store";
import type { Conversation, KvStore, Run } from "../src/core/types";

class TestKv extends MemoryKv {
  holdSet: ((key: string) => Promise<void> | undefined) | undefined;
  failGet: ((key: string) => boolean) | undefined;
  failWrite: ((key: string) => boolean) | undefined;
  onDelete: ((key: string) => void) | undefined;
  /** Keys whose delete storage silently ignores (legacy data it keeps). */
  sticky = new Set<string>();
  override async get<T>(key: string): Promise<T | undefined> {
    if (this.failGet?.(key)) throw new Error("storage offline");
    return super.get<T>(key);
  }
  override async set(key: string, value: unknown): Promise<void> {
    await this.holdSet?.(key);
    if (this.failWrite?.(key)) throw new Error("storage offline");
    return super.set(key, value);
  }
  override async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
    await this.holdSet?.(key);
    if (this.failWrite?.(key)) throw new Error("storage offline");
    return super.compareExchange(key, expected, replacement);
  }
  override async delete(key: string): Promise<void> {
    if (this.failWrite?.(key)) throw new Error("storage offline");
    if (!this.sticky.has(key)) await super.delete(key);
    this.onDelete?.(key);
  }
}

/** A host without compare-and-swap (older hosts): plain reads, writes and deletes only. */
class NoCasKv implements KvStore {
  data = new Map<string, unknown>();
  /** Keys whose delete storage silently ignores (legacy data it keeps). */
  sticky = new Set<string>();
  onDelete: ((key: string) => void) | undefined;
  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<void> {
    if (!this.sticky.has(key)) this.data.delete(key);
    this.onDelete?.(key);
  }
}

function gate() {
  let open!: () => void;
  let reached!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const arrived = new Promise<void>((r) => (reached = r));
  return { open, done: false, reached: arrived, wait: () => { reached(); return opened; } };
}

const conv = (id: string, runs: string[] = [], extra: Partial<Conversation> = {}): Conversation =>
  ({ id, title: `Chat ${id}`, items: runs.map((runId) => ({ kind: "run", runId })), history: [], createdAt: 1, updatedAt: 1, ...extra }) as unknown as Conversation;
const run = (id: string, conversationId: string, o: { sub?: string; root?: string } = {}): Run =>
  ({ id, conversationId, startedAt: 1, steps: o.sub ? [{ kind: "tool", subRunId: o.sub }] : [], ...(o.root ? { rootConversationId: o.root } : {}) }) as unknown as Run;
/** A deleted run's record: the permanent fence (or never written). Never a live run. */
const fenced = (kv: { data: Map<string, unknown> }, rid: string) => {
  const v = kv.data.get(K.run(rid));
  return v === undefined || JSON.stringify(v) === JSON.stringify(RUN_TOMBSTONE);
};
const listed = async (s: AgentStore) => (await s.listConversations()).map((c) => c.id);

describe("sub-agent runs belong to their root chat (review P1)", () => {
  it("an unindexed sub-run saved under its own sub-chat id, never named by its parent's record, goes with the root chat", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("r1", ["top_r1"]));
    await s.saveRun(run("top_r1", "r1"));
    // The parent's record does not name it yet (its step's save is still to come): only the registry does. Indexed runs
    // are registered too, before any of their data.
    await s.saveRun(run("sub_r1", "sub-conv-1", { root: "r1" }), false);
    expect(await kv.get(runRegistryKey("r1"))).toEqual(["top_r1", "sub_r1"]);
    await s.deleteConversation("r1");
    expect(fenced(kv, "sub_r1")).toBe(true);
    expect(fenced(kv, "top_r1")).toBe(true);
    expect(kv.data.has(runRegistryKey("r1"))).toBe(false);
    expect(await s.deletionState("r1")).toBe("done");
  });

  it("a late sub-run save after the root chat's deletion is refused before anything of it is written", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("r2"));
    await s.deleteConversation("r2");
    await expect(new AgentStore(kv).saveRun(run("late_r2", "sub-conv-2", { root: "r2" }), false)).rejects.toBeInstanceOf(ConversationDeletedError);
    expect(fenced(kv, "late_r2")).toBe(true);
    expect(kv.data.has(runRegistryKey("r2"))).toBe(false);
  });

  it("a sub-run whose write was in flight across the whole deletion is removed by its own post-check, registry and all", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("r3"));
    const g = gate();
    kv.holdSet = (key) => { if (!(key === K.run("held_r3") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = new AgentStore(kv).saveRun(run("held_r3", "sub-conv-3", { root: "r3" }), false).catch((e: unknown) => e);
    await g.reached;
    // Registered before its payload: the deleter finds it (manifest), finishes, and the registry goes.
    await s.deleteConversation("r3");
    expect((await s.deletionState("r3"))).toBe("done");
    g.open();
    expect(await saving).toBeInstanceOf(ConversationDeletedError);
    expect(fenced(kv, "held_r3")).toBe(true);
    expect(kv.data.has(runRegistryKey("r3"))).toBe(false);
  });
});

describe("run saves fail closed on storage failures (review P1)", () => {
  it("a tombstone that cannot be read fails the save before the run is written", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    kv.failGet = (k) => k === tombstoneKey("f1");
    await expect(s.saveRun(run("x_f1", "sub", { root: "f1" }), false)).rejects.toThrow("storage offline");
    expect(kv.data.has(K.run("x_f1"))).toBe(false);
  });

  it("a manifest that cannot take a late run fails its save (pending deletion), nothing written", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("f2", ["t_f2"]));
    await s.saveRun(run("t_f2", "f2"));
    kv.failWrite = (k) => k === K.run("t_f2");
    await expect(s.deleteConversation("f2")).rejects.toThrow("storage offline");
    expect(await s.deletionState("f2")).toBe("pending");
    kv.failWrite = (k) => k === tombstoneKey("f2");
    await expect(s.saveRun(run("late_f2", "sub", { root: "f2" }), false)).rejects.toThrow("storage offline");
    expect(kv.data.has(K.run("late_f2"))).toBe(false);
  });

  it("a write in flight across the whole deletion never lands after it, even if the writer crashes before its post-check", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("f3"));
    const g = gate();
    // Held between its read and its compare-and-swap; the deletion fences the record and drops the registry meanwhile.
    kv.holdSet = (key) => { if (!(key === K.run("held_f3") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = new AgentStore(kv).saveRun(run("held_f3", "sub-f3", { root: "f3" }), false).catch((e: unknown) => e);
    await g.reached;
    await s.deleteConversation("f3");
    expect(await s.deletionState("f3")).toBe("done");
    // The writer "crashes" right after its payload write: its post-check can never run.
    kv.failGet = (k) => k === tombstoneKey("f3");
    g.open();
    expect(await saving).toBeInstanceOf(ConversationDeletedError);
    kv.failGet = undefined;
    expect(fenced(kv, "held_f3")).toBe(true);
    expect(await s.getRun("held_f3")).toBeUndefined();
    expect(kv.data.has(runRegistryKey("f3"))).toBe(false);
  });

  it("a payload that landed before the deletion, whose writer then crashed before its post-check, is found and fenced", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("f4"));
    let reads = 0;
    // The second tombstone read is the post-check: the writer crashes there, after its payload landed.
    kv.failGet = (k) => k === tombstoneKey("f4") && ++reads === 2;
    await expect(s.saveRun(run("crash_f4", "sub-f4", { root: "f4" }), false)).rejects.toThrow("storage offline");
    kv.failGet = undefined;
    expect(kv.data.has(K.run("crash_f4"))).toBe(true);
    await s.deleteConversation("f4");
    expect(await s.deletionState("f4")).toBe("done");
    expect(fenced(kv, "crash_f4")).toBe(true);
    expect(kv.data.has(runRegistryKey("f4"))).toBe(false);
  });
});

describe("purges are confirmed by reading back, also without compare-and-swap (review P1)", () => {
  it("a host without delete refuses the deletion before anything is written", async () => {
    const kv = new NoCasKv();
    const noDelete: KvStore = { get: (k) => kv.get(k), set: (k, v) => kv.set(k, v) };
    const s = new AgentStore(noDelete);
    await s.saveConversation(conv("n0"));
    await expect(s.deleteConversation("n0")).rejects.toThrow("cannot delete");
    expect(await s.deletionState("n0")).toBe("none");
  });

  it("pre-existing data storage keeps (its delete silently ignored) is never reported purged: pending, listed, retried", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("n1"));
    await kv.set(K.draft("n1"), "legacy draft");
    kv.sticky.add(K.draft("n1"));
    await expect(s.deleteConversation("n1")).rejects.toThrow("could not be removed");
    expect(await s.deletionState("n1")).toBe("pending");
    expect(await listed(s)).toEqual(["n1"]);
    kv.sticky.clear();
    await s.deleteConversation("n1");
    expect(await s.deletionState("n1")).toBe("done");
    expect(kv.data.has(K.draft("n1"))).toBe(false);
    expect(await listed(s)).toEqual([]);
  });

  it("a legacy record written back by a plain write mid-deletion is found and removed before completion", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("n2", ["t_n2"]));
    await s.saveRun(run("t_n2", "n2"));
    let wrote = false;
    kv.onDelete = (key) => {
      if (key === K.ctl("t_n2") && !wrote) { wrote = true; void kv.set(K.conv("n2"), conv("n2", ["t_n2"])); }
    };
    await s.deleteConversation("n2");
    expect(wrote).toBe(true);
    expect(await s.getConversation("n2")).toBeUndefined();
    expect(await s.deletionState("n2")).toBe("done");
  });
});

describe("hosts without compare-and-swap (review P1)", () => {
  it("refuse deletion before anything is written: the chat, its runs and its list entry stay intact", async () => {
    const kv = new NoCasKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("q1", ["t_q1"]));
    await s.saveRun(run("t_q1", "q1"));
    await expect(s.deleteConversation("q1")).rejects.toBeInstanceOf(ConversationDeletionUnsupportedError);
    expect(await s.deletionState("q1")).toBe("none");
    expect(kv.data.has(tombstoneKey("q1"))).toBe(false);
    expect(await s.getRun("t_q1")).toBeDefined();
    expect(await listed(s)).toEqual(["q1"]);
  });

  it("concurrent saves racing a refused deletion lose nothing and no deletion is left half done", async () => {
    const kv = new NoCasKv();
    const a = new AgentStore(kv);
    const b = new AgentStore(kv);
    await a.saveConversation(conv("q2"));
    const results = await Promise.allSettled([
      a.deleteConversation("q2"),
      ...Array.from({ length: 8 }, (_, i) => b.saveRun(run(`r${i}_q2`, "q2"))),
      b.deleteConversation("q2"),
    ]);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof ConversationDeletionUnsupportedError)).toBe(true);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(2);
    for (let i = 0; i < 8; i++) expect(await a.getRun(`r${i}_q2`)).toBeDefined();
    expect(await a.deletionState("q2")).toBe("none");
  });
});

describe("tombstone catalog capacity (review P1)", () => {
  it("a full page spills to the next one of its shard; every page stays well under 1 MiB and is still read", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("cap1"));
    const d = tombstoneDigest("cap1");
    const filler = Array.from({ length: CATALOG_PAGE_MAX }, (_, i) => `${d[0]}${i.toString(16).padStart(63, "0")}`);
    await kv.set(tombstoneCatalogKey(d, 0), filler);
    await s.deleteConversation("cap1");
    expect(kv.data.get(tombstoneCatalogKey(d, 0))).toHaveLength(CATALOG_PAGE_MAX);
    expect(kv.data.get(tombstoneCatalogKey(d, 1))).toEqual([d]);
    expect(new TextEncoder().encode(JSON.stringify(filler)).byteLength).toBeLessThan(1024 * 1024 / 3);
    // An older version writes the chat back: the page-1 digest still catches it.
    await kv.set(K.conv("cap1"), conv("cap1"));
    await kv.set(K.convIndex, [{ id: "cap1", title: "Chat cap1", updatedAt: 9 }]);
    expect(await listed(new AgentStore(kv))).toEqual([]);
  });

  it("concurrent deleters appending to the same shard lose no digest", async () => {
    const kv = new TestKv();
    const ids = Array.from({ length: 40 }, (_, i) => `cc${i}`);
    const s = new AgentStore(kv);
    for (const id of ids) await s.saveConversation(conv(id));
    await Promise.all(ids.map((id) => new AgentStore(kv).deleteConversation(id)));
    const all = new Set<string>();
    for (const [k, v] of kv.data) if (k.startsWith("conversations:tombstones:")) for (const x of v as string[]) all.add(x);
    for (const id of ids) expect(all.has(tombstoneDigest(id))).toBe(true);
  });
});

describe("tombstone catalog reads in batches", () => {
  class BatchKv extends TestKv {
    batches: string[][] = [];
    async getMany(keys: readonly string[]): Promise<unknown[]> {
      this.batches.push([...keys]);
      return Promise.all(keys.map((k) => super.get(k)));
    }
  }

  it("reads every shard's page in one round trip, and a full page's next page in the next one", async () => {
    const kv = new BatchKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("b1"));
    await s.saveConversation(conv("b2"));
    const d = tombstoneDigest("b1");
    const filler = Array.from({ length: CATALOG_PAGE_MAX }, (_, i) => `${d[0]}${i.toString(16).padStart(63, "0")}`);
    await kv.set(tombstoneCatalogKey(d, 0), filler);
    await s.deleteConversation("b1");
    // An older version writes the chat back: the digest on the shard's second page still catches it.
    await kv.set(K.conv("b1"), conv("b1"));
    await kv.set(K.convIndex, [{ id: "b1", title: "Chat b1", updatedAt: 9 }, { id: "b2", title: "Chat b2", updatedAt: 8 }]);
    const fresh = new AgentStore(kv);
    kv.batches = [];
    expect((await fresh.listConversations()).map((x) => x.id)).toEqual(["b2"]);
    const catalog = kv.batches.filter((b) => b.some((k) => k.startsWith("conversations:tombstones")));
    expect(catalog[0]).toHaveLength(1 + 16);
    expect(catalog[1]).toEqual([tombstoneCatalogKey(d, 1)]);
    // The full page is cached: the next listing reads only the pages that can still change, in one batch.
    kv.batches = [];
    await fresh.listConversations();
    const again = kv.batches.filter((b) => b.some((k) => k.startsWith("conversations:tombstones")));
    expect(again).toHaveLength(1);
    expect(again[0]).not.toContain(tombstoneCatalogKey(d, 0));
    expect(again[0]).toContain(tombstoneCatalogKey(d, 1));
  });
});

describe("mixed clients: versions older than tombstones (review P1)", () => {
  it("an older client overwriting a fenced run mid-deletion (plain write) is fenced again before the deletion completes", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("m3", ["t_m3"]));
    await s.saveRun(run("t_m3", "m3"));
    let wrote = false;
    kv.onDelete = (key) => {
      if (key === K.ctl("t_m3") && !wrote) { wrote = true; void MemoryKv.prototype.set.call(kv, K.run("t_m3"), run("t_m3", "m3")); }
    };
    await s.deleteConversation("m3");
    expect(wrote).toBe(true);
    expect(fenced(kv, "t_m3")).toBe(true);
    expect(await s.deletionState("m3")).toBe("done");
  });

  it("HARD LIMIT: an older client's unindexed, unregistered sub-run written after the deletion is done is not found", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("m4"));
    await s.deleteConversation("m4");
    // The older client writes blindly (overwriting no fence: the run was never known) and crashes before any index.
    await MemoryKv.prototype.set.call(kv, K.run("orphan_m4"), run("orphan_m4", "sub-m4", { root: "m4" }));
    await s.listConversations();
    await s.deleteConversation("m4");
    // No key enumeration on the host: nothing names this run, so it survives. Documented, not claimed as handled.
    expect(kv.data.has(K.run("orphan_m4"))).toBe(true);
  });

  it("a deleted chat an older version writes back (record, list entry, run) is never listed again and is removed", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("m1", ["t_m1"]));
    await s.saveRun(run("t_m1", "m1"));
    await s.deleteConversation("m1");
    // The older version, suspended across the deletion, saves blindly: plain writes, no marker, no tombstone check.
    await kv.set(K.conv("m1"), conv("m1", ["t_m1", "old_m1"]));
    await kv.set(K.convIndex, [{ id: "m1", title: "Chat m1", updatedAt: 9 }]);
    await kv.set(K.run("old_m1"), run("old_m1", "m1"));
    await kv.set(K.runIndex, [{ id: "old_m1", conversationId: "m1", startedAt: 9 }]);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(kv.data.has(K.conv("m1"))).toBe(false);
    expect(fenced(kv, "old_m1")).toBe(true);
    expect(await s.listRuns()).toEqual([]);
    expect(await listed(s)).toEqual([]);
  });

  it("a bot's deletion claim (the outbox fence older versions honor) stays after its deletion, also via the plain path", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("m2", [], { bot: true } as Partial<Conversation>));
    const claim = { deleted: true, id: "claim-1", started: true };
    await kv.set(K.outbox("m2"), claim);
    await s.deleteConversation("m2");
    expect(await kv.get(K.outbox("m2"))).toEqual(claim);
    // A retry through the plain path (record already gone, so not known as a bot) keeps it too.
    await s.deleteConversation("m2");
    expect(await kv.get(K.outbox("m2"))).toEqual(claim);
    expect(await s.deletionState("m2")).toBe("done");
  });
});

describe("a bot's unsent purge runs before its deletion completes (review P1)", () => {
  it("a purge that fails (or a crash there) leaves the deletion pending and listed: the retry route survives", async () => {
    const kv = new TestKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("b1", [], { bot: true } as Partial<Conversation>));
    await kv.set(K.outbox("b1"), { deleted: true, id: "claim", started: true });
    await expect(s.finishBotDeletion("b1", { beforeUnlist: async () => { throw new Error("purge failed"); } })).rejects.toThrow("purge failed");
    expect(await s.deletionState("b1")).toBe("pending");
    expect(await listed(new AgentStore(kv))).toEqual(["b1"]);
    const order: string[] = [];
    await s.finishBotDeletion("b1", { beforeUnlist: async () => { order.push(`purge:${await s.deletionState("b1")}`); } });
    expect(order).toEqual(["purge:pending"]);
    expect(await s.deletionState("b1")).toBe("done");
    expect(await listed(new AgentStore(kv))).toEqual([]);
  });
});
