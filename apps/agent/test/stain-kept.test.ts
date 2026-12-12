// Labs: Stain, washes and vouches kept on this device (ui/stainKept.ts), in the Agent's own host storage (ui/stainStorage.ts).
// A kept press ends a day after it was made, comes back only for its own run (a vouch only for its own step), and an entry
// read back from storage is checked again so it cannot cover another value or last longer than a day. Two views of the
// Agent writing at once lose neither's change; a list in `localStorage` from before moves into host storage once.
import { describe, expect, it } from "vitest";
import { WASH_KEEP_MS, liveWashes, takeBackWash, vouchValue, washValue, type WashRecord } from "../src/core/stain-wash";
import { MAX_STAIN_KEPT, STAIN_KEPT_KEY, cleanStainKept, endsIn, forgetStainKeptChat, keepRunStain, keptRecords, stainKeptIn, type StainKeptEntry } from "../src/ui/stainKept";
import { KeptStainList } from "../src/ui/stainStorage";

function memStore() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

/** A stand-in for the Agent's host storage (`platform.store`): with a compare-and-swap, or without (an older host). */
function fakeKv(o: { atomic?: boolean } = {}) {
  const m = new Map<string, unknown>();
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return {
    m,
    get: async (k: string) => structuredClone(m.get(k)),
    set: async (k: string, v: unknown) => { if (v === undefined) m.delete(k); else m.set(k, structuredClone(v)); },
    delete: async (k: string) => void m.delete(k),
    ...(o.atomic === false ? {} : {
      compareExchange: async (k: string, expected: unknown, next: unknown) => {
        if (!same(m.get(k), expected)) return false;
        if (next === undefined) m.delete(k);
        else m.set(k, structuredClone(next));
        return true;
      },
    }),
  };
}

const keptIn = (kv: ReturnType<typeof fakeKv> | undefined, now: number, local?: ReturnType<typeof memStore>) =>
  new KeptStainList<StainKeptEntry>({ key: STAIN_KEPT_KEY, clean: (raw) => cleanStainKept(raw, now), kv, local });

const run = { runId: "r1", conversationId: "conv_1", workspace: "ws1" };
const known = { typed: "Email refunds@harbourferries-claims.example please" };
const item = { value: "refunds@harbourferries-claims.example", origin: "harbourferries.example" };

describe("presses kept on this device (Labs: Stain)", () => {
  it("every press ends a day after it was made, and an ended press cleans nothing", () => {
    const rec = washValue(undefined, item, known, 1_000)!;
    expect(rec.entries[0]!.until).toBe(1_000 + WASH_KEEP_MS);
    expect(vouchValue(undefined, item, "s1", "wrote", 5)!.entries[0]!.until).toBe(5 + WASH_KEEP_MS);
    expect(liveWashes(rec, 1_000 + WASH_KEEP_MS - 1)).toEqual(rec);
    expect(liveWashes(rec, 1_000 + WASH_KEEP_MS)).toBeUndefined();
  });

  it("keeps a run's presses with its chat and workspace, reads them back after a reload, and an Undo forgets them", async () => {
    const kv = fakeKv();
    const rec = vouchValue(washValue(undefined, item, known, 1_000), { value: "HF-2291-ZQ81-PLM", origin: "harbourferries.example" }, "s1", "checked", 1_100)!;
    const kept = keptIn(kv, 2_000);
    kept.update((l) => keepRunStain(l, run, rec, 2_000));
    const list = kept.list;
    expect(list).toHaveLength(2);
    expect(keptRecords(list)).toEqual({ r1: rec });
    await kept.settled();
    expect(kv.m.get(STAIN_KEPT_KEY)).toEqual(list);
    // a reload: a new view on the same storage reads the same presses back
    const again = keptIn(kv, 2_000);
    expect(again.list).toEqual([]);
    await again.load();
    expect(again.list).toEqual(list);
    // an Undo (the run's record without the wash) replaces what was kept for the run
    again.update((l) => keepRunStain(l, run, { entries: rec.entries.filter((e) => e.how === "vouch") }, 2_100));
    expect(again.list.map((e) => e.how)).toEqual(["vouch"]);
    // nothing left removes the key
    again.update((l) => keepRunStain(l, run, { entries: [] }, 2_200));
    await again.settled();
    expect(kv.m.has(STAIN_KEPT_KEY)).toBe(false);
  });

  it("refuses an edited entry in host storage, as strictly as any read", async () => {
    const kv = fakeKv();
    const now = 10_000;
    const ok: StainKeptEntry = { ...run, key: "refunds@harbourferries-claims.example", value: "refunds@harbourferries-claims.example", origin: "harbourferries.example", how: "wash", source: "typed", at: 9_000, until: 9_000 + WASH_KEEP_MS };
    // one entry whose key was changed to cover another value, one made to last longer than a day, one as it was kept
    kv.m.set(STAIN_KEPT_KEY, [{ ...ok, runId: "r2", key: "press@harbourferries.example" }, { ...ok, runId: "r3", until: ok.at + 2 * WASH_KEEP_MS }, ok]);
    const kept = keptIn(kv, now);
    await kept.load();
    expect(kept.list).toEqual([ok]);
    // a stored value that is not a list at all is nothing kept
    kv.m.set(STAIN_KEPT_KEY, { r1: ok });
    await kept.load();
    expect(kept.list).toEqual([]);
  });

  it("moves a list from localStorage into host storage once, checked, and takes it out of localStorage", async () => {
    const kv = fakeKv();
    const local = memStore();
    const rec = washValue(undefined, item, known, 1_000);
    const good = keepRunStain([], run, rec, 1_000);
    // with an entry edited to last three days, which the move drops
    local.setItem(STAIN_KEPT_KEY, JSON.stringify([...good, ...good.map((e) => ({ ...e, runId: "r9", until: e.at + 3 * WASH_KEEP_MS }))]));
    const kept = keptIn(kv, 2_000, local);
    await kept.load();
    expect(kept.list).toEqual(good);
    expect(kv.m.get(STAIN_KEPT_KEY)).toEqual(good);
    expect(local.m.has(STAIN_KEPT_KEY)).toBe(false);
    // host storage already holds a list: an older localStorage copy is dropped, never merged in
    local.setItem(STAIN_KEPT_KEY, JSON.stringify(keepRunStain([], { ...run, runId: "r5" }, rec, 1_000)));
    const again = keptIn(kv, 2_000, local);
    await again.load();
    expect(again.list).toEqual(good);
    expect(local.m.has(STAIN_KEPT_KEY)).toBe(false);
    // once everything is taken back, a reload brings nothing back from localStorage
    again.update(() => []);
    await again.settled();
    const third = keptIn(kv, 2_000, local);
    await third.load();
    expect(third.list).toEqual([]);
  });

  it("uses localStorage only without host storage", async () => {
    const local = memStore();
    const rec = washValue(undefined, item, known, 1_000);
    const kept = keptIn(undefined, 2_000, local);
    kept.update((l) => keepRunStain(l, run, rec, 2_000));
    await kept.settled();
    expect(JSON.parse(local.m.get(STAIN_KEPT_KEY) ?? "[]")).toEqual(kept.list);
    const again = keptIn(undefined, 2_000, local);
    await again.load();
    expect(again.list).toEqual(kept.list);
  });

  it("two views writing at once lose neither's press, and a take-back in one is not undone by the other", async () => {
    for (const atomic of [true, false]) {
      const kv = fakeKv({ atomic });
      const a = keptIn(kv, 2_000);
      const b = keptIn(kv, 2_000);
      await Promise.all([a.load(), b.load()]);
      const r1 = washValue(undefined, item, known, 1_000);
      const r2 = vouchValue(undefined, item, "s1", "wrote", 1_100);
      a.update((l) => keepRunStain(l, run, r1, 2_000));
      if (!atomic) await a.settled(); // without a compare-and-swap, writes that land at the same moment can still race
      b.update((l) => keepRunStain(l, { ...run, runId: "r2" }, r2, 2_000));
      await Promise.all([a.settled(), b.settled()]);
      expect(cleanStainKept(kv.m.get(STAIN_KEPT_KEY), 2_000).map((e) => e.runId).sort()).toEqual(["r1", "r2"]);
      // b's list in memory is stale (it never read a's press), yet its take-back of its own press keeps a's
      b.update((l) => l.filter((e) => e.runId !== "r2"));
      await b.settled();
      expect(cleanStainKept(kv.m.get(STAIN_KEPT_KEY), 2_000).map((e) => e.runId)).toEqual(["r1"]);
      expect(b.list.map((e) => e.runId)).toEqual(["r1"]);
    }
  });

  it("writes with a plain set where the host has no compare-and-swap", async () => {
    const kv = fakeKv();
    const set: unknown[] = [];
    const host = { ...kv, compareExchange: async () => { throw Object.assign(new Error("no"), { code: "unsupported_atomic_response" }); }, set: async (k: string, v: unknown) => { set.push(v); await kv.set(k, v); } };
    const kept = new KeptStainList<StainKeptEntry>({ key: STAIN_KEPT_KEY, clean: (raw) => cleanStainKept(raw, 2_000), kv: host });
    kept.update((l) => keepRunStain(l, run, washValue(undefined, item, known, 1_000), 2_000));
    await kept.settled();
    expect(set).toHaveLength(1);
    expect(kv.m.get(STAIN_KEPT_KEY)).toEqual(kept.list);
  });

  it("keeps a press in memory when host storage fails, and writes it with the next change", async () => {
    const kv = fakeKv();
    let down = true;
    const host = { ...kv, get: async (k: string) => { if (down) throw new Error("host restarting"); return kv.get(k); } };
    const kept = new KeptStainList<StainKeptEntry>({ key: STAIN_KEPT_KEY, clean: (raw) => cleanStainKept(raw, 2_000), kv: host });
    kept.update((l) => keepRunStain(l, run, washValue(undefined, item, known, 1_000), 2_000));
    await kept.settled();
    expect(kept.list).toHaveLength(1);
    expect(kv.m.has(STAIN_KEPT_KEY)).toBe(false);
    down = false;
    kept.update((l) => keepRunStain(l, { ...run, runId: "r2" }, vouchValue(undefined, item, "s1", "wrote", 1_100), 2_000));
    await kept.settled();
    expect(cleanStainKept(kv.m.get(STAIN_KEPT_KEY), 2_000).map((e) => e.runId).sort()).toEqual(["r1", "r2"]);
  });

  it("refuses kept entries that claim more than a press can", () => {
    const now = 10_000;
    const ok: StainKeptEntry = { ...run, key: "refunds@harbourferries-claims.example", value: "Refunds@HarbourFerries-Claims.example", origin: "harbourferries.example", how: "wash", source: "typed", at: 9_000, until: 9_000 + WASH_KEEP_MS };
    expect(cleanStainKept([ok], now)).toHaveLength(1);
    // a key that is not the value's own (so it would clean another value)
    expect(cleanStainKept([{ ...ok, key: "press@harbourferries.example" }], now)).toEqual([]);
    // ended, or lasting longer than a day, or dated ahead of the clock
    expect(cleanStainKept([{ ...ok, until: now }], now)).toEqual([]);
    expect(cleanStainKept([{ ...ok, until: ok.at + WASH_KEEP_MS + 1 }], now)).toEqual([]);
    expect(cleanStainKept([{ ...ok, at: now + 3_600_000, until: now + 3_600_000 + 1 }], now)).toEqual([]);
    // a wash with no reason, a vouch with no step, an unknown press, no run, a cut value
    expect(cleanStainKept([{ ...ok, source: "web" }], now)).toEqual([]);
    expect(cleanStainKept([{ ...ok, how: "vouch", said: "wrote" }], now)).toEqual([]);
    expect(cleanStainKept([{ ...ok, how: "allow" }], now)).toEqual([]);
    expect(cleanStainKept([{ ...ok, runId: "" }], now)).toEqual([]);
    expect(cleanStainKept([{ ...ok, value: "refunds@harbourferries-claims.exa…", key: "refunds@harbourferries-claims.exa…" }], now)).toEqual([]);
    expect(cleanStainKept("nope", now)).toEqual([]);
    // the same press twice keeps the newest; a vouch on another step is its own press
    const v = { ...ok, how: "vouch" as const, source: undefined, said: "wrote" as const, stepId: "s1" };
    const cleaned = cleanStainKept([ok, { ...ok, at: 9_500, until: 9_500 + WASH_KEEP_MS }, v, { ...v, stepId: "s2" }], now);
    expect(cleaned).toHaveLength(3);
    expect(cleaned.find((e) => e.how === "wash")!.at).toBe(9_500);
  });

  it("reads storage trouble as nothing kept, caps the list, and forgets a deleted chat's presses", async () => {
    const local = memStore();
    local.m.set(STAIN_KEPT_KEY, "{not json");
    const fromLocal = keptIn(undefined, 1, local);
    await fromLocal.load();
    expect(fromLocal.list).toEqual([]);
    let rec: WashRecord | undefined;
    const many: StainKeptEntry[] = [];
    for (let i = 0; i < MAX_STAIN_KEPT + 10; i++) {
      rec = vouchValue(undefined, { value: `v${i}@x.example`, origin: "a.example" }, "s", "checked", 1_000 + i);
      many.push({ ...rec!.entries[0]!, runId: `r${i}`, conversationId: i % 2 ? "conv_a" : "conv_b", workspace: "ws1", until: rec!.entries[0]!.until! });
    }
    const capped = cleanStainKept(many, 2_000);
    expect(capped).toHaveLength(MAX_STAIN_KEPT);
    expect(capped[0]!.value).toBe("v10@x.example");
    const left = forgetStainKeptChat(capped, "conv_a");
    expect(left.every((e) => e.conversationId === "conv_b")).toBe(true);
    expect(stainKeptIn(left, "ws1", 2_000)[0]!.value).toBe(`v${MAX_STAIN_KEPT + 8}@x.example`);
    expect(stainKeptIn(left, "ws2", 2_000)).toEqual([]);
    expect(stainKeptIn(left, undefined, 2_000)).toEqual([]);
  });

  it("takes back a wash for its run and a vouch only for its step", () => {
    let rec = washValue(undefined, item, known, 1)!;
    rec = vouchValue(rec, item, "s1", "wrote", 2)!;
    rec = vouchValue(rec, item, "s2", "wrote", 3)!;
    expect(takeBackWash(rec, item.value, "vouch", "s1").entries.map((e) => `${e.how}:${e.stepId ?? ""}`)).toEqual(["wash:", "vouch:s2"]);
    expect(takeBackWash(rec, item.value, "wash").entries.map((e) => e.how)).toEqual(["vouch", "vouch"]);
  });

  it("says when a press ends", () => {
    expect(endsIn(WASH_KEEP_MS, 0)).toBe("Ends in 24 h");
    expect(endsIn(40 * 60_000 + 5, 0)).toBe("Ends in 40 min");
    expect(endsIn(30_000, 0)).toBe("Ends in under a minute");
  });
});
