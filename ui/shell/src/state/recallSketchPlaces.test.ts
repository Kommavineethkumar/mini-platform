// @vitest-environment happy-dom
// Half-remembered, a kept thing in the sketch (labs.recall; command.html#recall: "the table, Tuesday, next to the Atlas
// notes"): beside the question mark the person can place one thing the record kept (a title, only with "Keep titles too"
// on, or a file or site), not only its app. That very thing fits fully; another view of the same app fits half as a maybe
// and not at all when marked sure; loosening can widen it to any view of its app.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import {
  emptySketch, keptPlace, placeNear, placeThing, setKind, setSketchLevel, sketchClueName, sketchFromQuery, sketchKey, sketchLine, sketchPlaces, sketchRecall,
  weakestSketchClue, widenNear, type Sketch,
} from "./recallSketch";

const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime(); // a Wednesday
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const name = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOTES = "dev.mini.notes";

function record(ls: { l: ShellLayout; at: number; titles?: Record<string, string> }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}`, ...(x.titles ? { title: (i: ViewItem) => x.titles?.[i.id] } : {}) });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Monday: budget.csv left of the Groceries note. Tuesday 3 PM: q3-pricing.csv left of the Atlas launch notes. Today: the
// Atlas notes alone (a lone pane stands beside nothing).
const R = record([
  { l: { mode: 2, items: [pane("u", "dev.mini.files", { path: "/Users/me/budget.csv" }), pane("m", NOTES, { noteId: "n2" })] }, at: day(2, 10), titles: { m: "Groceries" } },
  { l: { mode: 2, items: [pane("t", "dev.mini.files", { path: "/Users/me/q3-pricing.csv" }), pane("n", NOTES, { noteId: "n1" })] }, at: day(1, 15), titles: { n: "Atlas launch notes" } },
  { l: { mode: 1, items: [pane("s", NOTES, { noteId: "n3" })] }, at: day(0, 9), titles: { s: "Solo note" } },
]);
const places = sketchPlaces(R, name, Number.POSITIVE_INFINITY);
const atlas = must(places.find((p) => p.place.label === "“Atlas launch notes”"), "atlas place").place;
const run = (s: Sketch, hidden?: ReadonlySet<string>) => sketchRecall(R, s, NOW, { appName: name, ...(hidden ? { hidden } : {}) });
// The table on the left, the Atlas notes beside it on its right.
const base = setKind(placeNear(placeThing(emptySketch, 0), 1, NOTES, atlas), "table");

describe("sketchPlaces and keptPlace", () => {
  it("offers the kept titles, files and sites that stood beside another pane, never a lone pane's", () => {
    expect(places.map((p) => p.name)).toEqual(["Files, q3-pricing.csv", "Notes, “Atlas launch notes”", "Files, budget.csv", "Notes, “Groceries”"]);
    expect(places.some((p) => p.place.label.includes("Solo"))).toBe(false);
    expect(sketchPlaces(R, name, 2)).toHaveLength(2);
  });

  it("never takes an app id the host stamped as the sender for a file", () => {
    expect(keptPlace({ appId: NOTES, viewId: "main", app: "Notes", params: { intent: "open.note", from: "dev.mini.agent" } })).toBeUndefined();
    expect(keptPlace({ appId: "dev.mini.browser", viewId: "main", app: "Browser", params: { url: "https://atlas.example.com/plan" } })).toEqual({ key: "p:atlas.example.com", label: "atlas.example.com" });
  });
});

describe("a kept thing placed in the sketch", () => {
  it("fits that very thing fully and names it; another note of the same app fits lower and says what it missed", () => {
    const hits = run(base);
    expect(hits.map((h) => h.label)).toEqual(["Files, q3-pricing.csv", "Files, budget.csv"]);
    expect(hits[0]?.reason).toMatch(/^Left of “Atlas launch notes”, Yesterday/);
    expect(hits[0]?.misses).toEqual([]);
    expect(sketchLine(must(hits[1], "second"))).toContain("Missed: Notes, not “Atlas launch notes”");
    expect(must(hits[0], "top").score).toBeGreaterThan(must(hits[1], "second").score);
  });

  it("marked sure, only that thing counts", () => {
    const hits = run(setSketchLevel(base, sketchKey.near(1), "sure"));
    expect(hits.map((h) => h.label)).toEqual(["Files, q3-pricing.csv"]);
    expect(hits[0]?.sure).toEqual(["“Atlas launch notes”"]);
  });

  it("is named by the thing in the How sure row, and placing the same thing again takes it off", () => {
    expect(sketchClueName(base, sketchKey.near(1), (id) => NAMES[id] ?? id)).toBe("“Atlas launch notes”, in the middle");
    expect(placeNear(base, 1, NOTES, atlas).near).toEqual([]);
    // The app alone in that cell is another clue: it replaces the thing.
    expect(placeNear(base, 1, NOTES).near).toEqual([{ cell: 1, appId: NOTES }]);
    expect(widenNear(base, 1).near).toEqual([{ cell: 1, appId: NOTES }]);
    expect(widenNear(widenNear(base, 1), 1)).toEqual(widenNear(base, 1));
  });

  it("when nothing is left, widens the thing to any note of its app before taking a clue off", () => {
    // It was a PDF beside the Atlas notes, and the pricing table was said Not it: nothing fits.
    const s = setKind(base, "pdf");
    const hidden = new Set([must(run(base)[0], "top").key]);
    expect(run(s, hidden)).toEqual([]);
    const l = must(weakestSketchClue(R, s, NOW, { appName: name, hidden }), "loosening");
    expect(l).toMatchObject({ key: sketchKey.near(1), to: "app", back: 1 });
    expect(l.sketch.near).toEqual([{ cell: 1, appId: NOTES }]);
    expect(run(l.sketch, hidden).map((h) => h.label)).toEqual(["Files, budget.csv"]);
  });
});

describe("sketchFromQuery with kept things", () => {
  const apps = [{ id: NOTES, name: "Notes" }, { id: "dev.mini.files", name: "Files" }];
  it("places the kept thing when a word names it and not its app", () => {
    const s = must(sketchFromQuery("the table next to the atlas notes", apps, NOW, [], places), "sketch");
    expect(s.near).toEqual([{ cell: 1, appId: NOTES, place: atlas }]);
    expect(s.kind).toBe("table");
    expect(run(s)[0]?.label).toBe("Files, q3-pricing.csv");
  });

  it("keeps the app when only the app is named, and finds a thing named by its title alone", () => {
    expect(sketchFromQuery("the table next to notes", apps, NOW, [], places)?.near).toEqual([{ cell: 1, appId: NOTES }]);
    expect(sketchFromQuery("the table left of groceries", apps, NOW, [], places)?.near).toEqual([{ cell: 1, appId: NOTES, place: { key: "t:Groceries", label: "“Groceries”" } }]);
    // Without the kept things, a title alone names nothing the sketch can place.
    expect(sketchFromQuery("the table left of groceries", apps, NOW)).toBeNull();
  });
});
