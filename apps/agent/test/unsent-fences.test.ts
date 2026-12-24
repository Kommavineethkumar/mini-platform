// Deleted chats' fences in the unsent-message list (review P1): one storage value per deleted chat plus one purge counter
// in the shared list, so the list never fills up however many chats are deleted; deletion and admission stay atomic
// against each other for writers suspended any length of time; and no cached copy is revived for a deleted chat.
import { describe, expect, it, vi } from "vitest";
import { MemoryKv } from "../src/core/store";
import { EPOCH_ID, UNSENT_KEY, UnsentStore, fenceKey, tombOf, type UnsentContent } from "../src/ui/unsent";
import type { RecoveredDraft } from "../src/ui/uiState";

class TestKv extends MemoryKv {
  hold: ((key: string, replacement: unknown) => Promise<void> | undefined) | undefined;
  fail: ((key: string, replacement: unknown) => boolean) | undefined;
  /** The swap is applied, then the call fails anyway (its answer is lost). */
  lostReply: ((key: string, replacement: unknown) => boolean) | undefined;
  override async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
    await this.hold?.(key, replacement);
    if (this.fail?.(key, replacement)) throw new Error("storage down");
    if (this.lostReply?.(key, replacement)) { await super.compareExchange(key, expected, replacement); throw new Error("connection reset"); }
    return super.compareExchange(key, expected, replacement);
  }
}

function gate() {
  let open!: () => void;
  let reached!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const arrived = new Promise<void>((r) => (reached = r));
  return { open, done: false, reached: arrived, wait: () => { reached(); return opened; } };
}

const host = (owned = new Map<string, UnsentContent>()) => ({ owned: () => owned, changed() {}, failed: vi.fn(), lost: vi.fn(), gone: vi.fn() });
const stored = (kv: MemoryKv) => (kv.data.get(UNSENT_KEY) as RecoveredDraft[] | undefined) ?? [];
const ofChat = (kv: MemoryKv, convId: string) => stored(kv).filter((r) => r.convId === convId || r.fromConv === convId);
const epochOf = (kv: MemoryKv) => stored(kv).find((r) => r.id === EPOCH_ID)?.gen ?? 0;
/** A purge's list write: the one that moves the purge counter on. */
const isPurge = (kv: MemoryKv) => (key: string, replacement: unknown) =>
  key === UNSENT_KEY && ((replacement as RecoveredDraft[]).find((r) => r.id === EPOCH_ID)?.gen ?? 0) > epochOf(kv);

it("keeps the original queued route through a single claim without inventing legacy choices", async () => {
  const kv = new TestKv();
  const a = new UnsentStore(kv, host());
  const b = new UnsentStore(kv, host());
  try {
    const record = { kind: "failed" as const, text: "Private input", attachments: [], at: 10 };
    await kv.set(UNSENT_KEY, [
      { ...record, id: "queued", reviewedModelRoute: "p::model" },
      { ...record, id: "legacy" },
      { ...record, id: "bad", reviewedModelRoute: `p::${"X".repeat(512)}` },
    ]);
    await Promise.all([a.load(), b.load()]);
    expect(a.offered().find(r => r.id === "legacy")).not.toHaveProperty("reviewedModelRoute");
    expect(a.offered().find(r => r.id === "bad")).not.toHaveProperty("reviewedModelRoute");
    const claims = await Promise.all([a.claim("queued"), b.claim("queued")]);
    expect(claims.filter(r => "rec" in r)).toEqual([
      { rec: { ...record, id: "queued", reviewedModelRoute: "p::model", gen: 1 } },
    ]);
    expect(claims.filter(r => "error" in r)).toEqual([{ error: "busy" }]);
  } finally { await a.close(); await b.close(); }
});

describe("unsent fences scale and stay atomic (review P1)", () => {
  it("thousands of deletions leave the shared list one small value: no capacity runs out, records still save", async () => {
    const kv = new TestKv();
    const s = new UnsentStore(kv, host());
    // Past what one 1 MiB value could hold as list entries (about 190 bytes each against a 700 kB budget).
    for (let i = 0; i < 4000; i++) await s.purgeConv(`conv_${i}`);
    expect(JSON.stringify(stored(kv)).length).toBeLessThan(300);
    expect(epochOf(kv)).toBe(4000);
    expect(kv.data.has(fenceKey("conv_3999"))).toBe(true);
    // DC3: no key or value names a deleted chat.
    expect([...kv.data.keys()].some((k) => k.includes("conv_"))).toBe(false);
    const owned = new Map<string, UnsentContent>([["r1", { kind: "draft", text: "still saves", attachments: [], convId: "live" }]]);
    const v = new UnsentStore(kv, host(owned));
    await v.flush();
    expect(stored(kv).some((r) => r.id === "r1")).toBe(true);
    await s.close(); await v.close();
  });

  it("a writer that read the list before the fence and is suspended past the whole purge never lands its record", async () => {
    const kv = new TestKv();
    const owned = new Map<string, UnsentContent>([["r1", { kind: "draft", text: "v1", attachments: [], convId: "X" }]]);
    const hA = host(owned);
    const a = new UnsentStore(kv, hA);
    await a.flush();
    expect(ofChat(kv, "X")).toHaveLength(1);
    const g = gate();
    kv.hold = (key) => { if (!(key === UNSENT_KEY && !g.done)) return undefined; g.done = true; return g.wait(); };
    owned.set("r1", { kind: "draft", text: "v2 edited", attachments: [], convId: "X" });
    const writing = a.flush();
    await g.reached; // read the list (and knew the chat alive at its counter), its swap now in flight
    const b = new UnsentStore(kv, host());
    await b.purgeConv("X");
    expect(ofChat(kv, "X")).toEqual([]);
    g.open();
    await writing;
    expect(ofChat(kv, "X")).toEqual([]);
    expect(hA.gone).toHaveBeenCalledWith(["X"]);
    await a.close(); await b.close();
    expect(ofChat(kv, "X")).toEqual([]);
  });

  it("a writer that lands between a purge's fence and its list write is taken out by that write; it never writes again", async () => {
    const kv = new TestKv();
    const owned = new Map<string, UnsentContent>([["r1", { kind: "draft", text: "v1", attachments: [], convId: "X" }]]);
    const hA = host(owned);
    const a = new UnsentStore(kv, hA);
    await a.flush();
    const g = gate();
    const purge = isPurge(kv);
    kv.hold = (key, replacement) => { if (!(purge(key, replacement) && !g.done)) return undefined; g.done = true; return g.wait(); };
    const b = new UnsentStore(kv, host());
    const purging = b.purgeConv("X");
    await g.reached; // fence written, list write in flight
    owned.set("r1", { kind: "draft", text: "v2", attachments: [], convId: "X" });
    await a.flush(); // knew the chat alive at this counter: lands now
    g.open();
    await purging;
    expect(ofChat(kv, "X")).toEqual([]);
    owned.set("r1", { kind: "draft", text: "v3", attachments: [], convId: "X" });
    await a.flush();
    expect(ofChat(kv, "X")).toEqual([]);
    expect(hA.gone).toHaveBeenCalledWith(["X"]);
    await a.close(); await b.close();
  });

  it("a copy only one view kept in memory is not revived for a chat deleted elsewhere (the cached claim reads the fence)", async () => {
    const kv = new TestKv();
    kv.fail = (key) => key === UNSENT_KEY;
    const a = new UnsentStore(kv, host());
    a.release("k1", { kind: "failed", text: "hello", attachments: [], fromConv: "X" });
    await a.flush();
    expect(a.offered().map((r) => r.id)).toEqual(["k1"]); // storage refused it: kept in this view's memory
    kv.fail = undefined;
    await new UnsentStore(kv, host()).purgeConv("X");
    expect(await a.claim("k1")).toEqual({ error: "gone" });
    expect(a.offered()).toEqual([]);
    await a.close();
  });

  it("a memory copy's chat deleted elsewhere is no longer offered after the next read", async () => {
    const kv = new TestKv();
    kv.fail = (key) => key === UNSENT_KEY;
    const a = new UnsentStore(kv, host());
    a.release("k1", { kind: "failed", text: "hello", attachments: [], fromConv: "X" });
    await a.flush();
    kv.fail = undefined;
    await new UnsentStore(kv, host()).purgeConv("X");
    await a.load();
    expect(a.offered()).toEqual([]);
    await a.close();
  });

  it("an older version's in-list fences are copied to their own values and kept in the list (older versions honor only those)", async () => {
    const kv = new TestKv();
    const legacy: RecoveredDraft = { id: `tomb_${tombOf("X")}`, kind: "draft", text: "", attachments: [], at: 1, gen: 1, tomb: tombOf("X") };
    await kv.set(UNSENT_KEY, [legacy]);
    const owned = new Map<string, UnsentContent>([["r1", { kind: "draft", text: "late", attachments: [], convId: "X" }]]);
    const hA = host(owned);
    const a = new UnsentStore(kv, hA);
    await a.load();
    await a.flush();
    expect(kv.data.has(fenceKey("X"))).toBe(true);
    expect(stored(kv).some((r) => r.tomb === tombOf("X"))).toBe(true);
    expect(ofChat(kv, "X")).toEqual([]);
    expect(hA.gone).toHaveBeenCalledWith(["X"]);
    await a.close();
  });

  it("a purge keeps an older version's in-list fence of the chat, and later writes keep it too", async () => {
    const kv = new TestKv();
    const legacy: RecoveredDraft = { id: `tomb_${tombOf("L")}`, kind: "draft", text: "", attachments: [], at: 1, gen: 1, tomb: tombOf("L") };
    await kv.set(UNSENT_KEY, [legacy, { id: "u1", kind: "draft", text: "hi", attachments: [], at: 2, convId: "L" } as RecoveredDraft]);
    const s = new UnsentStore(kv, host());
    await s.purgeConv("L");
    expect(ofChat(kv, "L")).toEqual([]);
    expect(stored(kv).some((r) => r.id === legacy.id && r.tomb === tombOf("L"))).toBe(true);
    await s.load();
    await s.flush();
    expect(stored(kv).some((r) => r.id === legacy.id)).toBe(true);
    await s.close();
  });

  it("without atomic writes, a purge confirms by reading back: records an older version stored fail it closed", async () => {
    const mem = new MemoryKv();
    const kv = { get: <T,>(k: string) => mem.get<T>(k), set: (k: string, v: unknown) => mem.set(k, v), delete: (k: string) => mem.delete(k) };
    await mem.set(UNSENT_KEY, [{ id: "old1", kind: "draft", text: "kept by an older version", attachments: [], at: 1, convId: "N" } as RecoveredDraft]);
    const s = new UnsentStore(kv, host());
    await expect(s.purgeConv("N")).rejects.toThrow("no atomic writes");
    expect(mem.data.has(fenceKey("N"))).toBe(true);
    // Nothing stored for another chat: that purge is confirmed and succeeds.
    await expect(s.purgeConv("Other")).resolves.toBeUndefined();
    await s.close();
  });

  it("a purge whose list write's answer is lost settles by reading back; one that did not land fails the deletion", async () => {
    const kv = new TestKv();
    const s = new UnsentStore(kv, host());
    kv.lostReply = (key) => key === UNSENT_KEY;
    await expect(s.purgeConv("X")).resolves.toBeUndefined();
    kv.lostReply = undefined;
    kv.fail = (key) => key === UNSENT_KEY;
    await expect(s.purgeConv("Y")).rejects.toThrow("storage down");
    // Its fence is written all the same (first): no write of the chat lands meanwhile, and a retry finishes it.
    expect(kv.data.has(fenceKey("Y"))).toBe(true);
    kv.fail = undefined;
    await s.purgeConv("Y");
    await s.close();
  });
});
