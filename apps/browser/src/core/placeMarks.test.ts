// Pins as places, the spot marked on a small page (design hub sidebar.html#places): the Browser tells the shell only how far down
// its page each kept spot is, in twentieths, never the page's words or offsets, and nothing for a spot the page lost, a private
// tab or a spot that never knew the page's height. The posting itself is in ../placeMarks.test.ts.
import { describe, expect, it } from "vitest";
import { MARK_STEPS, placeMarks, shareOf } from "./placeMarks";
import type { Spot } from "./place";
import { emptyTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const FIRST: Spot = { x: 0, y: 100, sel: "The bulk API performs many index operations in one call", h: 4000, at: 4000 };
const MID: Spot = { x: 0, y: 2000, near: "Choosing a batch size", nearTop: 8, h: 4000, at: 4100 };
const END: Spot = { x: 0, y: 3600, sel: "Throttle writers when the queue grows", h: 4000, at: 4200 };
const open = (id: string, extra: Partial<Extract<TabAction, { type: "open" }>> = {}): TabAction =>
  ({ type: "open", id, url: `https://docs.example/${id}`, title: id, now: 1000, ...extra }) as TabAction;
const pinnedWith = (id: string, spot: Spot, extra: Partial<Extract<TabAction, { type: "open" }>> = {}) =>
  [open(id, extra), { type: "pin", id, pinned: true }, { type: "placeSpot", id, spot }] as TabAction[];

describe("how far down the page", () => {
  it("is a share of the page's height in twentieths, clamped to the page", () => {
    expect(shareOf(FIRST)).toBe(0.05);
    expect(shareOf(MID)).toBe(0.5);
    expect(shareOf({ x: 0, y: 3333, h: 4000, at: 1 })).toBe(0.85);
    expect(shareOf({ x: 0, y: 9000, h: 4000, at: 1 })).toBe(1);
    expect(shareOf({ x: 0, y: -10, h: 4000, at: 1 })).toBe(0);
    for (const y of [0, 123, 2777, 3999]) expect((shareOf({ x: 0, y, h: 4000, at: 1 }) ?? -1) * MARK_STEPS % 1).toBe(0);
  });

  it("is unknown for a spot that never knew the page's height", () => {
    expect(shareOf({ x: 0, y: 500, at: 1 })).toBeNull();
    expect(shareOf({ x: 0, y: 500, h: 0, at: 1 })).toBeNull();
    expect(shareOf({ x: 0, y: Number.NaN, h: 100, at: 1 })).toBeNull();
  });
});

describe("the marks for the shell", () => {
  it("names each kept spot by row and place, first place then the page's other places, with nothing of the page", () => {
    let s = apply(emptyTabs(), ...pinnedWith("a", FIRST));
    s = apply(s, { type: "placeAdd", id: "a", placeId: "p1", spot: MID }, { type: "placeAdd", id: "a", placeId: "p2", spot: END });
    const marks = placeMarks(s.tabs);
    expect(marks).toEqual([{ row: "a", place: null, at: 0.05 }, { row: "a", place: "p1", at: 0.5 }, { row: "a", place: "p2", at: 0.9 }]);
    const said = JSON.stringify(marks);
    expect(said).not.toMatch(/bulk|batch|Throttle|docs\.example|4000|2000/i);
  });

  it("leaves out a spot the page lost, the page's first or another one", () => {
    let s = apply(emptyTabs(), ...pinnedWith("a", FIRST));
    s = apply(s, { type: "placeAdd", id: "a", placeId: "p1", spot: MID }, { type: "placeAdd", id: "a", placeId: "p2", spot: END });
    s = apply(s, { type: "placeMoved", id: "a", moved: true, placeId: "p1" });
    expect(placeMarks(s.tabs).map((m) => m.place)).toEqual([null, "p2"]);
    s = apply(s, { type: "placeMoved", id: "a", moved: true });
    expect(placeMarks(s.tabs).map((m) => m.place)).toEqual(["p2"]);
  });

  it("says nothing for an unpinned, private or agent tab, or one with no spot", () => {
    const s = apply(
      emptyTabs(),
      open("plain"),
      ...pinnedWith("secret", MID, { private: true }),
      ...pinnedWith("bot", MID, { agent: true }),
      open("bare"), { type: "pin", id: "bare", pinned: true },
    );
    expect(placeMarks(s.tabs)).toEqual([]);
  });

  it("keeps the spot while the tab is away from its place, since going back finds it", () => {
    let s = apply(emptyTabs(), ...pinnedWith("a", MID));
    s = apply(s, { type: "update", id: "a", patch: { url: "https://other.example/x" } });
    expect(placeMarks(s.tabs)).toEqual([{ row: "a", place: null, at: 0.5 }]);
  });
});
