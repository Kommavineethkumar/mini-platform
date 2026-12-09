// Labs: Stain, washes and vouches kept on this device (ui/stainKept.ts). A kept press ends a day after it was made, comes
// back only for its own run (a vouch only for its own step), and an entry read back from storage is checked again so it
// cannot cover another value or last longer than a day.
import { describe, expect, it } from "vitest";
import { WASH_KEEP_MS, liveWashes, takeBackWash, vouchValue, washValue, type WashRecord } from "../src/core/stain-wash";
import { MAX_STAIN_KEPT, STAIN_KEPT_KEY, cleanStainKept, endsIn, forgetStainKeptChat, keepRunStain, keptRecords, readStainKept, stainKeptIn, type StainKeptEntry } from "../src/ui/stainKeptStore";

function memStore() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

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

  it("keeps a run's presses with its chat and workspace, reads them back, and an Undo forgets them", () => {
    const store = memStore();
    const rec = vouchValue(washValue(undefined, item, known, 1_000), { value: "HF-2291-ZQ81-PLM", origin: "harbourferries.example" }, "s1", "checked", 1_100)!;
    const list = keepRunStain([], run, rec, 2_000, store);
    expect(list).toHaveLength(2);
    expect(readStainKept(2_000, store)).toEqual(list);
    expect(keptRecords(list)).toEqual({ r1: rec });
    // an Undo (the run's record without the wash) replaces what was kept for the run
    const after = keepRunStain(list, run, { entries: rec.entries.filter((e) => e.how === "vouch") }, 2_100, store);
    expect(after.map((e) => e.how)).toEqual(["vouch"]);
    // nothing left removes the key
    keepRunStain(after, run, { entries: [] }, 2_200, store);
    expect(store.m.has(STAIN_KEPT_KEY)).toBe(false);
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

  it("reads storage trouble as nothing kept, caps the list, and forgets a deleted chat's presses", () => {
    const store = memStore();
    store.m.set(STAIN_KEPT_KEY, "{not json");
    expect(readStainKept(1, store)).toEqual([]);
    let rec: WashRecord | undefined;
    const many: StainKeptEntry[] = [];
    for (let i = 0; i < MAX_STAIN_KEPT + 10; i++) {
      rec = vouchValue(undefined, { value: `v${i}@x.example`, origin: "a.example" }, "s", "checked", 1_000 + i);
      many.push({ ...rec!.entries[0]!, runId: `r${i}`, conversationId: i % 2 ? "conv_a" : "conv_b", workspace: "ws1", until: rec!.entries[0]!.until! });
    }
    const capped = cleanStainKept(many, 2_000);
    expect(capped).toHaveLength(MAX_STAIN_KEPT);
    expect(capped[0]!.value).toBe("v10@x.example");
    const left = forgetStainKeptChat(capped, "conv_a", store);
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
