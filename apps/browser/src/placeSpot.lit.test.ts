// Pins as places at run time (placeSpot.ts): the point the person pointed at reaches the page read, and going back asks the
// page to light the paragraph only while Gravity is on. The page is a fake that answers like the scripts in core/place.ts.
import { describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { ui: { toast: vi.fn() } } }));
vi.mock("./state", () => ({ tabs: { value: { tabs: [], groups: [], activeId: null, rev: 0 } }, dispatch: vi.fn() }));

import type { Spot } from "./core/place";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";
import { createPlaceSpots } from "./placeSpot";

function setup(light?: () => boolean, storedSpot?: Spot) {
  let s: TabsState = tabsReducer(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 } as TabAction);
  s = tabsReducer(s, { type: "pin", id: "a", pinned: true });
  if (storedSpot) s = tabsReducer(s, { type: "placeSpot", id: "a", spot: storedSpot });
  const toasts: string[] = [];
  const spots = createPlaceSpots({
    tabs: () => s,
    dispatch: async (...a: TabAction[]) => { s = a.reduce(tabsReducer, s); },
    toast: (t) => { toasts.push(t); },
    now: () => 10_000,
    wait: async () => {},
    ...(light ? { light } : {}),
  });
  return { spots, toasts, get: () => { const tab = s.tabs[0]; if (!tab) throw new Error("expected tab a"); return tab; } };
}

const PICKED: Spot = { x: 0, y: 900, near: "Partial failures are listed per item.", nearTop: 340, pick: true, at: 1 };

describe("the paragraph pointed at, at run time", () => {
  it("reads the page at the point and says it will bring the person back to this paragraph", async () => {
    const t = setup();
    const run = vi.fn(async (script: string) => {
      expect(script).toContain('AT={"x":140,"y":360}');
      return { x: 0, y: 900, near: PICKED.near, nearTop: 340, pick: true };
    });
    expect(await t.spots.keepHere("a", run, false, false, { x: 140, y: 360 })).toBe(true);
    expect(t.get().home?.spot).toEqual({ ...PICKED, at: 10_000 });
    expect(t.toasts).toEqual(["Mini will bring you back to this paragraph on Bulk API"]);
  });

  it("going back asks the page to light the paragraph only while the switch is on", async () => {
    let on = true;
    const t = setup(() => on, PICKED);
    const scripts: string[] = [];
    const run = async (script: string) => { scripts.push(script); return { moved: false, lit: true }; };
    expect(await t.spots.restore("a", PICKED, run, [0])).toBe(false);
    on = false;
    await t.spots.restore("a", PICKED, run, [0]);
    expect(scripts.map((s) => s.includes("LT=true"))).toEqual([true, false]);
  });

  it("with no word on the light, it never lights", async () => {
    const t = setup(undefined, PICKED);
    const scripts: string[] = [];
    await t.spots.restore("a", PICKED, async (s) => { scripts.push(s); return { moved: false }; }, [0]);
    expect(scripts[0]).toContain("LT=false");
  });
});
