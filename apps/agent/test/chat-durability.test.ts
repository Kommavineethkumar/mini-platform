// A chat's discoverability and deletion across views and instances that share one storage:
// - a chat whose record is saved but whose list entry is not is found again by any instance, after any reload, from a
//   durable repair marker written before the record (independent of unsent messages);
// - a deleted chat is never brought back by a save or repair that interleaves with its deletion (durable tombstone).
// Every interleaving below is forced deterministically by holding one storage write until another instance is done.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AgentStore, ConversationDeletedError, ConversationFencedError, ConversationWriteUncertainError, FENCE, K, MemoryKv, REPAIR_GRACE_MS, RUN_TOMBSTONE, WRITE_ID, sha256Hex, tombstoneKey } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";

/** Storage shared by every instance, whose compare-and-swap writes can be held or failed per key. */
class SharedKv extends MemoryKv {
  hold: ((key: string) => Promise<void> | undefined) | undefined;
  fail: ((key: string) => boolean) | undefined;
  /** Reads of these keys fail. */
  failGet: ((key: string) => boolean) | undefined;
  /** The swap is applied, then the call fails anyway (its response is lost): an ambiguous write that landed. */
  lostReply: ((key: string, replacement: unknown) => boolean) | undefined;
  override async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
    await this.hold?.(key);
    if (this.fail?.(key)) throw new Error("storage offline");
    if (this.lostReply?.(key, replacement)) { await super.compareExchange(key, expected, replacement); throw new Error("connection reset"); }
    return super.compareExchange(key, expected, replacement);
  }
  override async get<T>(key: string): Promise<T | undefined> {
    if (this.failGet?.(key)) throw new Error("storage offline");
    return super.get<T>(key);
  }
  override async delete(key: string): Promise<void> {
    await this.hold?.(key);
    if (this.fail?.(key)) throw new Error("storage offline");
    return super.delete(key);
  }
}

/** A gate: `wait` blocks until `open`; `reached` resolves once something waits on it. */
function gate() {
  let open!: () => void;
  let reached!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const arrived = new Promise<void>((r) => (reached = r));
  return { open, done: false, reached: arrived, wait: () => { reached(); return opened; } };
}

const conv = (id: string, at = 1): Conversation => ({ id, title: `Chat ${id}`, items: [], history: [], createdAt: at, updatedAt: at }) as Conversation;
const listed = async (s: AgentStore) => (await s.listConversations()).map((c) => c.id);

describe("tombstone keys", () => {
  it("hash matches SHA-256 and never names the chat", () => {
    for (const t of ["", "abc", "x".repeat(55), "y".repeat(56), "z".repeat(200), "émoji ✓"]) expect(sha256Hex(t)).toBe(createHash("sha256").update(t).digest("hex"));
    expect(tombstoneKey("conv_secret")).not.toContain("conv_secret");
    expect(tombstoneKey("a")).not.toBe(tombstoneKey("b"));
  });
});

describe("durable repair marker (record committed, list not)", () => {
  it("a chat whose list write failed is listed by another instance after a reload, with no unsent record involved", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    kv.fail = (key) => key === K.convIndex;
    const err = await a.saveConversation(conv("c1")).catch((e: unknown) => e);
    // The save stands (the failed list entry is marked for repair, not reported as a failed save).
    expect(err).toMatchObject({ id: "c1" });
    // The marker was written before the record and outlives instance `a` (its memory is gone with the reload).
    expect((await a.pendingRepairs()).map((m) => m.id)).toEqual(["c1"]);
    expect(kv.data.has(K.conv("c1"))).toBe(true);
    expect(kv.data.get(K.convIndex)).toBeUndefined();
    kv.fail = undefined;
    const b = new AgentStore(kv);
    expect(await listed(b)).toEqual(["c1"]);
    expect(await b.pendingRepairs()).toEqual([]);
  });

  it("a crash after the record and before the list is repaired on the next load", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    // The page dies while its list write is in flight: that write never lands, nothing after it runs.
    kv.hold = (key) => (key === K.convIndex ? new Promise<void>(() => {}) : undefined);
    void a.saveConversation(conv("c2"));
    await new Promise((r) => setTimeout(r, 0));
    expect(kv.data.has(K.conv("c2"))).toBe(true);
    kv.hold = undefined;
    expect(await listed(new AgentStore(kv))).toEqual(["c2"]);
  });

  it("a marker that cannot be written fails the save before the record is written", async () => {
    const kv = new SharedKv();
    kv.fail = (key) => key === K.unindexed;
    await expect(new AgentStore(kv).saveConversation(conv("c3"))).rejects.toThrow("storage offline");
    expect(kv.data.has(K.conv("c3"))).toBe(false);
  });

  it("an already-listed chat writes no marker; a successful first save leaves none", async () => {
    const kv = new SharedKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("c4"));
    expect(kv.data.get(K.unindexed)).toEqual([]);
    const writes: string[] = [];
    kv.hold = (key) => { writes.push(key); return undefined; };
    await s.saveConversation(conv("c4", 2));
    // (The save's own index mark goes in before the record and out after the list entry; no repair marker is written.)
    expect(writes.filter((k) => k !== K.convIndexPending)).toEqual([K.conv("c4"), K.convIndex]);
    expect(writes).not.toContain(K.unindexed);
  });

  it("a marker whose record is not written yet is kept for its writer, and dropped once stale", async () => {
    const kv = new SharedKv();
    let now = 1_000;
    const s = new AgentStore(kv, { now: () => now });
    await kv.set(K.unindexed, [{ id: "pending", at: now }]);
    expect(await listed(s)).toEqual([]);
    expect((await s.pendingRepairs()).map((m) => m.id)).toEqual(["pending"]);
    now += REPAIR_GRACE_MS;
    expect(await listed(s)).toEqual([]);
    expect(await s.pendingRepairs()).toEqual([]);
  });
});

describe("deletion tombstone across instances", () => {
  it("a save racing a deletion in another instance never resurrects the chat (record nor list)", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    const b = new AgentStore(kv);
    await a.saveConversation(conv("d1"));
    // A run in instance `a` saves again; it is held right after its record write, at its list write.
    const g = gate();
    kv.hold = (key) => { if (!(key === K.convIndex && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = a.saveConversation(conv("d1", 5)).catch((e: unknown) => e);
    await g.reached;
    kv.hold = undefined;
    await b.deleteConversation("d1");
    g.open();
    expect(await saving).toBeInstanceOf(ConversationDeletedError);
    expect(kv.data.has(K.conv("d1"))).toBe(false);
    expect(await listed(new AgentStore(kv))).toEqual([]);
  });

  it("a save that starts after the record was deleted (a long-held run) is refused", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await a.saveConversation(conv("d2"));
    await new AgentStore(kv).deleteConversation("d2");
    await expect(a.saveConversation(conv("d2", 9))).rejects.toBeInstanceOf(ConversationDeletedError);
    await expect(a.updateConversation("d2", { pinned: true })).resolves.toBeUndefined();
    expect([...kv.data.keys()].filter((k) => k !== tombstoneKey("d2") && k.includes("d2"))).toEqual([]);
  });

  it("a repair racing a deletion in another instance takes its own list entry out again", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    // `d3`'s record exists with a repair marker (its list write failed earlier).
    kv.fail = (key) => key === K.convIndex;
    await a.saveConversation(conv("d3")).catch(() => undefined);
    kv.fail = undefined;
    // Instance `r` reconciles on load: it read the record and is held at its list write.
    const r = new AgentStore(kv);
    const g = gate();
    kv.hold = (key) => { if (!(key === K.convIndex && !g.done)) return undefined; g.done = true; return g.wait(); };
    const repairing = r.reindexConversation("d3");
    await g.reached;
    kv.hold = undefined;
    await new AgentStore(kv).deleteConversation("d3");
    g.open();
    expect(await repairing).toBe(false);
    expect(kv.data.get(K.convIndex)).toEqual([]);
    expect(await r.pendingRepairs()).toEqual([]);
    expect(await listed(new AgentStore(kv))).toEqual([]);
  });

  it("a stale marker of a deleted chat never lists it, even if a record reappeared", async () => {
    const kv = new SharedKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("d4"));
    await s.deleteConversation("d4");
    // An old version of a view wrote the record back without checking the tombstone, and left a marker.
    await kv.set(K.conv("d4"), conv("d4"));
    await kv.set(K.unindexed, [{ id: "d4", at: 1 }]);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(kv.data.has(K.conv("d4"))).toBe(false);
    expect(await s.pendingRepairs()).toEqual([]);
    expect(kv.data.has(tombstoneKey("d4"))).toBe(true);
  });
});

const isWriteOf = (key: string) => (k: string) => k === key;

describe("a record write racing a deletion, whose list write fails (P1)", () => {
  it("the deletion post-check runs even though the list write failed: the deleted transcript does not stay", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    const b = new AgentStore(kv);
    // A new chat's first save in `a`: marker written, tombstone checked, its record swap held in flight.
    const g = gate();
    kv.hold = (key) => { if (!(key === K.conv("p1") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = a.saveConversation(conv("p1")).catch((e: unknown) => e);
    await g.reached;
    // `b` deletes it; its own marker settling fails (storage refuses the record key), so it cannot fence `a`: the deletion
    // fails closed (never reported done with an unfenced marker) and stays pending, its route back kept.
    kv.fail = isWriteOf(K.conv("p1"));
    await expect(b.deleteConversation("p1")).rejects.toThrow("storage offline");
    expect(await b.deletionState("p1")).toBe("pending");
    expect(await b.pendingRepairs()).toHaveLength(1);
    // The held record write lands after the deletion began, and `a`'s list write then fails: refused all the same.
    kv.fail = isWriteOf(K.convIndex);
    g.open();
    expect(await saving).toBeInstanceOf(ConversationDeletedError);
    kv.fail = undefined;
    // Still pending: listed as the route back until a deleter finishes; the retry removes the transcript and settles.
    expect(await listed(new AgentStore(kv))).toEqual(["p1"]);
    await b.deleteConversation("p1");
    expect(await b.deletionState("p1")).toBe("done");
    expect(await b.getConversation("p1")).toBeUndefined();
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await b.pendingRepairs()).toEqual([]);
    // A marker is fenced before it goes: at most a content-free fence stays under the record key (no transcript).
    expect(Object.keys((kv.data.get(K.conv("p1")) ?? {}) as object)).toEqual(kv.data.has(K.conv("p1")) ? [FENCE] : []);
  });

  it("a post-check that cannot read keeps the marker; any instance then removes the resurrected record", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    const g = gate();
    kv.hold = (key) => { if (!(key === K.conv("p2") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = a.saveConversation(conv("p2")).catch((e: unknown) => e);
    await g.reached;
    kv.fail = isWriteOf(K.conv("p2"));
    await expect(new AgentStore(kv).deleteConversation("p2")).rejects.toThrow("storage offline");
    kv.fail = isWriteOf(K.convIndex);
    kv.failGet = (key) => key === tombstoneKey("p2");
    g.open();
    // Reported saved (the record holds it), never as unsent: whether a deletion raced it is not known here.
    expect(await saving).toMatchObject({ id: "p2" });
    expect(kv.data.has(K.conv("p2"))).toBe(true);
    kv.fail = undefined;
    kv.failGet = undefined;
    const r = new AgentStore(kv);
    // The failed deletion is pending: listed as its route back until a retry finishes it.
    expect(await listed(r)).toEqual(["p2"]);
    await r.deleteConversation("p2");
    expect(await listed(r)).toEqual([]);
    expect(await r.getConversation("p2")).toBeUndefined();
    expect(await r.pendingRepairs()).toEqual([]);
  });

  it("a save of a listed chat whose record was deleted under it fails its swap and is refused", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await a.saveConversation(conv("p3"));
    const g = gate();
    kv.hold = (key) => { if (!(key === K.conv("p3") && !g.done)) return undefined; g.done = true; return g.wait(); };
    kv.fail = undefined;
    const saving = a.saveConversation(conv("p3", 7)).catch((e: unknown) => e);
    await g.reached;
    await new AgentStore(kv).deleteConversation("p3");
    kv.fail = isWriteOf(K.convIndex);
    g.open();
    expect(await saving).toBeInstanceOf(ConversationDeletedError);
    kv.fail = undefined;
    expect(kv.data.has(K.conv("p3"))).toBe(false);
    expect(await listed(new AgentStore(kv))).toEqual([]);
  });
});

describe("repair markers are fenced, never removed under a live writer (P1)", () => {
  it("two writers of one new chat: the one that finishes first removes only its own marker", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    const b = new AgentStore(kv);
    const g = gate();
    kv.hold = (key) => { if (!(key === K.conv("m1") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const aSaving = a.saveConversation(conv("m1", 1)).catch((e: unknown) => e);
    await g.reached;
    await b.saveConversation(conv("m1", 2));
    // `a`'s marker is still there, under `a`'s own attempt.
    const left = await b.pendingRepairs();
    expect(left).toHaveLength(1);
    expect(left[0].attempt).toEqual(expect.any(String));
    // `a` lands its record (after re-reading `b`'s) and its list write fails: its marker stays for repair.
    kv.fail = isWriteOf(K.convIndex);
    g.open();
    expect(await aSaving).toMatchObject({ id: "m1" });
    expect(await a.pendingRepairs()).toEqual(left);
    kv.fail = undefined;
    expect(await listed(new AgentStore(kv))).toEqual(["m1"]);
    expect(await a.pendingRepairs()).toEqual([]);
  });

  it("a writer suspended past the grace period is fenced: its record never lands untracked", async () => {
    const kv = new SharedKv();
    let now = 1_000;
    const a = new AgentStore(kv, { now: () => now });
    const g = gate();
    kv.hold = (key) => { if (!(key === K.conv("m2") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = a.saveConversation(conv("m2")).catch((e: unknown) => e);
    await g.reached;
    const r = new AgentStore(kv, { now: () => now });
    // Young: its writer is left to finish (nothing fenced, nothing removed).
    expect(await listed(r)).toEqual([]);
    expect(await r.pendingRepairs()).toHaveLength(1);
    expect(kv.data.has(K.conv("m2"))).toBe(false);
    // Stale: fenced first, only then removed.
    now += REPAIR_GRACE_MS;
    expect(await listed(r)).toEqual([]);
    expect(await r.pendingRepairs()).toEqual([]);
    expect((kv.data.get(K.conv("m2")) as Record<string, unknown>)[FENCE]).toHaveLength(1);
    // The suspended writer resumes: its in-flight swap fails, and it sees its attempt fenced. Nothing was saved.
    g.open();
    expect(await saving).toBeInstanceOf(ConversationFencedError);
    expect(await r.getConversation("m2")).toBeUndefined();
    expect(await listed(r)).toEqual([]);
    // A later save of that chat (a new attempt) goes over the fence and keeps it.
    await r.saveConversation(conv("m2", 3));
    expect((await r.getConversation("m2"))?.updatedAt).toBe(3);
    expect(kv.data.get(K.conv("m2"))).toMatchObject({ [FENCE]: [expect.any(String)] });
    expect(await listed(r)).toEqual(["m2"]);
  });

  it("a deleter fences live writers of the chat before removing their markers", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    const g = gate();
    kv.hold = (key) => { if (!(key === K.conv("m3") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const saving = a.saveConversation(conv("m3")).catch((e: unknown) => e);
    await g.reached;
    await new AgentStore(kv).deleteConversation("m3");
    expect(await a.pendingRepairs()).toEqual([]);
    g.open();
    expect(await saving).toBeInstanceOf(ConversationFencedError);
    expect(await a.getConversation("m3")).toBeUndefined();
    expect(await listed(new AgentStore(kv))).toEqual([]);
  });
});

describe("ambiguous record writes are resolved by attempt identity, or kept uncertain (P1)", () => {
  it("a write that landed but lost its reply is found by readback: saved", async () => {
    const kv = new SharedKv();
    const s = new AgentStore(kv);
    kv.lostReply = (key) => key === K.conv("w1");
    await expect(s.saveConversation(conv("w1"))).resolves.toMatchObject({ id: "w1" });
    expect((kv.data.get(K.conv("w1")) as Record<string, unknown>)[WRITE_ID]).toEqual(expect.any(String));
    expect(await s.getConversation("w1")).not.toHaveProperty(WRITE_ID);
    kv.lostReply = undefined;
    expect(await listed(s)).toEqual(["w1"]);
  });

  it("a failed write over an existing record is fenced: a definitive failure, and its late replay cannot land", async () => {
    const kv = new SharedKv();
    const s = new AgentStore(kv);
    await s.saveConversation(conv("w2", 1));
    const before = kv.data.get(K.conv("w2"));
    let replay: [unknown, unknown] | undefined;
    const swap = MemoryKv.prototype.compareExchange;
    kv.fail = (key) => key === K.conv("w2") && !replay;
    const orig = kv.compareExchange.bind(kv);
    kv.compareExchange = async (key, expected, replacement) => {
      if (key === K.conv("w2") && !replay) { replay = [expected, replacement]; throw new Error("timeout"); }
      return orig(key, expected, replacement);
    };
    await expect(s.saveConversation(conv("w2", 9))).rejects.toThrow("timeout");
    expect((await s.getConversation("w2"))?.updatedAt).toBe(1);
    expect(kv.data.get(K.conv("w2"))).not.toEqual(before);
    // The request that timed out reaches storage now: it expected the old value, so it is refused.
    expect(await swap.call(kv, K.conv("w2"), replay![0], replay![1])).toBe(false);
    expect((await s.getConversation("w2"))?.updatedAt).toBe(1);
  });

  it("a failed first write that cannot be fenced is uncertain, never 'not saved'; its marker stays", async () => {
    const kv = new SharedKv();
    const s = new AgentStore(kv);
    kv.fail = isWriteOf(K.conv("w3"));
    const err = await s.saveConversation(conv("w3")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConversationWriteUncertainError);
    expect((err as ConversationWriteUncertainError).conversation.id).toBe("w3");
    expect((await s.pendingRepairs()).map((m) => m.id)).toEqual(["w3"]);
  });
});

describe("a deletion that stops part way keeps its manifest and route until it is finished (review P1)", () => {
  /** Chat `id` with a run its transcript lists but the run index does not (a crashed start): only the record names it. */
  async function chatWithOrphanRun(s: AgentStore, id: string) {
    await s.saveConversation({ ...conv(id), items: [{ kind: "run", runId: `r_${id}` }] } as unknown as Conversation);
    await s.saveRun({ id: `r_${id}`, conversationId: id, steps: [] } as unknown as Run, false);
  }

  it("a deleter that crashes after its tombstone: a reindex elsewhere keeps the record and list entry, and a retry cleans every run", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await chatWithOrphanRun(a, "d1");
    // Its run record cannot be removed: the deletion stops after its tombstone (with the run manifest).
    kv.fail = isWriteOf(K.run("r_d1"));
    await expect(a.deleteConversation("d1")).rejects.toThrow("storage offline");
    kv.fail = undefined;
    const b = new AgentStore(kv);
    expect(await b.deletionState("d1")).toBe("pending");
    // The repair sees the tombstone but leaves the deletion's manifest (its run roots) and the way back to finish it.
    expect(await b.reindexConversation("d1")).toBe(true);
    expect(await listed(b)).toEqual(["d1"]);
    expect((await b.getConversation("d1"))?.items).toHaveLength(1);
    expect(kv.data.has(K.run("r_d1"))).toBe(true);
    // Still deleted: nothing may save it meanwhile.
    await expect(b.saveConversation(conv("d1", 9))).rejects.toBeInstanceOf(ConversationDeletedError);
    await b.deleteConversation("d1");
    // The run stays as the permanent run tombstone, so a save of it still in flight can never land.
    expect(kv.data.get(K.run("r_d1"))).toEqual(RUN_TOMBSTONE);
    expect(kv.data.has(K.conv("d1"))).toBe(false);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await b.deletionState("d1")).toBe("done");
  });

  it("a reindex while the deleter is held mid-way never takes its record or route; the deleter then finishes", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await chatWithOrphanRun(a, "d2");
    const g = gate();
    kv.hold = (key) => { if (!(key === K.run("r_d2") && !g.done)) return undefined; g.done = true; return g.wait(); };
    const deleting = a.deleteConversation("d2");
    await g.reached;
    const b = new AgentStore(kv);
    expect(await b.reindexConversation("d2")).toBe(true);
    expect(await b.getConversation("d2")).toBeDefined();
    expect(await listed(b)).toEqual(["d2"]);
    g.open();
    await deleting;
    expect(kv.data.get(K.run("r_d2"))).toEqual(RUN_TOMBSTONE);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await b.deletionState("d2")).toBe("done");
  });

  it("a deleter that crashes after removing the record: the record's absence is no proof of completion, the route stays until a retry finishes", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await chatWithOrphanRun(a, "d3");
    kv.fail = isWriteOf(K.convIndex);
    await expect(a.deleteConversation("d3")).rejects.toThrow("storage offline");
    kv.fail = undefined;
    expect(kv.data.has(K.conv("d3"))).toBe(false);
    expect(await a.deletionState("d3")).toBe("pending");
    const b = new AgentStore(kv);
    // Kept listed (from the tombstone's summary) and still pending: only the deleter's completion ends it.
    expect(await b.reindexConversation("d3")).toBe(true);
    expect(await listed(b)).toEqual(["d3"]);
    expect(await b.deletionState("d3")).toBe("pending");
    await b.deleteConversation("d3");
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await b.deletionState("d3")).toBe("done");
  });

  it("a cleanup step the caller adds (unsent messages) that fails keeps the record and route: the deletion is not done", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await chatWithOrphanRun(a, "d4");
    await expect(a.deleteConversation("d4", { beforeUnlist: async () => { throw new Error("purge failed"); } })).rejects.toThrow("purge failed");
    expect(await listed(new AgentStore(kv))).toEqual(["d4"]);
    expect(await a.getConversation("d4")).toBeDefined();
    expect(await a.deletionState("d4")).toBe("pending");
    let ran = 0;
    await a.deleteConversation("d4", { beforeUnlist: async () => { ran++; } });
    expect(ran).toBe(1);
    expect(await listed(new AgentStore(kv))).toEqual([]);
    expect(await a.deletionState("d4")).toBe("done");
  });

  it("a tombstone written by an older version (no pending flag) is settled as a finished deletion, as before", async () => {
    const kv = new SharedKv();
    const a = new AgentStore(kv);
    await a.saveConversation(conv("d5"));
    await kv.set(tombstoneKey("d5"), { at: 1 });
    expect(await a.reindexConversation("d5")).toBe(false);
    expect(await listed(a)).toEqual([]);
    expect(kv.data.has(K.conv("d5"))).toBe(false);
  });
});
