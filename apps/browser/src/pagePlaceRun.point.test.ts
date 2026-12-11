// Pins as places from the page's menu, at the paragraph pointed at (pagePlaceRun.ts): "click a paragraph, press Pin this place".
// Pin this place, Pin this place too and Move your spot here keep the paragraph under the right-click; the toast says so, and
// the Undo is the same as before. The real tab list rules and the real planner; the page read and the shell are stand-ins.
import { describe, expect, it, vi } from "vitest";
import type { PagePoint, Spot } from "./core/place";
import { planAction } from "./core/sidebar";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";
import { createPagePlace, PAGE_PLACE_UNDO } from "./pagePlaceRun";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const TOP: Spot = { x: 0, y: 900, near: "Bulk API", nearTop: 0, at: 0 };
const PICKED: Spot = { x: 0, y: 900, near: "Partial failures are listed per item.", nearTop: 340, pick: true, at: 0 };
const AT: PagePoint = { x: 140, y: 360 };

function setup(opts: { readAt?: boolean } = {}) {
  let s: TabsState = [
    { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 },
    { type: "open", id: "y", url: "https://mail.example/", title: "Mail", now: 1 },
  ].reduce((st, a) => tabsReducer(st, a as TabAction), emptyTabs());
  let now = 10_000;
  const toasts: [string, string | undefined][] = [];
  const errors: string[] = [];
  const dispatch = async (...a: TabAction[]) => { s = a.reduce(tabsReducer, s); };
  // Stands in for placeSpots().keepHere: with a point it reads the paragraph there, else where the page is.
  const keepSpot = vi.fn(async (id: string, at?: PagePoint | null, add?: boolean) => {
    if (at && opts.readAt === false) return false;
    const spot = { ...(at ? PICKED : TOP), at: now };
    if (add) await dispatch({ type: "placeAdd", id, placeId: "p2", spot });
    else await dispatch({ type: "placeSpot", id, spot });
    return true;
  });
  const act = vi.fn(async (id: string, action: string) => {
    const t = must(s.tabs.find((x) => x.id === id), `tab ${id}`);
    const plan = planAction(s, t, action, { now, uid: (p) => `${p}_1` });
    await dispatch(...plan.actions);
    for (const e of plan.effects) if (e.kind === "spot") await keepSpot(id, null, e.add);
  });
  const publish = vi.fn();
  const pp = createPagePlace({
    tabs: () => s, refresh: async () => {}, act, keepSpot, dispatch, publish,
    toast: (text, action) => { toasts.push([text, action]); }, toastError: (t) => { errors.push(t); },
    now: () => now, on: () => true,
  });
  return { pp, toasts, errors, act, keepSpot, publish, tab: () => must(s.tabs.find((t) => t.id === "a"), "tab a"), tick: (ms: number) => { now += ms; } };
}

describe("pinning the paragraph the person pointed at", () => {
  it("Pin this place keeps that paragraph, says so, and Undo still unpins", async () => {
    const t = setup();
    await t.pp.press("a", "pin", AT);
    expect(t.keepSpot).toHaveBeenLastCalledWith("a", AT);
    expect(t.tab()).toMatchObject({ pinned: true, home: { spot: { near: PICKED.near, pick: true } } });
    expect(t.toasts).toEqual([["Pinned this place on Bulk API. Mini will bring you back to this paragraph.", PAGE_PLACE_UNDO]]);
    expect(t.publish).toHaveBeenCalled();
    t.tick(2000);
    expect(await t.pp.undo()).toBe(true);
    expect(t.tab()).toMatchObject({ pinned: false });
  });

  it("when the paragraph can't be read, the pin keeps where the page is", async () => {
    const t = setup({ readAt: false });
    await t.pp.press("a", "pin", AT);
    expect(must(t.tab().home, "home").spot).toMatchObject({ near: TOP.near });
    expect(must(must(t.tab().home, "home").spot, "spot").pick).toBeUndefined();
    expect(must(t.toasts[0], "toast")[0]).toBe("Pinned this place on Bulk API. Mini will bring you back here.");
  });

  it("without a point it does what the tab menu does", async () => {
    const t = setup();
    await t.pp.press("a", "pin");
    expect(t.keepSpot).toHaveBeenCalledTimes(1);
    expect(t.keepSpot).toHaveBeenCalledWith("a", null, undefined);
  });

  it("Move your spot here keeps the paragraph, with Undo back to the spot it replaced", async () => {
    const t = setup();
    await t.pp.press("a", "pin");
    t.tick(1000);
    await t.pp.press("a", "spot", AT);
    expect(must(t.tab().home, "home").spot).toMatchObject({ pick: true });
    expect(t.toasts.at(-1)).toEqual(["Moved your spot on Bulk API. Mini will bring you back to this paragraph.", PAGE_PLACE_UNDO]);
    expect(await t.pp.undo()).toBe(true);
    expect(must(t.tab().home, "home").spot).toMatchObject({ near: TOP.near });
  });

  it("Pin this place too keeps another place at the paragraph, not through the tab menu", async () => {
    const t = setup();
    await t.pp.press("a", "pin");
    t.act.mockClear();
    await t.pp.press("a", "addPlace", AT);
    expect(t.act).not.toHaveBeenCalled();
    expect(t.keepSpot).toHaveBeenLastCalledWith("a", AT, true);
    expect(must(t.tab().home, "home").more).toEqual([expect.objectContaining({ id: "p2", spot: expect.objectContaining({ pick: true }) })]);
    expect(t.errors).toEqual([]);
  });
});
