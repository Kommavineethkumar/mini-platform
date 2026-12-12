// Look again, read again on leaving (the hub's "the engine reports the page's readable text when you leave"): a reading of the
// same visit taken as the person leaves takes the place of the one its load kept, so text that came in while they were on the page
// is not shown as added next time; never while changes are pending, never for another reading, never bringing a forgotten page back.
import { describe, expect, it } from "vitest";
import { KEEP_MS, LOOK_KV, applyCapture, applyLeave, createSnapshotStore, pendingChanges, snapshotKey, type Snapshot, type SnapshotKv } from "./lookAgain";

const url = "https://news.example/story";
const para = (s: string) => `${s} with enough words to count as a real paragraph`;
const doc = (...ps: string[]) => ps.join("\n\n");
const A = para("Alpha"), B = para("Bravo"), C = para("Charlie"), D = para("Delta");
const DAY = 86_400_000;
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv = {
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return { kv, m };
}

describe("applyLeave", () => {
  const first = applyCapture(undefined, { url, text: doc(A, B), format: 2 }, 1000);

  it("takes the place of the visit's reading: what came in while the person was on the page is not a change", () => {
    const left = must(applyLeave(first, { url, text: doc(A, B, C), format: 2 }, first.latest.at, 5000));
    expect(left.latest).toEqual({ text: doc(A, B, C), at: 5000, seen: 5000 });
    expect(left.prev).toBeUndefined();
    expect(left.pending).toBeUndefined();
    // The next visit with the same text has nothing to show; one with more has only that.
    expect(pendingChanges(applyCapture(left, { url, text: doc(A, B, C), format: 2 }, DAY))).toBeUndefined();
    const next = must(pendingChanges(applyCapture(left, { url, text: doc(A, B, C, D), format: 2 }, DAY)));
    expect(next.added).toBe(1);
    expect(next.entries.map((e) => e.text)).toEqual([D]);
  });

  it("only moves the time forward for the same text", () => {
    const left = must(applyLeave(first, { url, text: doc(A, B), format: 2 }, first.latest.at, 5000));
    expect(left.latest).toEqual({ text: doc(A, B), at: 1000, seen: 5000 });
  });

  it("keeps the version before it, or drops it when the page went back to it", () => {
    const second = applyCapture(first, { url, text: doc(A, B, C), format: 2 }, DAY);
    // Seen: the baseline moved forward to the second reading.
    const { pending: _p, ...settled } = second;
    const left = must(applyLeave(settled as Snapshot, { url, text: doc(A, B, C, D), format: 2 }, DAY, DAY + 10));
    expect(left.prev?.text).toBe(doc(A, B));
    const back = must(applyLeave(settled as Snapshot, { url, text: doc(A, B), format: 2 }, DAY, DAY + 10));
    expect(back.prev).toBeUndefined();
    expect(back.latest.text).toBe(doc(A, B));
  });

  it("leaves the page alone while changes since an older baseline are unseen", () => {
    const second = applyCapture(first, { url, text: doc(A, C), format: 2 }, DAY);
    expect(second.pending).toBe(true);
    expect(applyLeave(second, { url, text: doc(A, C, D), format: 2 }, second.latest.at, DAY + 10)).toBeNull();
  });

  it("leaves another reading alone, a forgotten or expired page, another page or profile, and a reading of another kind", () => {
    expect(applyLeave(first, { url, text: doc(A, C), format: 2 }, 999, 5000)).toBeNull();
    expect(applyLeave(undefined, { url, text: doc(A, C), format: 2 }, 1000, 5000)).toBeNull();
    expect(applyLeave(first, { url, text: doc(A, C), format: 2 }, 1000, 1000 + KEEP_MS + 1)).toBeNull();
    expect(applyLeave(first, { url: "https://news.example/other", text: doc(A, C), format: 2 }, 1000, 5000)).toBeNull();
    expect(applyLeave(first, { url, profile: "project-a", text: doc(A, C), format: 2 }, 1000, 5000)).toBeNull();
    expect(applyLeave(first, { url, text: doc(A, C) }, 1000, 5000)).toBeNull();
  });

  it("keeps the churn streak as it was", () => {
    const churn = { ...first, streak: 2 };
    expect(must(applyLeave(churn, { url, text: doc(A, B, C), format: 2 }, 1000, 5000)).streak).toBe(2);
  });
});

describe("the store's refresh", () => {
  it("writes the reading on leaving and moves the index row on, keeping its visit", async () => {
    const { kv } = memKv();
    let t = 1000;
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => t });
    await store.record({ url, text: doc(A, B), format: 2, visit: 900 });
    t = 5000;
    expect(await store.refresh({ url, text: doc(A, B, C), format: 2 }, 1000)).toBe(5000);
    expect((await store.read(url))?.latest.text).toBe(doc(A, B, C));
    const row = ((await kv.get<{ rows: { k: string; seen: number; size: number; v?: number }[] }>(LOOK_KV.index))?.rows ?? []).find((r) => r.k === snapshotKey(url));
    expect(row).toMatchObject({ seen: 5000, size: doc(A, B, C).length, v: 900 });
    // A second leave of the same visit goes from the reading the first one kept.
    t = 9000;
    expect(await store.refresh({ url, text: doc(A, B, C, D), format: 2 }, 1000)).toBeNull();
    expect(await store.refresh({ url, text: doc(A, B, C, D), format: 2 }, 5000)).toBe(9000);
  });

  it("never brings back a forgotten page, and writes nothing with the switch off or on the never-store list", async () => {
    const { kv, m } = memKv();
    let on = true;
    let never: string[] = [];
    const store = createSnapshotStore({ kv, enabled: () => on, now: () => 1000, never: () => never });
    await store.record({ url, text: doc(A, B), format: 2 });
    never = ["news.example"];
    expect(await store.refresh({ url, text: doc(A, B, C), format: 2 }, 1000)).toBeNull();
    never = [];
    on = false;
    expect(await store.refresh({ url, text: doc(A, B, C), format: 2 }, 1000)).toBeNull();
    on = true;
    await store.forgetPage(url);
    expect(await store.refresh({ url, text: doc(A, B, C), format: 2 }, 1000)).toBeNull();
    expect([...m.keys()].filter((k) => k.startsWith(LOOK_KV.page("")))).toEqual([]);
  });

  it("takes back what it wrote when the page was forgotten from another view meanwhile", async () => {
    const { kv, m } = memKv();
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => 1000 });
    await store.record({ url, text: doc(A, B), format: 2 });
    // Another view drops the index row (Forget) between the check and the write.
    const realSet = kv.set.bind(kv);
    kv.set = async (k, v) => {
      await realSet(k, v);
      if (k === LOOK_KV.page(snapshotKey(url))) await realSet(LOOK_KV.index, { v: 1, rows: [] });
    };
    expect(await store.refresh({ url, text: doc(A, B, C), format: 2 }, 1000)).toBeNull();
    expect(m.has(LOOK_KV.page(snapshotKey(url)))).toBe(false);
  });
});
