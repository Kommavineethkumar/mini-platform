// Pins as places, more places on one page at run time (placeSpot.ts): "Keep another place on this page" reads the page and keeps
// a new place beside the first; going back to one restores that spot and marks only that place moved when the page lost it.
import { describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { ui: { toast: vi.fn() } } }));
vi.mock("./state", () => ({ tabs: { value: { tabs: [], groups: [], activeId: null, rev: 0 } }, dispatch: vi.fn() }));

import { morePlaces, type Spot } from "./core/place";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";
import { createPlaceSpots } from "./placeSpot";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const FIRST: Spot = { x: 0, y: 100, sel: "Partial failures are listed per item.", h: 4000, at: 1 };
const MID: Spot = { x: 0, y: 2000, h: 4000, at: 2 };

function setup() {
  let s: TabsState = tabsReducer(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 } as TabAction);
  s = tabsReducer(s, { type: "pin", id: "a", pinned: true });
  s = tabsReducer(s, { type: "placeSpot", id: "a", spot: FIRST });
  const toasts: string[] = [];
  let n = 0;
  const deps = {
    tabs: () => s,
    dispatch: vi.fn(async (...a: TabAction[]) => { s = a.reduce(tabsReducer, s); return s; }),
    toast: (t: string) => { toasts.push(t); },
    now: () => 10_000,
    wait: vi.fn(async () => {}),
    uid: () => `p${++n}`,
  };
  return { spots: createPlaceSpots(deps), toasts, get: () => { const t = s.tabs[0]; if (!t) throw new Error("no tab"); return t; }, set: (a: TabAction) => { s = tabsReducer(s, a); } };
}

describe("keeping another place on the page", () => {
  it("reads the page, keeps it beside the first, and names it without the page's words", async () => {
    const t = setup();
    const run = vi.fn(async () => ({ x: 0, y: 2000, h: 4000, sel: "Choosing a batch size" }));
    expect(await t.spots.keepHere("a", run, false, true)).toBe(true);
    expect(t.get().home?.spot).toEqual(FIRST);
    expect(morePlaces(t.get())).toEqual([{ id: "p1", spot: { x: 0, y: 2000, h: 4000, sel: "Choosing a batch size", at: 10_000 } }]);
    expect(t.toasts).toEqual(["Kept a second place on Bulk API: Bulk API, halfway down"]);
  });

  it("keeps nothing when the page has no room left or the tab is away", async () => {
    const t = setup();
    for (const id of ["x1", "x2", "x3"]) t.set({ type: "placeAdd", id: "a", placeId: id, spot: MID });
    const run = vi.fn(async () => ({ x: 0, y: 5 }));
    expect(await t.spots.keepHere("a", run, false, true)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    const u = setup();
    u.set({ type: "update", id: "a", patch: { url: "https://forum.example/t/1" } });
    expect(await u.spots.keepHere("a", run, false, true)).toBe(false);
    expect(morePlaces(u.get())).toEqual([]);
  });
});

describe("going back to one of them", () => {
  it("marks only that place moved, says so once, and clears it when the page has it again", async () => {
    const t = setup();
    t.set({ type: "placeAdd", id: "a", placeId: "p1", spot: MID });
    expect(await t.spots.restore("a", MID, async () => ({ moved: true }), [0], "p1")).toBe(true);
    expect(morePlaces(t.get())[0]?.moved).toBe(true);
    expect(must(t.get().home, "home").moved).toBeUndefined();
    await t.spots.restore("a", MID, async () => ({ moved: true }), [0], "p1");
    expect(t.toasts).toEqual(["The place you kept on Bulk API, halfway down is no longer on the page. Keep it again, or forget it."]);
    expect(await t.spots.restore("a", MID, async () => ({ moved: false }), [0], "p1")).toBe(false);
    expect(must(morePlaces(t.get())[0], "first more place").moved).toBeUndefined();
  });

  it("after Back to …, waits for the page and restores that place", async () => {
    const t = setup();
    t.set({ type: "placeAdd", id: "a", placeId: "p1", spot: MID });
    t.set({ type: "update", id: "a", patch: { url: "https://forum.example/t/1" } });
    t.spots.restoreOnLoad("a", "https://docs.example/bulk", MID, "p1");
    t.set({ type: "update", id: "a", patch: { url: "https://docs.example/bulk" } });
    const run = vi.fn(async () => ({ moved: true }));
    expect(await t.spots.noteLoaded("a", run)).toBe(true);
    expect(morePlaces(t.get())[0]?.moved).toBe(true);
    expect(must(t.get().home, "home").moved).toBeUndefined();
  });
});
