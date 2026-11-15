// The tab owner record (handoffClaim.ts) against an in-memory KV with the host's compareExchange semantics.
import { describe, expect, it, vi } from "vitest";
vi.mock("./mini", () => ({ mini: {} }));
const { APPLIED_PER_TAB, CommitUncertainError, HANDOFF_LEASE_MS, beginTransition, claimHolder, ownTxn, parseRecord, recordKey, strandedMarker } = await import("./handoffClaim");
import type { AtomicKv, Begin, TabRecord } from "./handoffClaim";
import { asHostRead } from "./test-support/hostJson";

/** KV with an atomic compare-exchange (structural equality, like serde_json's), and switches for failures. */
function memoryKv() {
  const data = new Map<string, unknown>();
  const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
  const kv = {
    data, readFails: false, casFails: false, casThrowsAfterApply: false, cas: 0,
    /** The next this-many reads fail; the next this-many exchanges fail before applying (an unanswered request). */
    readFailures: 0, casFailures: 0,
    async get(key: string) {
      if (kv.readFails || (kv.readFailures > 0 && kv.readFailures--)) throw new Error("storage offline");
      return asHostRead(structuredClone(data.get(key))); // as the host returns it: keys sorted
    },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (kv.casFails || (kv.casFailures > 0 && kv.casFailures--)) throw new Error("disk failed");
      kv.cas++;
      if (!same(data.get(key), expected)) return false;
      if (replacement === undefined) data.delete(key); else data.set(key, structuredClone(replacement));
      if (kv.casThrowsAfterApply) { kv.casThrowsAfterApply = false; throw new Error("connection reset"); }
      return true;
    },
  } satisfies AtomicKv & Record<string, unknown>;
  return kv;
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]));
  return v;
}
const stored = (kv: ReturnType<typeof memoryKv>, tab = "t") => parseRecord(kv.data.get(recordKey(tab))) as TabRecord;
const quick = { sleep: async () => {} };
const leased = (c: Begin) => { if (c.kind !== "leased") throw new Error(`expected a lease, got ${c.kind}`); return c; };

describe("tab owner record: transactions", () => {
  it("commits holder and hand-off id in one exchange; a redelivery is a replay", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    expect(stored(kv).txn).toMatchObject({ by: "pop", doc: "d1", op: "h1" });
    expect(await c.commit()).toBe(true);
    expect(stored(kv)).toEqual({ v: 2, epoch: 2, holder: "pop", applied: ["h1"] });
    expect(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d2" })).toEqual({ kind: "replay" });
  });

  it("abort keeps the holder and records nothing, so a later delivery applies it", async () => {
    const kv = memoryKv();
    kv.data.set(recordKey("t"), { v: 2, epoch: 4, holder: "main", applied: [] });
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    expect(c.from).toBe("main");
    await c.abort();
    expect(stored(kv)).toEqual({ v: 2, epoch: 6, holder: "main", applied: [] });
    expect(await c.commit()).toBe(false); // ended: a late commit cannot apply it
    expect((await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" })).kind).toBe("leased");
  });

  it("a superseded move writes nothing", async () => {
    const kv = memoryKv();
    expect(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", check: async () => false })).toEqual({ kind: "superseded" });
    expect(kv.data.has(recordKey("t"))).toBe(false);
  });

  it("paused mover whose transaction expired: a competitor's hand-off preempts it, and the mover's late commit is fenced", async () => {
    const kv = memoryKv();
    let now = 1_000;
    const mover = leased(await beginTransition(kv, "t", "popA", { ...quick, op: "hA", doc: "dA", now: () => now }));
    // While the mover's transaction is young, the competitor waits.
    const sleeps: number[] = [];
    const competitor = beginTransition(kv, "t", "popB", { op: "hB", doc: "dB", now: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; } });
    const won = leased(await competitor);
    expect(sleeps.length).toBeGreaterThan(0);
    expect(now).toBeGreaterThanOrEqual(1_000 + HANDOFF_LEASE_MS);
    expect(await won.commit()).toBe(true);
    // The mover was only paused (its process kept running): it comes back and tries to commit.
    expect(await mover.commit()).toBe(false);
    expect(stored(kv)).toMatchObject({ holder: "popB", applied: ["hB"] });
    expect(stored(kv).applied).not.toContain("hA");
    await mover.abort(); // and its abort cannot undo the winner
    expect(stored(kv)).toMatchObject({ holder: "popB" });
  });

  it("an abort can restore the stale marker it preempted (a failed reclaim stays recoverable); that mover stays fenced", async () => {
    const kv = memoryKv();
    let now = 1_000;
    await claimHolder(kv, "t", "src", { allow: () => true, doc: "dS" });
    const mover = leased(await beginTransition(kv, "t", "dst", { ...quick, doc: "dD", now: () => now }));
    const moverTxn = stored(kv).txn!;
    now += HANDOFF_LEASE_MS;
    const reclaim = leased(await beginTransition(kv, "t", "src", { ...quick, doc: "dS", maxRounds: 2, now: () => now }));
    expect(reclaim.preempted).toEqual(moverTxn);
    const epoch = stored(kv).epoch;
    await reclaim.abort({ restore: reclaim.preempted });
    expect(stored(kv)).toMatchObject({ holder: "src", epoch: epoch + 1, txn: moverTxn }); // still stranded: a later attempt sees it
    expect(await mover.commit()).toBe(false); // the restored marker is not the record the mover wrote
    expect(stored(kv)).toMatchObject({ holder: "src", txn: moverTxn });
    // A later reclaim preempts it again and settles the record.
    const again = leased(await beginTransition(kv, "t", "src", { ...quick, doc: "dS", maxRounds: 2, now: () => now }));
    expect(again.preempted).toEqual(moverTxn);
    expect(await again.commit()).toBe(true);
    expect(stored(kv).txn).toBeUndefined();
  });

  it("paused mover vs an explicit take: the take preempts at once and the mover is fenced", async () => {
    const kv = memoryKv();
    const mover = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    const manual = leased(await beginTransition(kv, "t", "main", { ...quick, doc: "dm", preemptAfterMs: 0 }));
    expect(await manual.commit()).toBe(true);
    expect(await mover.commit()).toBe(false);
    expect(stored(kv)).toMatchObject({ holder: "main", applied: [] });
    // The fenced hand-off was not applied: a redelivery runs again (its `check` decides whether it is still current).
    expect(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d2", check: async (rec) => rec?.holder !== "main" })).toEqual({ kind: "superseded" });
  });

  it("an earlier document of the same view is preempted at once; this document's own transaction is waited for", async () => {
    const kv = memoryKv();
    const old = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "old" }));
    const fresh = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "new" }));
    expect(await old.commit()).toBe(false);
    expect(await fresh.commit()).toBe(true);
    const mine = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "new" }));
    await expect(beginTransition(kv, "t", "pop", { ...quick, doc: "new", maxRounds: 3 })).rejects.toThrow(/still moving/);
    await mine.abort();
  });

  it("a v1 record (leased hand-offs) is read: its applied ids count, and its lease is another document's transaction", async () => {
    const kv = memoryKv();
    kv.data.set(recordKey("t"), { v: 1, applied: ["h0"] });
    expect(await beginTransition(kv, "t", "pop", { ...quick, op: "h0" })).toEqual({ kind: "replay" });
    kv.data.set(recordKey("t"), { v: 1, applied: [], pending: { id: "h1", by: "popA", until: 5_000 } });
    expect(parseRecord(kv.data.get(recordKey("t")))).toMatchObject({ v: 2, epoch: 0, txn: { by: "popA", op: "h1", at: 5_000 - HANDOFF_LEASE_MS } });
    const c = leased(await beginTransition(kv, "t", "popB", { ...quick, op: "h2", now: () => 6_000 }));
    expect(await c.commit()).toBe(true);
    expect(stored(kv)).toMatchObject({ v: 2, holder: "popB", applied: ["h2"] });
  });

  it("fails closed on storage errors and unreadable records", async () => {
    const kv = memoryKv();
    kv.readFails = true;
    await expect(beginTransition(kv, "t", "pop", { ...quick, op: "h1" })).rejects.toThrow("storage offline");
    kv.readFails = false; kv.casFails = true;
    await expect(beginTransition(kv, "t", "pop", { ...quick, op: "h1" })).rejects.toThrow("disk failed");
    kv.casFails = false;
    kv.data.set(recordKey("t"), "garbage");
    expect(await beginTransition(kv, "t", "pop", { ...quick, op: "h1" })).toEqual({ kind: "replay" });
    expect(stored(kv)).toEqual({ v: 2, epoch: 1, applied: ["h1"] });
    kv.data.set(recordKey("t"), "garbage");
    expect((await beginTransition(kv, "t", "pop", quick)).kind).toBe("leased"); // a take without an id replaces it
  });

  it("a commit whose exchange threw after it went through still reports the commit", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1" }));
    kv.casThrowsAfterApply = true;
    expect(await c.commit()).toBe(true);
    expect(stored(kv)).toMatchObject({ holder: "pop", applied: ["h1"] });
  });

  it("a commit whose answer was lost and whose readback failed is not mistaken for a loss when the retry finds it applied", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1" }));
    // The exchange goes through but its answer is lost; the readback fails, so the commit exchanges again and that
    // exchange answers false (the record is already the committed one). That false is not a preemption.
    kv.casThrowsAfterApply = true; kv.readFailures = 1;
    expect(await c.commit()).toBe(true);
    expect(c.committedEpoch).toBe(2);
    expect(stored(kv)).toEqual({ v: 2, epoch: 2, holder: "pop", applied: ["h1"] });
  });

  it("a commit storage cannot confirm is uncertain, rolls nothing back, and settles against the record it meant to write", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    kv.casThrowsAfterApply = true; kv.readFails = true;
    await expect(c.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    expect(c.committedEpoch).toBeUndefined();
    await c.abort(); // what callers run on any failure: a no-op, never a rollback of a move that may have happened
    kv.readFails = false;
    expect(stored(kv)).toEqual({ v: 2, epoch: 2, holder: "pop", applied: ["h1"] });
    expect(await c.settle()).toBe("committed");
    expect(c.committedEpoch).toBe(2);
    await expect(c.commit()).rejects.toBeInstanceOf(CommitUncertainError); // commit is answered once; `settle` carries the outcome
  });

  it("settling an uncertain commit: still ours is committed now; provably replaced is fenced; moved on since is abandoned", async () => {
    // Nothing went through and the record is still exactly ours: the commit is written when settled.
    const a = memoryKv();
    const ca = leased(await beginTransition(a, "t", "pop", quick));
    a.casFailures = 1; a.readFails = true;
    await expect(ca.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    a.readFails = false;
    expect(await ca.settle()).toBe("committed");
    expect(stored(a)).toMatchObject({ epoch: 2, holder: "pop" });

    // Nothing went through and a competitor replaced our record (the one write at our epoch + 1): fenced.
    const b = memoryKv();
    const cb = leased(await beginTransition(b, "t", "pop", { ...quick, doc: "d1" }));
    b.casFailures = 1; b.readFails = true;
    await expect(cb.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    b.readFails = false;
    const rival = leased(await beginTransition(b, "t", "main", { ...quick, preemptAfterMs: 0, doc: "d2" }));
    expect(rival.fence).toBe(cb.fence + 1);
    expect(await cb.settle()).toBe("fenced");
    expect(cb.committedEpoch).toBeUndefined();
    expect(stored(b).txn).toMatchObject({ by: "main" }); // the rival's transaction is untouched

    // Our commit went through, then another take moved the tab on (epoch + 2): which way it went is not provable from
    // what is stored, so it is never rolled back as a loss; but nothing of ours can land any more, so it is final
    // (`abandoned`) and stops running: this document is not blocked from taking the tab again.
    const c = memoryKv();
    const cc = leased(await beginTransition(c, "t", "pop", { ...quick, doc: "d1" }));
    c.casThrowsAfterApply = true; c.readFails = true;
    await expect(cc.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    c.readFails = false;
    expect(await leased(await beginTransition(c, "t", "main", { ...quick, preemptAfterMs: 0, doc: "d2" })).commit()).toBe(true);
    expect(ownTxn(cc.marker, "pop", "d1")).toBe(true);
    expect(await cc.settle()).toBe("abandoned");
    expect(cc.committedEpoch).toBeUndefined();
    expect(ownTxn(cc.marker, "pop", "d1")).toBe(false);
    expect(await cc.settle()).toBe("abandoned"); // final: no further storage calls decide otherwise
    expect(stored(c)).toMatchObject({ epoch: 4, holder: "main" });
    expect((await beginTransition(c, "t", "pop", { ...quick, doc: "d1", maxRounds: 1 })).kind).toBe("leased");
  });

  it("a commit that finds the record moved on past it ends at once (abandoned), without blocking this document's next take", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    // The exchange goes through, its answer is lost; before the readback another take moves the tab on (epoch + 2).
    kv.casThrowsAfterApply = true;
    const realGet = kv.get.bind(kv);
    let moved = false;
    kv.get = async (k: string) => {
      if (!moved) {
        moved = true; kv.casThrowsAfterApply = false;
        expect(await leased(await beginTransition(kv, "t", "main", { ...quick, preemptAfterMs: 0, doc: "d2" })).commit()).toBe(true);
      }
      return realGet(k);
    };
    await expect(c.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    kv.get = realGet;
    expect(ownTxn(c.marker, "pop", "d1")).toBe(false);
    expect(await c.settle()).toBe("abandoned");
    expect(stored(kv)).toMatchObject({ epoch: 4, holder: "main" });
    expect((await beginTransition(kv, "t", "pop", { ...quick, doc: "d1", maxRounds: 1 })).kind).toBe("leased");
  });

  it("an uncertain commit whose storage keeps failing stays running (no overlapping take) until a settle is final", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    kv.casFails = true; kv.readFails = true;
    await expect(c.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    for (let i = 0; i < 5; i++) expect(await c.settle()).toBe("uncertain");
    expect(ownTxn(c.marker, "pop", "d1")).toBe(true);
    kv.readFails = false;
    // The same document cannot begin over its own uncertain commit (it could still land under the new take).
    await expect(beginTransition(kv, "t", "pop", { ...quick, doc: "d1", maxRounds: 2 })).rejects.toThrow(/still moving/);
    kv.casFails = false;
    expect(await c.settle()).toBe("committed");
    expect((await beginTransition(kv, "t", "pop", { ...quick, doc: "d1", maxRounds: 1 })).kind).toBe("leased");
  });

  it("keeps the last APPLIED_PER_TAB ids", async () => {
    const kv = memoryKv();
    for (let i = 0; i < APPLIED_PER_TAB + 3; i++) await leased(await beginTransition(kv, "t", "pop", { ...quick, op: `h${i}` })).commit();
    expect(stored(kv).applied).toHaveLength(APPLIED_PER_TAB);
    expect(stored(kv).applied.at(-1)).toBe(`h${APPLIED_PER_TAB + 2}`);
  });
});

describe("tab owner record: a take that adopted and did not commit", () => {
  it("reports the committed epoch only after its commit went through", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    expect(c.committedEpoch).toBeUndefined();
    expect(c.marker).toEqual(stored(kv).txn);
    expect(await c.commit()).toBe(true);
    expect(c.committedEpoch).toBe(stored(kv).epoch);
    const lost = leased(await beginTransition(kv, "t", "a", { ...quick, doc: "d2" }));
    leased(await beginTransition(kv, "t", "b", { ...quick, doc: "d3", preemptAfterMs: 0 }));
    expect(await lost.commit()).toBe(false);
    expect(lost.committedEpoch).toBeUndefined();
  });

  it("leaves a stranded marker: stale at once, never this document's own, and only while the record is still its own", async () => {
    const kv = memoryKv();
    expect(await claimHolder(kv, "t", "src", { allow: () => true, doc: "s" })).toBe(true);
    const now = 1_000_000;
    const mover = leased(await beginTransition(kv, "t", "mov", { ...quick, doc: "d1", now: () => now }));
    await mover.abort({ restore: strandedMarker(mover, now) });
    const kept = stored(kv);
    expect(kept).toMatchObject({ holder: "src", txn: { id: mover.marker.id, by: "mov" } });
    expect(ownTxn(kept.txn, "mov", "d1")).toBe(false); // this document does not wait on it, nor place behind it
    expect(now - kept.txn!.at).toBeGreaterThanOrEqual(HANDOFF_LEASE_MS); // the holder may preempt it at once
    const back = leased(await beginTransition(kv, "t", "src", { ...quick, doc: "s", now: () => now }));
    expect(back.preempted).toEqual(kept.txn);
    expect(await back.commit()).toBe(true);
    // A mover that was preempted before it ended leaves nothing behind.
    const late = leased(await beginTransition(kv, "t", "mov", { ...quick, doc: "d1", now: () => now }));
    leased(await beginTransition(kv, "t", "w", { ...quick, doc: "w", preemptAfterMs: 0, now: () => now }));
    const winner = stored(kv);
    await late.abort({ restore: strandedMarker(late, now) });
    expect(stored(kv)).toEqual(winner);
  });
});

describe("tab owner record: placement", () => {
  it("places a tab nobody holds, and does not write again while it is ours", async () => {
    const kv = memoryKv();
    expect(await claimHolder(kv, "t", "main", { allow: () => true })).toBe(true);
    expect(stored(kv)).toEqual({ v: 2, epoch: 1, holder: "main", applied: [] });
    const writes = kv.cas;
    expect(await claimHolder(kv, "t", "main", { allow: () => false })).toBe(true);
    expect(kv.cas).toBe(writes);
  });

  it("replaces another holder only when allowed, and bumps the epoch so the old holder is fenced", async () => {
    const kv = memoryKv();
    kv.data.set(recordKey("t"), { v: 2, epoch: 3, holder: "pop", applied: ["h1"] });
    expect(await claimHolder(kv, "t", "main", { allow: () => false })).toBe(false);
    expect(await claimHolder(kv, "t", "main", { allow: (rec) => rec?.holder === "pop" })).toBe(true);
    expect(stored(kv)).toEqual({ v: 2, epoch: 4, holder: "main", applied: ["h1"] });
  });

  it("does not place a tab another view is moving, until that transaction is old enough to preempt", async () => {
    const kv = memoryKv();
    const mover = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", now: () => 1_000 }));
    expect(await claimHolder(kv, "t", "main", { allow: () => true, now: () => 2_000 })).toBe(false);
    expect(await claimHolder(kv, "t", "main", { allow: () => true, now: () => 1_000 + HANDOFF_LEASE_MS })).toBe(true);
    expect(await mover.commit()).toBe(false);
    expect(stored(kv)).toMatchObject({ holder: "main" });
    expect(stored(kv).txn).toBeUndefined();
  });
});

describe("tab owner record: a begin whose exchange went unanswered", () => {
  /** The next exchange goes through but its answer is lost, and storage cannot be read from then on. */
  const loseAnswerThenReads = (kv: ReturnType<typeof memoryKv>) => {
    const exchange = kv.compareExchange;
    kv.compareExchange = async (key, expected, replacement) => {
      kv.compareExchange = exchange;
      await exchange(key, expected, replacement);
      kv.readFails = true;
      throw new Error("connection reset");
    };
  };
  it("resolves against exactly the record it proposed: an exchange that went through is the take", async () => {
    const kv = memoryKv();
    kv.data.set(recordKey("t"), { v: 2, epoch: 4, holder: "main", applied: [] });
    kv.casThrowsAfterApply = true;
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    expect(c.fence).toBe(5);
    expect(stored(kv).txn).toEqual(c.marker);
    expect(ownTxn(c.marker, "pop", "d1")).toBe(true);
    expect(await c.commit()).toBe(true);
    expect(stored(kv)).toEqual({ v: 2, epoch: 6, holder: "pop", applied: ["h1"] });
  });

  it("retries an exchange that provably did not apply, and gives up after a bounded number of unanswered ones", async () => {
    const kv = memoryKv();
    kv.casFailures = 2;
    expect((await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" })).kind).toBe("leased");
    const other = memoryKv();
    other.casFails = true;
    await expect(beginTransition(other, "t", "pop", { ...quick, doc: "d1" })).rejects.toThrow("disk failed");
    expect(other.data.size).toBe(0);
  });

  it("leaves an abandoned marker this same document preempts at once, never waits on, and does not restore", async () => {
    const kv = memoryKv();
    kv.data.set(recordKey("t"), { v: 2, epoch: 1, holder: "main", applied: [] });
    // The exchange goes through, its answer is lost, and storage cannot be read to find out: the begin rejects.
    loseAnswerThenReads(kv);
    await expect(beginTransition(kv, "t", "main", { ...quick, doc: "d1" })).rejects.toThrow("storage offline");
    kv.readFails = false;
    const orphan = stored(kv).txn!;
    expect(orphan).toMatchObject({ by: "main", doc: "d1" });
    expect(ownTxn(orphan, "main", "d1")).toBe(false);
    // A reclaim-style take of the same document (two rounds, no lease wait) proceeds without sleeping.
    const sleeps: number[] = [];
    const again = leased(await beginTransition(kv, "t", "main", { doc: "d1", maxRounds: 2, now: () => orphan.at, sleep: async (ms) => { sleeps.push(ms); } }));
    expect(sleeps).toEqual([]);
    expect(again.preempted).toBeUndefined();
    expect(again.marker.id).not.toBe(orphan.id);
    expect(await again.commit()).toBe(true);
    expect(stored(kv)).toEqual({ v: 2, epoch: 4, holder: "main", applied: [] });
  });

  it("an abandoned marker does not count as a running take for placement", async () => {
    const kv = memoryKv();
    loseAnswerThenReads(kv);
    await expect(beginTransition(kv, "t", "pop", { ...quick, doc: "d1" })).rejects.toThrow("storage offline");
    kv.readFails = false;
    expect(await claimHolder(kv, "t", "pop", { allow: () => true, doc: "d1" })).toBe(true);
    expect(stored(kv)).toEqual({ v: 2, epoch: 2, holder: "pop", applied: [] });
  });

  it("a same-document begin whose exchange is still in flight is not preempted by another begin of that document", async () => {
    const kv = memoryKv();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const exchange = kv.compareExchange;
    let held = true;
    kv.compareExchange = async (key, expected, replacement) => {
      const swapped = await exchange(key, expected, replacement);
      if (held) { held = false; await gate; throw new Error("connection reset"); } // applied; the answer comes late, lost
      return swapped;
    };
    const first = beginTransition(kv, "t", "pop", { ...quick, doc: "d1" });
    await vi.waitFor(() => expect(stored(kv)?.txn).toBeDefined());
    await expect(beginTransition(kv, "t", "pop", { ...quick, doc: "d1", maxRounds: 3 })).rejects.toThrow(/still moving/);
    release();
    const c = leased(await first);
    expect(stored(kv).txn).toEqual(c.marker);
  });

  it("a transition that ended no longer counts as running, so a leftover marker of it is preemptible", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    kv.casFails = true; // the abort's clear is never confirmed: the marker stays stored
    await c.abort();
    kv.casFails = false;
    expect(stored(kv).txn).toEqual(c.marker);
    expect(ownTxn(c.marker, "pop", "d1")).toBe(false);
    expect((await beginTransition(kv, "t", "pop", { ...quick, doc: "d1", maxRounds: 1 })).kind).toBe("leased");
  });

  it("an uncertain commit keeps running until settled", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    kv.casFails = true; kv.readFails = true;
    await expect(c.commit()).rejects.toBeInstanceOf(CommitUncertainError);
    kv.casFails = false; kv.readFails = false;
    expect(ownTxn(c.marker, "pop", "d1")).toBe(true);
    expect(await c.settle()).toBe("committed");
    expect(ownTxn(c.marker, "pop", "d1")).toBe(false);
  });

  it("raiseFence whose exchange went unanswered is decided by the stored record", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    kv.casThrowsAfterApply = true;
    expect(await c.raiseFence(9)).toBe(true);
    expect(c.fence).toBe(10);
    expect(await c.commit()).toBe(true);
    expect(stored(kv)).toMatchObject({ epoch: 11, holder: "pop" });
  });
});

describe("tab owner record: reading it back from a host that sorts object keys", () => {
  it("the test host returns keys sorted while the transaction writes them in its own order", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    const written = Object.keys(kv.data.get(recordKey("t")) as object);
    const read = Object.keys((await kv.get(recordKey("t"))) as object);
    expect(written).not.toEqual([...written].sort());
    expect(read).toEqual([...read].sort());
    expect(c.fence).toBe(1);
  });

  // The real host stores the record as JSON and reads it into serde_json maps (sorted keys): a transaction that compared the
  // stored text with its own was never current, so `adoptPage` threw FencedError for every move into a pop-out.
  it("a transaction is current as soon as it begins, and stays current after the fence is raised", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, op: "h1", doc: "d1" }));
    expect(await c.current()).toBe(true);
    expect(await c.raiseFence(5)).toBe(true);
    expect(await c.current()).toBe(true);
    expect(c.fence).toBe(6);
  });

  it("a transaction is no longer current once another write replaced its record, or it ended", async () => {
    const kv = memoryKv();
    let now = 1_000;
    const mover = leased(await beginTransition(kv, "t", "popA", { ...quick, op: "hA", doc: "dA", now: () => now }));
    expect(await mover.current()).toBe(true);
    now += HANDOFF_LEASE_MS + 1;
    const rival = leased(await beginTransition(kv, "t", "popB", { ...quick, op: "hB", doc: "dB", now: () => now }));
    expect(await mover.current()).toBe(false);
    expect(await rival.current()).toBe(true);
    expect(await rival.commit()).toBe(true);
    expect(await rival.current()).toBe(false); // ended
  });

  it("an unreadable store is not current", async () => {
    const kv = memoryKv();
    const c = leased(await beginTransition(kv, "t", "pop", { ...quick, doc: "d1" }));
    kv.readFails = true;
    expect(await c.current()).toBe(false);
  });
});
