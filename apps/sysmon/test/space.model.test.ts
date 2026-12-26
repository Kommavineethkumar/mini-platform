import { describe, expect, it, vi } from "vitest";
import { freeUp } from "../src/space/freeUp";
import { type Placed, drawn, nextTile, treemap } from "../src/space/layout";
import { choicesOf, freeable, freedBetween, grewWords, growthOf, inUse, partById, partsOf, sinceWords, stillOpenWords } from "../src/space/model";
import { CLEARING, aboutPart, iconOf } from "../src/space/words";
import { snapshot } from "./fixtures";
import { kindsDisk, part } from "./space.fixtures";

const MB = 1024 * 1024;

describe("the treemap", () => {
  const box = { x: 0, y: 0, w: 900, h: 400 };
  const items = [6, 6, 4, 3, 2, 2, 1].map((value, i) => ({ id: `p${i}`, value }));
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.01);

  it("gives each part an area that is its share, inside the box, with no overlap", () => {
    const t = treemap(items, box);
    expect(t).toHaveLength(items.length);
    for (const p of t) near(p.w * p.h, ((items.find((i) => i.id === p.id)?.value ?? 0) / 24) * 900 * 400);
    for (const p of t) { expect(p.x).toBeGreaterThanOrEqual(-0.01); expect(p.x + p.w).toBeLessThanOrEqual(900.01); expect(p.y + p.h).toBeLessThanOrEqual(400.01); }
    for (const a of t) for (const b of t) if (a.id < b.id) expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01).toBe(false);
    // Close to square, which is why it is squarified.
    for (const p of t) expect(Math.max(p.w / p.h, p.h / p.w)).toBeLessThan(3);
  });
  it("draws nothing where there is nothing or no room, and leaves out what is too small to press", () => {
    expect(treemap([], box)).toEqual([]);
    expect(treemap([{ id: "a", value: 0 }], box)).toEqual([]);
    expect(treemap(items, { ...box, w: 0 })).toEqual([]);
    expect(drawn(treemap([{ id: "big", value: 1e9 }, { id: "tiny", value: 1 }], box), 6).map((p) => p.id)).toEqual(["big"]);
  });
  it("leads the arrow keys to the tile beside, and nowhere past the edge", () => {
    const t: Placed[] = [{ id: "a", x: 0, y: 0, w: 50, h: 100 }, { id: "b", x: 50, y: 0, w: 50, h: 40 }, { id: "c", x: 50, y: 40, w: 50, h: 60 }];
    expect(nextTile(t, "a", "ArrowRight")).toBe("b");
    expect(nextTile(t, "b", "ArrowDown")).toBe("c");
    expect(nextTile(t, "c", "ArrowLeft")).toBe("a");
    expect(nextTile(t, "a", "ArrowLeft")).toBeNull();
    expect(nextTile(t, "a", "x")).toBeNull();
    expect([nextTile(t, "b", "Home"), nextTile(t, "a", "End")]).toEqual(["a", "c"]);
  });
  it("reaches every tile with the arrow keys", () => {
    const t = treemap(items, box), seen = new Set(["p0"]), todo = ["p0"];
    while (todo.length) { const at = todo.pop() ?? ""; for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) { const to = nextTile(t, at, k); if (to && !seen.has(to)) { seen.add(to); todo.push(to); } } }
    expect(seen.size).toBe(items.length);
  });
});

describe("the parts", () => {
  it("are the folders, largest first, with the kinds inside where the host tells them", () => {
    const parts = partsOf(kindsDisk());
    expect(parts.map((p) => p.id)).toEqual(["engines", "caches", "browser", "data", "apps"]);
    expect(partById(parts, "caches")?.inside.map((p) => p.id)).toEqual(["caches/pages", "caches/scripts"]);
    expect(partById(parts, "caches/pages")?.freeable).toBe(280 * MB);
    expect(partsOf(snapshot().disk).every((p) => p.inside.length === 0)).toBe(true);
    // A folder with one kind in it is that kind: opening it would show the same thing again.
    expect(partById(partsOf(kindsDisk({}, [part("pages", "Copies of pages", 5)])), "caches")?.inside).toEqual([]);
  });
  it("each have words and a picture, and only cleared kinds promise anything about clearing", () => {
    for (const p of partsOf(kindsDisk()).flatMap((x) => [x, ...x.inside])) { expect(aboutPart(p)?.what, p.id).toBeTruthy(); expect(iconOf(p)).not.toBe("box"); }
    expect(aboutPart({ id: "caches/new", label: "New", bytes: 1, freeable: 0, folder: "caches", inside: [] })).toBeNull();
    expect(Object.keys(CLEARING)).toEqual(["pages", "scripts", "graphics"]);
  });
});

describe("what can be cleared", () => {
  it("is offered by kind only where the host tells kinds apart; an older one clears all or nothing", () => {
    expect(choicesOf(kindsDisk()).map((c) => [c.kind, c.bytes / MB])).toEqual([["pages", 280], ["scripts", 100]]);
    expect(choicesOf(snapshot().disk).map((c) => [c.kind, c.bytes / MB])).toEqual([[null, 380]]);
    const none = kindsDisk({}, [part("pages", "Copies of pages", 300)]);
    expect([choicesOf(none), freeable(none), inUse(none) / MB]).toEqual([[], 0, 300]);
    expect(inUse(kindsDisk({}, [part("pages", "", 300, 280), part("downloads", "", 90)])) / MB).toBe(20);
  });
  it("is told as freed only from two whole counts, for the kinds that were ticked", () => {
    const before = kindsDisk({ scannedAt: 1000 }), after = kindsDisk({ scannedAt: 2000 }, [part("pages", "", 30), part("scripts", "", 90, 90)]);
    expect(freedBetween(before, after, ["pages"])).toBe(270 * MB);
    expect(freedBetween(before, after, null)).toBe(280 * MB);
    expect(freedBetween(after, before, null)).toBeNull();
    expect(freedBetween(before, { ...after, partial: true }, null)).toBeNull();
    expect(freedBetween(before, { ...before, scannedAt: 3000 }, null)).toBe(0);
  });
  it("says which browsers were open", () => {
    expect(stillOpenWords([])).toBeNull();
    expect(stillOpenWords(["dev.mini.engine.chromium"])).toMatch(/^Chromium is open, so its copies stayed\./);
  });
});

describe("what grew", () => {
  const now = new Date(2026, 5, 10, 15).getTime(), since = new Date(2026, 5, 10, 9, 12).getTime();
  it("comes from the host's first count, leaves small changes out, and names the most", () => {
    const d = kindsDisk({ beforeAt: since }, [part("pages", "Copies of pages", 300, 0, 100), part("scripts", "Prepared page code", 100, 0, 99.9)]);
    const g = growthOf(d, null), inside = partById(partsOf(d), "caches")?.inside ?? [];
    expect(inside.map((p) => grewWords(g, p))).toEqual(["+200 MB", null]);
    expect(sinceWords(g, inside, now)).toMatch(/^Grew most since 9:12.*: Copies of pages \(\+200 MB\)\.$/);
    expect(sinceWords({ since, by: new Map() }, inside, now)).toMatch(/^Nothing grew much since 9:12/);
  });
  it("falls back to the first count this page saw, and says nothing without an earlier whole one", () => {
    const first = snapshot().disk, later = { ...first, scannedAt: (first.scannedAt ?? 0) + 60_000, categories: first.categories.map((c) => c.id === "data" ? { ...c, bytes: c.bytes + 50 * MB } : c) };
    expect(growthOf(later, first)?.by.get("data")).toBe(50 * MB);
    expect([growthOf(first, first), growthOf(later, null), growthOf(later, { ...first, partial: true })]).toEqual([null, null, null]);
    expect(sinceWords(null, [], now)).toBeNull();
  });
});

describe("clearing, step by step", () => {
  const wait = async () => {};
  it("counts, clears only what was ticked, counts again and answers the difference", async () => {
    const order: string[] = [], counts = [kindsDisk({ scannedAt: 1000 }), kindsDisk({ scanning: true, scannedAt: null, categories: [] }), kindsDisk({ scannedAt: 2000 }, [part("pages", "", 20), part("scripts", "", 100, 100)])];
    const clear = vi.fn(async () => { order.push("cleared"); return { skippedRunning: [] }; });
    const o = await freeUp(kindsDisk(), ["pages"], { measure: async () => counts.shift() ?? kindsDisk(), clear, onStep: (s) => order.push(s), wait });
    expect(order).toEqual(["count", "clear", "cleared", "again"]);
    expect(clear).toHaveBeenCalledWith(["pages"]);
    expect(o.freed).toBe(280 * MB);
  });
  it("clears nothing when it cannot count first, and says it does not know when it cannot count after", async () => {
    const clear = vi.fn(async () => ({ skippedRunning: [] }));
    await expect(freeUp(kindsDisk(), null, { measure: async () => { throw new Error("busy"); }, clear, onStep() {}, wait })).rejects.toThrow("busy");
    expect(clear).not.toHaveBeenCalled();
    let n = 0;
    const o = await freeUp(kindsDisk(), null, { measure: async () => { if (n++) throw new Error("busy"); return kindsDisk(); }, clear, onStep() {}, wait });
    expect([o.freed, o.after, clear.mock.calls]).toEqual([null, null, [[undefined]]]);
  });
});
