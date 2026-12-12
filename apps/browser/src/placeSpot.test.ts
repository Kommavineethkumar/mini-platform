// Pins as places, the spot at run time (placeSpot.ts): keeping it from the page, bringing the page back after "Back to …", and
// saying "moved" once when the page lost it. The page is a fake that answers like the scripts in core/place.ts.
import { describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { ui: { toast: vi.fn() } } }));
vi.mock("./state", () => ({ tabs: { value: { tabs: [], groups: [], activeId: null, rev: 0 } }, dispatch: vi.fn() }));

import type { Spot } from "./core/place";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";
import { createPlaceSpots, RESTORE_PENDING_MS } from "./placeSpot";

const SPOT: Spot = { x: 0, y: 1200, sel: "Partial failures are listed per item.", at: 1 };

function setup(spot: Spot | null = SPOT) {
  let s: TabsState = tabsReducer(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 } as TabAction);
  s = tabsReducer(s, { type: "pin", id: "a", pinned: true });
  if (spot) s = tabsReducer(s, { type: "placeSpot", id: "a", spot });
  const toasts: string[] = [];
  let clock = 10_000;
  const deps = {
    tabs: () => s,
    dispatch: vi.fn(async (...a: TabAction[]) => { s = a.reduce(tabsReducer, s); return s; }),
    toast: (t: string) => { toasts.push(t); },
    now: () => clock,
    wait: vi.fn(async () => {}),
  };
  return { spots: createPlaceSpots(deps), deps, toasts, get: () => s.tabs[0]!, set: (a: TabAction) => { s = tabsReducer(s, a); }, tick: (ms: number) => { clock += ms; } };
}

describe("keeping the spot", () => {
  it("reads the page and keeps what it says, and says so", async () => {
    const t = setup(null);
    const run = vi.fn(async () => ({ x: 0, y: 640, sel: "Retries: the client sends the whole batch again." }));
    expect(await t.spots.keepHere("a", run)).toBe(true);
    expect(t.get().home!.spot).toEqual({ x: 0, y: 640, sel: "Retries: the client sends the whole batch again.", at: 10_000 });
    expect(t.toasts).toEqual(["Mini will bring you back to this passage on Bulk API"]);
  });

  it("quietly with a pin, and says nothing when the page does not answer", async () => {
    const t = setup(null);
    expect(await t.spots.keepHere("a", async () => { throw new Error("not open"); }, true)).toBe(false);
    expect(t.toasts).toEqual([]);
    expect(await t.spots.keepHere("a", async () => null)).toBe(false);
    expect(t.toasts).toEqual(["Couldn't read this page's spot. Try again once it has loaded."]);
  });

  it("does not overwrite a newer remembered passage with a late capture", async () => {
    const t = setup();
    let finish!: (value: unknown) => void;
    const waiting = new Promise(resolve => { finish = resolve; });
    const old = t.spots.keepHere("a", () => waiting);
    expect(await t.spots.keepHere("a", async () => ({ x: 0, y: 20, sel: "Newer passage" }))).toBe(true);
    finish({ x: 0, y: 10, sel: "Earlier passage" });
    expect(await old).toBe(false);
    expect(t.get().home?.spot).toMatchObject({ y: 20, sel: "Newer passage" });
    expect(t.deps.dispatch).toHaveBeenCalledTimes(1);
  });

  it("drops the answer when the tab went to another page while it was read", async () => {
    const t = setup(null);
    const run = vi.fn(async () => { t.set({ type: "update", id: "a", patch: { url: "https://forum.example/t/1" } }); return { x: 0, y: 5 }; });
    expect(await t.spots.keepHere("a", run, true)).toBe(false);
    expect(t.get().home!.spot).toBeUndefined();
  });
});

describe("bringing the page back", () => {
  it("tries again while the page draws, and stops once the spot is found", async () => {
    const t = setup();
    const run = vi.fn().mockResolvedValueOnce({ moved: true }).mockResolvedValueOnce({ moved: false });
    expect(await t.spots.restore("a", SPOT, run, [0, 100, 200])).toBe(false);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0]![0]).toContain("FB=false");
    expect(t.get().home!.moved).toBeUndefined();
    expect(t.toasts).toEqual([]);
  });

  it("marks the place moved after the last try (which falls back to the offset), and says so once", async () => {
    const t = setup();
    const run = vi.fn(async (_script: string) => ({ moved: true }));
    expect(await t.spots.restore("a", SPOT, run, [0, 100])).toBe(true);
    expect(run.mock.calls[1]![0]).toContain("FB=true");
    expect(t.get().home!.moved).toBe(true);
    await t.spots.restore("a", SPOT, run, [0]);
    expect(t.toasts).toEqual(["The spot you kept on Bulk API is no longer on the page. Remember a new one, or forget it."]);
  });

  it("a page that has it again clears the moved mark", async () => {
    const t = setup();
    t.set({ type: "placeMoved", id: "a", moved: true });
    expect(await t.spots.restore("a", SPOT, async () => ({ moved: false }), [0])).toBe(false);
    expect(t.get().home!.moved).toBeUndefined();
  });

  it("stops when the person went elsewhere, and says nothing when the page never answers", async () => {
    const t = setup();
    const run = vi.fn(async () => { t.set({ type: "update", id: "a", patch: { url: "https://forum.example/t/1" } }); return { moved: true }; });
    expect(await t.spots.restore("a", SPOT, run, [0, 100])).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    const u = setup();
    expect(await u.spots.restore("a", SPOT, async () => { throw new Error("gone"); }, [0, 100])).toBeNull();
    expect(u.get().home!.moved).toBeUndefined();
  });
});

describe("after Back to …", () => {
  it("waits for the place's page to load, through a redirect on the way", async () => {
    const t = setup();
    t.set({ type: "update", id: "a", patch: { url: "https://forum.example/t/1" } });
    t.spots.restoreOnLoad("a", "https://docs.example/bulk", SPOT);
    const run = vi.fn(async () => ({ moved: false }));
    expect(t.spots.noteLoaded("a", run)).toBeUndefined(); // still on the other page
    t.set({ type: "update", id: "a", patch: { url: "https://docs.example/bulk#top" } });
    expect(await t.spots.noteLoaded("a", run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(t.spots.pendingFor("a")).toBeUndefined();
    expect(t.spots.noteLoaded("a", run)).toBeUndefined(); // once only: later loads leave the page alone
  });

  it("a page that never loaded in time is dropped", () => {
    const t = setup();
    t.spots.restoreOnLoad("a", "https://docs.example/bulk", SPOT);
    t.tick(RESTORE_PENDING_MS + 1);
    expect(t.spots.noteLoaded("a", vi.fn())).toBeUndefined();
    expect(t.spots.pendingFor("a")).toBeUndefined();
  });
});
