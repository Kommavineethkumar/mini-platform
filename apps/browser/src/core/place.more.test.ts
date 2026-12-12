// Pins as places, more places on one page: "Two pins on one page are two different places." A pinned tab that keeps a spot can
// keep up to three more, each going back on its own, each with its own "moved", named by where on the page it is and never by
// the page's words, and forgotten with Undo. Runtime (reading and restoring the page) is in placeSpot.more.test.ts.
import { describe, expect, it } from "vitest";
import {
  canAddPlace, canRestorePlace, forgetPlace, isGonePlace, isMorePlace, isMorePlaces, MAX_MORE_PLACES, markPlaceMoved,
  morePlaceNames, morePlaces, PLACE_UNDO_MS, restorePlace, whereOnPage, type Spot,
} from "./place";
import { ADD_PLACE, buildEntries, CommandError, fitActions, MAX_ACTIONS, planAction, tabActions } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const tab = (s: TabsState, id = "a") => { const t = s.tabs.find((x) => x.id === id); if (!t) throw new Error(`no tab ${id}`); return t; };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const env = { now: 5000, uid: (p: string) => `${p}_new` };
const FIRST: Spot = { x: 0, y: 100, sel: "The bulk API performs many index operations in one call", h: 4000, at: 4000 };
const MID: Spot = { x: 0, y: 2000, near: "Choosing a batch size", nearTop: 8, h: 4000, at: 4100 };
const END: Spot = { x: 0, y: 3600, sel: "Throttle writers when the queue grows", h: 4000, at: 4200 };
const pinned = () =>
  apply(r(emptyTabs(), { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1000 } as TabAction), { type: "pin", id: "a", pinned: true });
const kept = () => r(pinned(), { type: "placeSpot", id: "a", spot: FIRST });
const add = (s: TabsState, placeId: string, spot: Spot) => r(s, { type: "placeAdd", id: "a", placeId, spot });
const ids = (s: TabsState) => tabActions(tab(s), s).map((a) => a.id);
const labels = (s: TabsState) => tabActions(tab(s), s).map((a) => a.label);

describe("where on the page", () => {
  it("is said in words from the offset and the page's height, never from its text", () => {
    expect([0, 100, 1000, 2000, 3000, 3900].map((y) => whereOnPage({ x: 0, y, h: 4000, at: 1 }))).toEqual([
      "near the top", "near the top", "a third of the way down", "halfway down", "further down", "near the end",
    ]);
    expect(whereOnPage({ x: 0, y: 0, at: 1 })).toBe("at the top");
    expect(whereOnPage({ x: 0, y: 800, at: 1 })).toBe("further down");
  });
});

describe("keeping more places on one page", () => {
  it("only once the first spot is kept, while at the place, up to three more", () => {
    expect(canAddPlace(tab(pinned()))).toBe(false);
    let s = kept();
    expect(canAddPlace(tab(s))).toBe(true);
    s = add(s, "p1", MID);
    s = add(s, "p2", END);
    s = add(s, "p3", { ...MID, at: 4300 });
    expect(morePlaces(tab(s)).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(MAX_MORE_PLACES).toBe(3);
    expect(canAddPlace(tab(s))).toBe(false);
    expect(add(s, "p4", MID)).toBe(s);
    // A repeated or malformed id is refused.
    const one = add(kept(), "p1", MID);
    expect(add(one, "p1", END)).toBe(one);
    expect(add(one, "bad id", END)).toBe(one);
  });

  it("not while away from the place, nor on a private or unpinned tab", () => {
    let s = add(kept(), "p1", MID);
    s = r(s, { type: "update", id: "a", patch: { url: "https://forum.example/t/1" } });
    expect(canAddPlace(tab(s))).toBe(false);
    expect(add(s, "p2", END)).toBe(s);
    // The more places stay while away, and go with the pin.
    expect(morePlaces(tab(s))).toHaveLength(1);
    s = r(s, { type: "pin", id: "a", pinned: false });
    expect(tab(s).home).toBeUndefined();
    expect(morePlaces(tab(s))).toEqual([]);
  });

  it("are dropped with a new page for the pin, and kept when the first spot changes or is forgotten", () => {
    let s = add(kept(), "p1", MID);
    s = r(s, { type: "placeSpot", id: "a", spot: END });
    expect(morePlaces(tab(s))).toHaveLength(1);
    s = r(s, { type: "placeSpot", id: "a", spot: null });
    expect(morePlaces(tab(s))).toHaveLength(1);
    s = apply(s, { type: "update", id: "a", patch: { url: "https://forum.example/t/1", title: "Thread" } }, { type: "rehome", id: "a" });
    expect(tab(s).home).toEqual({ url: "https://forum.example/t/1", title: "Thread" });
  });

  it("are named by the page and where on it, numbered when two read the same", () => {
    let s = add(kept(), "p1", MID);
    s = add(s, "p2", { ...MID, y: 2100 });
    s = add(s, "p3", END);
    expect([...morePlaceNames(tab(s)).values()]).toEqual(["Bulk API, halfway down", "Bulk API, halfway down 2", "Bulk API, near the end"]);
  });

  it("each keeps its own moved state", () => {
    let s = add(add(kept(), "p1", MID), "p2", END);
    s = r(s, { type: "placeMoved", id: "a", placeId: "p2", moved: true });
    expect(morePlaces(tab(s)).map((p) => p.moved === true)).toEqual([false, true]);
    expect(must(tab(s).home, "home").moved).toBeUndefined();
    expect(markPlaceMoved(tab(s), "p2", true)).toBe(tab(s));
    s = r(s, { type: "placeMoved", id: "a", placeId: "p2", moved: false });
    expect(must(morePlaces(tab(s))[1], "second place").moved).toBeUndefined();
    expect(markPlaceMoved(tab(s), "nope", true)).toBe(tab(s));
  });
});

describe("forgetting one, with Undo", () => {
  it("keeps it a while so Undo brings it back where it was", () => {
    let s = add(add(kept(), "p1", MID), "p2", END);
    s = r(s, { type: "placeForget", id: "a", placeId: "p1", now: 10_000 });
    expect(morePlaces(tab(s)).map((p) => p.id)).toEqual(["p2"]);
    expect(tab(s).home?.gone).toEqual({ place: { id: "p1", spot: MID }, at: 10_000 });
    expect(canRestorePlace(tab(s), "p1", 10_000 + PLACE_UNDO_MS)).toBe(true);
    expect(canRestorePlace(tab(s), "p1", 10_001 + PLACE_UNDO_MS)).toBe(false);
    expect(canRestorePlace(tab(s), "p2", 10_500)).toBe(false);
    s = r(s, { type: "placeRestore", id: "a", placeId: "p1", now: 10_500 });
    expect(morePlaces(tab(s)).map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(must(tab(s).home, "home").gone).toBeUndefined();
    // Too late: nothing changes.
    const late = r(s, { type: "placeForget", id: "a", placeId: "p2", now: 20_000 });
    expect(restorePlace(tab(late), "p2", 20_001 + PLACE_UNDO_MS)).toBe(tab(late));
    expect(forgetPlace(tab(late), "nope", 1)).toBe(tab(late));
  });
});

describe("the menu and the commands", () => {
  it("offers to keep another place once a spot is kept, and a way back to each", () => {
    expect(ids(pinned())).not.toContain(ADD_PLACE);
    let s = kept();
    expect(labels(s)).toContain("Keep another place on this page");
    s = add(add(s, "p1", MID), "p2", END);
    s = r(s, { type: "placeMoved", id: "a", placeId: "p2", moved: true });
    expect(tabActions(tab(s), s).filter((a) => a.id.includes("lace:"))).toEqual([
      { id: "place:p1", label: "Back to Bulk API, halfway down" },
      { id: "movedPlace:p2", label: "Forget the moved place Bulk API, near the end" },
    ]);
    s = add(s, "p3", MID);
    expect(ids(s)).not.toContain(ADD_PLACE);
  });

  it("publishes names only: nothing of the page's words reaches the entry", () => {
    const s = add(kept(), "p1", { ...END, sel: "A private passage", near: "Secret heading", nearTop: 1 });
    const json = JSON.stringify(buildEntries(s, { now: 6000 }));
    expect(json).toContain("Back to Bulk API, near the end");
    expect(json).not.toMatch(/private passage|Secret heading|bulk API performs/);
  });

  it("goes back to a place on the page, or opens the page first when away", () => {
    let s = add(kept(), "p1", MID);
    expect(planAction(s, tab(s), "place:p1", env)).toEqual({
      actions: [{ type: "activate", id: "a", now: 5000 }],
      effects: [{ kind: "place", id: "a", spot: MID, placeId: "p1" }, { kind: "activate", id: "a" }],
    });
    s = r(s, { type: "update", id: "a", patch: { url: "https://forum.example/t/1" } });
    expect(planAction(s, tab(s), "place:p1", env).effects[0]).toEqual({ kind: "home", id: "a", url: "https://docs.example/bulk", spot: MID, placeId: "p1" });
    expect(() => planAction(s, tab(s), "place:zz", env)).toThrow(CommandError);
  });

  it("keeps another place only from the page, forgets one, and brings it back while it can", () => {
    let s = kept();
    expect(planAction(s, tab(s), ADD_PLACE, env)).toEqual({ actions: [], effects: [{ kind: "spot", id: "a", add: true }] });
    expect(() => planAction(pinned(), tab(pinned()), ADD_PLACE, env)).toThrow(/Keep a spot/);
    s = add(s, "p1", MID);
    const forget = planAction(s, tab(s), "forgetPlace:p1", env);
    expect(forget.actions).toEqual([{ type: "placeForget", id: "a", placeId: "p1", now: 5000 }]);
    expect(planAction(s, tab(s), "movedPlace:p1", env).actions[0]).toMatchObject({ type: "placeForget" });
    s = apply(s, ...forget.actions);
    expect(planAction(s, tab(s), "restorePlace:p1", { ...env, now: 6000 }).actions).toEqual([{ type: "placeRestore", id: "a", placeId: "p1", now: 6000 }]);
    expect(() => planAction(s, tab(s), "restorePlace:p1", { ...env, now: 5000 + PLACE_UNDO_MS + 1 })).toThrow(/can't be brought back/);
    expect(() => planAction(s, tab(s), "place:", env)).toThrow(CommandError);
  });

  it("keeps a full menu within what the host takes, dropping group moves first", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: i < 6 ? `group:g${i}` : i < 10 ? `site:e${i}` : `x${i}`, label: `L${i}` }));
    const fit = fitActions(many);
    expect(fit).toHaveLength(MAX_ACTIONS);
    expect(fit.some((a) => a.id.startsWith("group:g"))).toBe(false);
    // Only as many engine choices as needed go: two of the four.
    expect(fit.filter((a) => a.id.startsWith("site:")).map((a) => a.id)).toEqual(["site:e6", "site:e7"]);
    expect(fit.at(-1)?.id).toBe("x39");
    expect(fitActions(many.slice(0, 5))).toHaveLength(5);
    // A pinned tab with every group and its places still fits.
    let s = add(add(add(kept(), "p1", MID), "p2", END), "p3", FIRST);
    for (let i = 0; i < 8; i++) s = r(s, { type: "createGroup", id: `g${i}`, name: `Group ${i}` });
    expect(tabActions(tab(s), s).length).toBeLessThanOrEqual(MAX_ACTIONS);
  });
});

describe("reading the places back from storage", () => {
  it("keeps well formed ones and drops a home that holds a bad one", () => {
    const s = r(add(add(kept(), "p1", MID), "p2", END), { type: "placeForget", id: "a", placeId: "p2", now: 9 });
    const back = restoreTabs(JSON.parse(JSON.stringify(s)), "shared");
    expect(tab(back).home).toEqual(tab(s).home);
    expect(isMorePlace({ id: "p1", spot: MID })).toBe(true);
    expect(isMorePlace({ id: "p 1", spot: MID })).toBe(false);
    expect(isMorePlaces([{ id: "p1", spot: MID }, { id: "p1", spot: END }])).toBe(false);
    expect(isMorePlaces(Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, spot: MID })))).toBe(false);
    expect(isGonePlace({ place: { id: "p1", spot: MID }, at: -1 })).toBe(false);
    const raw = JSON.parse(JSON.stringify(s));
    raw.tabs[0].home.more = [{ id: "p1", spot: { x: "no" } }];
    // The bad home is dropped, and the pinned tab takes the page it is on as a fresh place, with nothing kept.
    expect(tab(restoreTabs(raw, "shared")).home).toEqual({ url: "https://docs.example/bulk", title: "Bulk API" });
  });
});
