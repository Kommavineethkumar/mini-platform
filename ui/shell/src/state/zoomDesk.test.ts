// @vitest-environment happy-dom
// Zoom out to the desk, the pure part (state/zoomDesk.ts): the cards, moving a pane between rooms, Undo's restore, which
// picture shows which pane, and the arrows on the grid.
import { describe, expect, it } from "vitest";
import type { Room } from "./rooms";
import type { SavedLayout } from "./savedLayouts";
import {
  SCREEN_ID, cardOf, cardWords, deskCards, isDeskKey, movePane, paneCount, paneWords, pictureAge, pictureKey, picturesForPanes, restoreRooms, siteOf, stepCard,
} from "./zoomDesk";

const sl = (o: Partial<SavedLayout>): SavedLayout => ({ id: "l", name: "L", kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [], createdAt: 0, updatedAt: 0, ...o });
const room = (id: string, name: string, layout: Partial<SavedLayout>, extra: Partial<Room> = {}): Room => ({
  id, name, layout: sl(layout), tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0, ...extra,
});
const ref = (id: string, title: string, url?: string) => ({ active: { appId: "browser", id, title, ...(url ? { url } : {}) }, recent: [] });
const name = (id: string) => ({ browser: "Browser", notes: "Notes", term: "Terminal", agent: "Agent" }[id] ?? id);

const write = () => room("rm_write", "Write", {
  mode: 2, weights: [1.2, 0.8], panes: [{ col: 0, appId: "notes", viewId: "main" }, { col: 1, appId: "browser", viewId: "main", params: { url: "https://example.com/a" } }],
}, { tabs: { c1: ref("t1", "Pricing", "https://www.example.com/pricing") }, focus: "c1" });
const run = () => room("rm_run", "Run", { mode: 1, weights: [1], panes: [{ col: 0, appId: "term", viewId: "main" }] });

describe("the cards on the desk", () => {
  it("draws every pane of a room at its share, with the tab it remembers", () => {
    const c = cardOf(write(), { onScreen: true });
    expect(c.cols.map((p) => [p.key, p.appId, Math.round(p.w * 100)])).toEqual([["c0", "notes", 60], ["c1", "browser", 40]]);
    expect(c.cols[1]).toMatchObject({ title: "Pricing", url: "https://www.example.com/pricing", focus: true });
    expect(c.onScreen).toBe(true);
    expect(paneCount(c)).toBe(2);
  });

  it("shows a zoomed room whole on the desk", () => {
    const c = cardOf({ ...write(), zoom: "c1" }, { onScreen: false });
    expect(c.cols).toHaveLength(2);
  });

  it("marks the room on screen, and puts the screen first while no room is current", () => {
    const rooms = [write(), run()];
    expect(deskCards(rooms, "rm_run", null).map((c) => [c.id, c.onScreen])).toEqual([["rm_write", false], ["rm_run", true]]);
    const screen = room(SCREEN_ID, "On screen now", { panes: [{ col: 0, appId: "agent", viewId: "main" }] });
    const loose = deskCards(rooms, null, screen);
    expect(loose.map((c) => [c.id, c.onScreen, c.screen])).toEqual([[SCREEN_ID, true, true], ["rm_write", false, false], ["rm_run", false, false]]);
    // A current id that no longer names a room counts as Loose.
    expect(deskCards(rooms, "rm_gone", screen)[0]!.screen).toBe(true);
  });

  it("says each card and pane in words", () => {
    const c = cardOf(write(), { onScreen: true });
    expect(cardWords(c, name)).toBe("Write, on screen, 2 panes: Notes; Browser, Pricing — example.com");
    expect(paneWords({ key: "dock", appId: "term" }, name)).toBe("Terminal (dock)");
    expect(siteOf("not a url")).toBe("");
  });

  it("dates a picture of a room you are not in", () => {
    expect(pictureAge(1000, 1000 + 20_000)).toBe("a picture from just now");
    expect(pictureAge(0, 60_000)).toBe("a picture from 1 minute ago");
    expect(pictureAge(0, 7 * 60_000)).toBe("a picture from 7 minutes ago");
    expect(pictureAge(0, 2 * 3_600_000)).toBe("a picture from earlier");
  });
});

describe("moving a pane between rooms", () => {
  it("takes a column out of one room and adds it as a new column of the other, with its page and its tabs", () => {
    const r = movePane(write(), "c1", run(), 50);
    if (!r.ok) throw new Error(r.reason);
    expect(r.appId).toBe("browser");
    expect(r.toKey).toBe("c1");
    expect(r.from.layout).toMatchObject({ mode: 1, weights: [1], panes: [{ col: 0, appId: "notes" }] });
    expect(r.from.tabs.c1).toBeUndefined();
    expect(r.from.focus).toBe("c0"); // the focused pane left
    expect(r.to.layout.mode).toBe(2);
    expect(r.to.layout.weights).toEqual([1, 1]);
    expect(r.to.layout.panes).toEqual([{ col: 0, appId: "term", viewId: "main" }, { col: 1, appId: "browser", viewId: "main", params: { url: "https://example.com/a" } }]);
    expect(r.to.tabs.c1?.active?.title).toBe("Pricing");
    expect([r.from.updatedAt, r.to.updatedAt]).toEqual([50, 50]);
  });

  it("shifts the columns to the right of the one taken out, with their tabs, focus and zoom", () => {
    const three = room("rm_3", "Three", {
      mode: 3, weights: [1, 1, 1], panes: [{ col: 0, appId: "notes", viewId: "main" }, { col: 1, appId: "agent", viewId: "main" }, { col: 2, appId: "browser", viewId: "main" }],
    }, { tabs: { c2: ref("t", "Docs") }, focus: "c2", zoom: "c2" });
    const r = movePane(three, "c0", run(), 1);
    if (!r.ok) throw new Error(r.reason);
    expect(r.from.layout.panes!.map((p) => [p.col, p.appId])).toEqual([[0, "agent"], [1, "browser"]]);
    expect(r.from.layout.weights).toEqual([1, 1]);
    expect(r.from.tabs.c1?.active?.title).toBe("Docs");
    expect(r.from.tabs.c2).toBeUndefined();
    expect([r.from.focus, r.from.zoom]).toEqual(["c1", "c1"]);
  });

  it("fills an empty column slot of the other room before adding one", () => {
    const gap = room("rm_gap", "Gap", { mode: 2, weights: [1, 1], panes: [{ col: 1, appId: "notes", viewId: "main" }] });
    const r = movePane(write(), "c0", gap, 1);
    if (!r.ok) throw new Error(r.reason);
    expect(r.toKey).toBe("c0");
    expect(r.to.layout.mode).toBe(2);
    expect(r.to.layout.panes!.map((p) => [p.col, p.appId])).toEqual([[0, "notes"], [1, "notes"]]);
  });

  it("moves a docked pane into a free dock, or into a new column when the other room's dock is taken", () => {
    const docked = room("rm_d", "Docked", { mode: 1, weights: [1], panes: [{ col: 0, appId: "notes", viewId: "main" }], dock: { size: 200, span: "all", appId: "term", viewId: "main" } }, { focus: "dock" });
    const r = movePane(docked, "dock", write(), 1);
    if (!r.ok) throw new Error(r.reason);
    expect(r.toKey).toBe("dock");
    expect(r.to.layout.dock).toEqual({ size: 200, span: "all", appId: "term", viewId: "main" });
    expect(r.from.layout.dock).toBeUndefined();
    expect(r.from.focus).toBe("c0");
    const busy = room("rm_b", "Busy", { mode: 1, weights: [1], panes: [{ col: 0, appId: "agent", viewId: "main" }], dock: { size: 180, span: "first", appId: "browser", viewId: "main" } });
    const r2 = movePane(docked, "dock", busy, 1);
    if (!r2.ok) throw new Error(r2.reason);
    expect(r2.toKey).toBe("c1");
    expect(r2.to.layout.dock?.appId).toBe("browser");
  });

  it("refuses to empty a room, to overfill one, a missing pane and a move into the same room", () => {
    const last = movePane(run(), "c0", write(), 1);
    expect(last.ok).toBe(false);
    if (!last.ok) expect(last.reason).toMatch(/at least one pane/);
    const full = room("rm_f", "Full", { mode: 3, weights: [1, 1, 1], panes: [0, 1, 2].map((col) => ({ col, appId: "notes", viewId: "main" })) });
    const over = movePane(write(), "c0", full, 1);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toMatch(/Full already has 3 panes/);
    // A narrower cap (the screen of a two-column window) refuses a third column.
    expect(movePane(write(), "c0", room("rm_2", "Two", { mode: 2, weights: [1, 1], panes: [0, 1].map((col) => ({ col, appId: "agent", viewId: "main" })) }), 1, 2).ok).toBe(false);
    expect(movePane(write(), "c2", run(), 1).ok).toBe(false);
    expect(movePane(write(), "dock", run(), 1).ok).toBe(false);
    expect(movePane(write(), "c0", write(), 1).ok).toBe(false);
  });

  it("puts the two rooms back as they were for Undo, leaving the rest and any room deleted since", () => {
    const w = write(); const r0 = run();
    const r = movePane(w, "c1", r0, 9);
    if (!r.ok) throw new Error(r.reason);
    const other = room("rm_o", "Other", { panes: [{ col: 0, appId: "agent", viewId: "main" }] });
    expect(restoreRooms([r.from, other, r.to], [w, r0])).toEqual([w, other, r0]);
    expect(restoreRooms([other], [w, r0])).toEqual([other]);
  });
});

describe("pictures and keys", () => {
  const panes = [{ id: "a", x: 0, y: 0, w: 500, h: 400 }, { id: "b", x: 500, y: 0, w: 500, h: 400 }];

  it("gives each page's picture to the pane it covers, the larger one when two fall on a pane", () => {
    expect(picturesForPanes([
      { id: "p1", x: 10, y: 40, w: 480, h: 350, src: "data:one" },
      { id: "p2", x: 505, y: 40, w: 100, h: 100, src: "data:small" },
      { id: "p3", x: 505, y: 40, w: 490, h: 350, src: "data:big" },
      { id: "p4", x: 300, y: 0, w: 400, h: 100, src: "data:straddle" }, // half in each: neither pane gets it as its best
      { id: "p5", x: 0, y: 0, w: 0, h: 10, src: "data:empty" },
    ], panes)).toEqual({ a: "data:one", b: "data:big" });
    expect(picturesForPanes([{ id: "x", x: 2000, y: 0, w: 100, h: 100, src: "data:off" }], panes)).toEqual({});
  });

  it("keys a picture by room and pane, and knows which panes can move", () => {
    expect(pictureKey("rm_a", "dock")).toBe("rm_a|dock");
    expect([isDeskKey("c2"), isDeskKey("dock"), isDeskKey("side"), isDeskKey(3)]).toEqual([true, true, false, false]);
  });

  it("moves through a grid of cards with the arrows, Home and End, without wrapping", () => {
    expect(stepCard(0, "ArrowRight", 5, 3)).toBe(1);
    expect(stepCard(4, "ArrowRight", 5, 3)).toBe(4);
    expect(stepCard(0, "ArrowLeft", 5, 3)).toBe(0);
    expect(stepCard(1, "ArrowDown", 5, 3)).toBe(4);
    expect(stepCard(2, "ArrowDown", 5, 3)).toBe(2); // nothing under it
    expect(stepCard(4, "ArrowUp", 5, 3)).toBe(1);
    expect(stepCard(3, "Home", 5, 3)).toBe(0);
    expect(stepCard(0, "End", 5, 3)).toBe(4);
    expect(stepCard(0, "ArrowRight", 0, 3)).toBe(-1);
  });
});
