// Look again, marks kept across a restart: the flag the store writes beside a page's kept reading when the person left its marks up
// with changes unseen (Snapshot.marksKept, SnapshotStore.keepMarks). It lives only while the changes are pending and goes with the
// baseline and with the reading.
import { describe, expect, it } from "vitest";
import { LOOK_KV, applyCapture, createSnapshotStore, expire, meaningfulChanges, pendingChanges, snapshotKey, type Snapshot, type SnapshotKv } from "./lookAgain";
import { changeIds } from "./lookAgainSeen";

const url = "https://news.example/story";
const para = (s: string) => `${s} with enough words to count as a real paragraph`;
const doc = (...ps: string[]) => ps.join("\n\n");
const A = para("Alpha"), B = para("Bravo"), C = para("Charlie"), D = para("Delta"), E = para("Echo");
const DAY = 86_400_000;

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

/** A store with a page seen on day 0 and changed on day 2 (B gone, C and D added). */
async function changedPage(on = () => true) {
  const { kv, m } = memKv();
  let t = 1_000_000;
  const store = createSnapshotStore({ kv, enabled: on, now: () => t });
  await store.record({ url, text: doc(A, B) });
  t += 2 * DAY;
  await store.record({ url, text: doc(A, C, D) });
  const s = await store.read(url);
  if (!s?.pending) throw new Error("expected pending changes");
  return { store, kv, m, at: s.latest.at, tick: (ms: number) => { t += ms; } };
}

describe("keepMarks", () => {
  it("writes the flag while changes are pending, and pendingChanges reports it", async () => {
    const { store, at } = await changedPage();
    expect(await store.keepMarks(url, undefined, at, true)).toBe(true);
    const s = await store.read(url);
    expect(s?.marksKept).toBe(true);
    expect(pendingChanges(s)?.marksKept).toBe(true);
  });

  it("does not write for another version, a page with nothing pending, or with the switch off", async () => {
    const { store, at } = await changedPage();
    expect(await store.keepMarks(url, undefined, at + 1, true)).toBe(false);
    expect(await store.keepMarks("https://news.example/none", undefined, at, true)).toBe(false);
    expect(await store.keepMarks(url, "project-x", at, true)).toBe(false);
    expect((await store.read(url))?.marksKept).toBeUndefined();

    let on = true;
    const off = await changedPage(() => on);
    on = false;
    expect(await off.store.keepMarks(url, undefined, off.at, true)).toBe(false);
    on = true;
    expect((await off.store.read(url))?.marksKept).toBeUndefined();

    const { kv } = memKv();
    const plain = createSnapshotStore({ kv, enabled: () => true, now: () => 5 });
    await plain.record({ url, text: doc(A, B) });
    expect(await plain.keepMarks(url, undefined, null, true)).toBe(false);
  });

  it("clears the flag for any version, and writes nothing when there is none", async () => {
    const { store, at, m } = await changedPage();
    await store.keepMarks(url, undefined, at, true);
    expect(await store.keepMarks(url, undefined, null, false)).toBe(false);
    expect((await store.read(url))?.marksKept).toBeUndefined();
    const key = LOOK_KV.page(snapshotKey(url));
    const before = JSON.stringify(m.get(key));
    await store.keepMarks(url, undefined, null, false);
    expect(JSON.stringify(m.get(key))).toBe(before);
  });
});

describe("the flag goes with the baseline", () => {
  it("when every change is seen, change by change", async () => {
    const { store, at } = await changedPage();
    await store.keepMarks(url, undefined, at, true);
    const ids = changeIds(meaningfulChanges(doc(A, B), doc(A, C, D)).entries);
    const some = await store.markSeen(url, undefined, at, ids.slice(0, 1));
    expect(some?.moved).toBe(false);
    expect((await store.read(url))?.marksKept).toBe(true);
    const all = await store.markSeen(url, undefined, at, ids);
    expect(all?.moved).toBe(true);
    expect((await store.read(url))?.marksKept).toBeUndefined();
  });

  it("on Mark all as seen", async () => {
    const { store, at } = await changedPage();
    await store.keepMarks(url, undefined, at, true);
    expect(await store.acknowledge(url, undefined, at)).toBe(true);
    expect((await store.read(url))?.marksKept).toBeUndefined();
  });

  it("stays through a reload with the same text, and a further change against the same baseline", async () => {
    const { store, at, tick } = await changedPage();
    await store.keepMarks(url, undefined, at, true);
    tick(60_000);
    await store.record({ url, text: doc(A, C, D) });
    expect((await store.read(url))?.marksKept).toBe(true);
    tick(60_000);
    await store.record({ url, text: doc(A, C, D, E) });
    const s = await store.read(url);
    expect(s?.pending).toBe(true);
    expect(s?.marksKept).toBe(true);
  });

  it("goes when the page is back to what the person saw", async () => {
    const { store, at, tick } = await changedPage();
    await store.keepMarks(url, undefined, at, true);
    tick(60_000);
    await store.record({ url, text: doc(A, B) });
    const s = await store.read(url);
    expect(s?.pending).toBeUndefined();
    expect(s?.marksKept).toBeUndefined();
  });

  it("goes with an expired baseline, and is never read without pending changes", () => {
    const s: Snapshot = { url, latest: { text: doc(A, C), at: 40 * DAY, seen: 40 * DAY }, prev: { text: doc(A, B), at: 0, seen: 0 }, pending: true, marksKept: true };
    expect(expire(s, 40 * DAY)?.marksKept).toBeUndefined();
    const fresh = applyCapture(undefined, { url, text: doc(A) }, 0);
    expect(fresh.marksKept).toBeUndefined();
  });

  it("is dropped from a stored reading that has nothing pending", async () => {
    const { kv, m } = memKv();
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => 10 });
    m.set(LOOK_KV.page(snapshotKey(url)), { url, latest: { text: doc(A, B), at: 1, seen: 1 }, marksKept: true });
    expect((await store.read(url))?.marksKept).toBeUndefined();
  });
});

describe("the flag goes with the reading", () => {
  it("on Forget, Forget the site and Forget what Mini saw", async () => {
    for (const forget of [
      (s: Awaited<ReturnType<typeof changedPage>>["store"]) => s.forgetPage(url),
      (s: Awaited<ReturnType<typeof changedPage>>["store"]) => s.forgetSite("news.example").then(() => {}),
      (s: Awaited<ReturnType<typeof changedPage>>["store"]) => s.forgetAll(),
    ]) {
      const { store, at } = await changedPage();
      await store.keepMarks(url, undefined, at, true);
      await forget(store);
      expect(await store.read(url)).toBeUndefined();
    }
  });
});
