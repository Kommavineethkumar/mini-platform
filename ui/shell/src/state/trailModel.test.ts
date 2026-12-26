// Back and Forward's trail (trailModel.ts) and a stop of it as an arrangement (trailLayout.ts).
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { layoutForStop } from "./trailLayout";
import { emptyTrail, nextStop, placesBeen, stopWords, TRAIL_MAX, visit, type Stop, type StopPane, type Trail } from "./trailModel";

const pane = (appId: string, o: Partial<StopPane> = {}): StopPane => ({ appId, viewId: "main", item: `i-${appId}`, row: null, app: appId, title: "", ...o });
const at = (...panes: (string | StopPane)[]): Stop => ({ panes: panes.map((p) => (typeof p === "string" ? pane(p) : p)), front: 0, shares: panes.map(() => 1 / panes.length), at: 1 });
const walk = (...stops: Stop[]): Trail => stops.reduce(visit, emptyTrail);
const apps = (t: Trail) => t.stops.map((s) => s.panes.map((p) => p.appId).join("+"));
const all = () => true;

describe("the trail", () => {
  it("has a stop for each place, and none for staying", () => {
    expect(apps(walk(at("notes"), at("notes"), at("board"), at("notes", "board")))).toEqual(["notes", "board", "notes+board"]);
  });
  it("counts another item of the same app as another place, but not the first one it names", () => {
    const t = walk(at("notes"), at(pane("notes", { row: "a" })), at(pane("notes", { row: "b" })));
    expect(t.stops.map((s) => s.panes[0]?.row)).toEqual(["a", "b"]);
  });
  it("drops what was ahead when the person goes somewhere new", () => {
    const t = walk(at("a"), at("b"), at("c"));
    expect(apps(visit({ ...t, i: 0 }, at("d")))).toEqual(["a", "d"]);
  });
  it("keeps the newest stops", () => {
    const t = walk(...Array.from({ length: TRAIL_MAX + 5 }, (_, k) => at(`app${k}`)));
    expect(t.stops).toHaveLength(TRAIL_MAX);
    expect(apps(t)[0]).toBe("app5");
  });
  it("passes over a stop whose app is gone, and one that looks like this one", () => {
    const t = walk(at("a"), at("gone"), at("a"));
    expect(nextStop(t, -1, (s) => s.panes[0]?.appId !== "gone")).toBeNull();
    expect(nextStop(t, -1, all)).toBe(1);
    expect(nextStop(t, 1, all)).toBeNull();
  });
  it("lists the places once each, the newest first, without this one", () => {
    expect(placesBeen(walk(at("a"), at("b"), at("a"), at("c")), all, 9).map((p) => p.stop.panes[0]?.appId)).toEqual(["a", "b"]);
  });
  it("says a place in words", () => {
    expect(stopWords(at(pane("n", { app: "Notes", title: "Launch plan" })))).toBe("Launch plan, Notes");
    expect(stopWords(at(pane("n", { app: "Notes" }), pane("b", { app: "Board" })))).toBe("Notes and Board");
  });
});

describe("a stop as an arrangement", () => {
  const item = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
  const now: ShellLayout = { mode: 1, items: [item("x", "chat"), item("d", "terminal", "dock")] };
  const env = { maxCols: 3, available: () => true, hidden: () => undefined };

  it("brings back a view that waits hidden, with the widths it had, and leaves the dock", () => {
    const r = layoutForStop(now, { ...at("notes", "board"), shares: [0.7, 0.3], front: 1 }, { ...env, hidden: (p) => (p.appId === "notes" ? "kept" : undefined) });
    expect(r.layout.mode).toBe(2);
    expect(r.layout.items.map((i) => [i.appId, i.size])).toEqual([["notes", 1.4], ["board", 0.6], ["terminal", undefined]]);
    expect(r.layout.items[0]?.id).toBe("kept");
    expect(r.focus).toBe(r.layout.items[1]?.id);
    expect(r.closed.map((i) => i.appId)).toEqual(["chat"]);
  });
  it("moves an open view and never opens it twice", () => {
    const r = layoutForStop(now, at("notes", "chat"), env);
    expect(r.layout.items.filter((i) => i.appId === "chat").map((i) => i.id)).toEqual(["x"]);
    expect(r.closed).toEqual([]);
  });
  it("keeps the pane that had the keyboard when the window has room for one", () => {
    const r = layoutForStop(now, { ...at("notes", "board"), front: 1 }, { ...env, maxCols: 1 });
    expect(r.layout.items.filter((i) => i.slot === "pane").map((i) => i.appId)).toEqual(["board"]);
  });
  it("changes nothing when no app of it is left", () => {
    expect(layoutForStop(now, at("notes"), { ...env, available: () => false }).layout).toBe(now);
  });
});
