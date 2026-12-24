import { beforeEach, describe, expect, it } from "vitest";
import { snapshotKey } from "./lookAgain";
import { WORDS_PREFIX, createPageWordsStore, type WordsKv } from "./pageWordsStore";

/** A storage.kv that can be shared by two views, with compare-and-swap as the host has it. */
export function fakeKv(data = new Map<string, unknown>()): WordsKv & { data: Map<string, unknown> } {
  const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
  return {
    data,
    get: async <T,>(k: string) => copy(data.get(k)) as T | undefined,
    set: async (k, v) => { data.set(k, copy(v)); },
    delete: async (k) => { data.delete(k); },
    deleteMany: async (ks) => { for (const k of ks) data.delete(k); },
    list: async (p = "") => [...data.keys()].filter((k) => k.startsWith(p)),
    compareExchange: async (k, a, b) => { if (JSON.stringify(data.get(k)) !== JSON.stringify(a)) return false; data.set(k, copy(b)); return true; },
    rows: async (p, limit) => [...data].filter(([k]) => k.startsWith(p)).slice(0, limit).map(([key, value]) => ({ key, value: copy(value) })),
  };
}

let kv: ReturnType<typeof fakeKv>, on = true, t = 1000;
const make = (limits = {}) => createPageWordsStore({ kv, enabled: () => on, now: () => t, limits });
const page = (n: number | string, text = "The heron stands in the river.") => ({ url: `https://a.example/${n}`, title: `Page ${n}`, text });
beforeEach(() => { kv = fakeKv(); on = true; t = 1000; });

describe("keeping words", () => {
  it("keeps one copy of a page, the newest, by address and profile, without what only says where a click came from", async () => {
    const s = make();
    expect(await s.record({ ...page(1), url: "https://a.example/1?utm_source=x#top" })).toBe(true);
    t = 2000;
    await s.record(page(1, "Now a stork."));
    await s.record({ ...page(1, "In the project."), profile: "project-x" });
    expect(await s.size()).toMatchObject({ pages: 2 });
    expect(await s.read("https://a.example/1#later")).toMatchObject({ text: "Now a stork.", seen: 2000 });
    expect(await s.read("https://a.example/1", "project-x")).toMatchObject({ text: "In the project." });
    expect((await s.words()).map((w) => w.words)).toContain(" page 1 now a stork ");
  });
  it("cuts a very long page, and says the space both copies take in bytes", async () => {
    const s = make({ chars: 100 });
    await s.record(page(1, "é ".repeat(500)));
    expect((await s.read("https://a.example/1"))?.text).toHaveLength(100);
    expect((await s.size()).bytes).toBe(150 + " page 1 e ".length);
  });
  it("lets the pages read longest ago go when there are too many, or they take too much", async () => {
    const s = make({ pages: 32, bytes: 1e9 });
    for (let i = 0; i < 200; i++) { t = i; await s.record(page(i)); }
    const left = (await s.words()).map((w) => w.seen);
    expect(left.length).toBeLessThanOrEqual(32);
    expect(Math.min(...left)).toBeGreaterThan(60);
    expect([...kv.data.keys()].filter((k) => k.includes(".p.")).length).toBe(left.length);
    const small = make({ pages: 5000, bytes: 16 * 90 });
    for (let i = 0; i < 100; i++) { t = 1000 + i; await small.record(page(`x${i}`)); }
    expect((await small.size()).bytes).toBeLessThanOrEqual(16 * 90);
  });
  it("two views that keep pages at once lose none", async () => {
    const a = make(), b = make();
    await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? a : b).record(page(i))));
    expect((await a.words()).length).toBe(60);
  });
  it("keeps nothing once the switch is off, even when it goes off while a page is written", async () => {
    const s = make();
    on = false;
    expect(await s.record(page(1))).toBe(false);
    expect(kv.data.size).toBe(0);
    on = true;
    const set = kv.set;
    kv.set = async (k, v) => { await set(k, v); on = false; };
    expect(await s.record(page(1))).toBe(false);
    expect([...kv.data.keys()].filter((k) => !k.includes(".i."))).toEqual([]);
    expect(await s.size()).toEqual({ pages: 0, bytes: 0 });
  });
});

describe("forgetting", () => {
  it("a page, a site with what is under it, or everything", async () => {
    const s = make();
    await s.record(page(1)); await s.record(page(2));
    await s.record({ ...page(1), url: "https://news.b.example/1" }); await s.record({ ...page(1), url: "https://notb.example/1" });
    await s.forgetPages([{ url: "https://a.example/1#x" }, { url: "not an address" }]);
    expect(await s.read("https://a.example/1")).toBeUndefined();
    await s.forgetSite("b.example");
    expect((await s.words()).map((w) => w.url).sort()).toEqual(["https://a.example/2", "https://notb.example/1"]);
    await s.forgetAll();
    expect([...kv.data.keys()].filter((k) => k.startsWith(WORDS_PREFIX))).toEqual([]);
  });
  it("remembers the newest visit a page was read in, for History to judge by", async () => {
    const s = make(), seen: unknown[] = [];
    await s.record({ ...page(1), visit: 900 }); await s.record({ ...page(1), visit: 500 }); await s.record(page(1));
    await s.forget((r) => { seen.push(r.v); return false; });
    expect(seen).toEqual([900]);
  });
  it("tidies what is left of pages the host or a crash took apart, but not a page being written now", async () => {
    const s = make();
    await s.record(page(1)); await s.record(page(2));
    const rowOf = (kind: string, n: number) => { const k = snapshotKey(`https://a.example/${n}`), r = [...kv.data].find(([key, v]) => key.startsWith(`${WORDS_PREFIX}${kind}.`) && (key.endsWith(k) || JSON.stringify(v).includes(k)))?.[0]; if (!r) throw new Error("no row"); return r; };
    const two = rowOf("w", 2);
    expect(rowOf("i", 1)).not.toBe(rowOf("i", 2));
    kv.data.delete(rowOf("w", 1)); // the host's time limit
    kv.data.set(rowOf("i", 2), { v: 1, rows: [] }); // written, and never listed
    expect(await s.words()).toEqual([]);
    await s.forget(() => false);
    expect(kv.data.has(two)).toBe(true);
    t += 700_000;
    await s.words(); await s.forget(() => false); await s.forget(() => false);
    expect([...kv.data.keys()].filter((k) => !k.includes(".i."))).toEqual([]);
    expect(await s.size()).toEqual({ pages: 0, bytes: 0 });
  });
  it("passes over rows that are not its own shape", async () => {
    kv.data.set(`${WORDS_PREFIX}i.0`, { rows: [{ k: "../x", h: "a", seen: 1, size: 1 }, null, 7] });
    kv.data.set(`${WORDS_PREFIX}w.00123456789abcdef`, "gone wrong");
    expect(await make().words()).toEqual([]);
    expect(await make().size()).toEqual({ pages: 0, bytes: 0 });
  });
});
