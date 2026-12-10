// @vitest-environment happy-dom
// The sketch (Half-remembered, labs.recall): one thing found by where it stood on the screen, which apps stood around it
// and on which side, what it was and roughly when; sure clues filter, maybes only rank; loosening when nothing is left.
import { describe, expect, it } from "vitest";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import type { ShellLayout } from "./layout";
import {
  emptySketch, kindFit, placeNear, placeThing, setKind, setSketchLevel, setWhen, sketchFromQuery, sketchKey, sketchKeys, sketchLine, sketchRecall,
  weakestSketchClue, whenChip, type Sketch,
} from "./recallSketch";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", "dev.mini.terminal": "Terminal" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime(); // a Wednesday
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const view = (id: string, appId: string, slot: "pane" | "dock" = "pane", params?: Record<string, unknown>) => ({ id, appId, viewId: "main", slot, ...(params ? { params } : {}) });
const name = (id: string, recorded: string) => NAMES[id] ?? recorded;

function record(...ls: { l: ShellLayout; at: number }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Monday 9 AM: a web page, the Terminal, Notes. Tuesday 3 PM: a PDF left of Notes. Today 10 AM: Notes left of a web page,
// with the Terminal in the dock.
const R = record(
  { l: { mode: 3, items: [view("a", "dev.mini.browser", "pane", { url: "https://atlas.example.com/plan" }), view("b", "dev.mini.terminal"), view("c", "dev.mini.notes")] }, at: day(2, 9) },
  { l: { mode: 2, items: [view("p", "dev.mini.reader", "pane", { path: "/Users/me/Downloads/q3-report.pdf" }), view("n", "dev.mini.notes", "pane", { noteId: "n1" })] }, at: day(1, 15) },
  { l: { mode: 2, items: [view("n", "dev.mini.notes", "pane", { noteId: "n2" }), view("w", "dev.mini.browser", "pane", { url: "https://news.example.org/today" }), view("t", "dev.mini.terminal", "dock")] }, at: day(0, 10) },
);
const NOTES = "dev.mini.notes";
const run = (s: Sketch) => sketchRecall(R, s, NOW, { appName: name });

describe("sketchRecall", () => {
  it("finds nothing until the sketch says something besides where the thing stood", () => {
    expect(run(emptySketch)).toEqual([]);
    expect(run(placeThing(emptySketch, 2))).toEqual([]);
  });

  it("finds the PDF drawn left of Notes and says why", () => {
    const s = setKind(placeNear(emptySketch, 1, NOTES), "pdf");
    const [top] = run(s);
    expect(top?.label).toBe("Reader, q3-report.pdf");
    expect(top?.index).toBe(0);
    expect(top?.reason).toMatch(/^Left of Notes, Yesterday/);
    expect(top?.misses).toEqual([]);
  });

  it("finds a web page drawn right of Notes, and the Terminal drawn in the dock under Notes", () => {
    const page = run(setKind(placeNear(placeThing(emptySketch, 1), 0, NOTES), "page"));
    expect(page[0]?.label).toBe("Browser, news.example.org");
    const dock = run(placeNear(placeThing(emptySketch, 3), 0, NOTES));
    expect(dock[0]?.label).toBe("Terminal");
    expect(dock[0]?.reason).toMatch(/^Under Notes/);
  });

  it("keeps a maybe neighbour on the wrong side, lower and named; a sure one leaves it out", () => {
    // The PDF drawn right of Notes: it really stood left of Notes.
    const s = setKind(placeNear(placeThing(emptySketch, 1), 0, NOTES), "pdf");
    const pdf = run(s).find((h) => h.label === "Reader, q3-report.pdf");
    expect(pdf?.misses).toContain("left of Notes, not right");
    expect(sketchLine(must(pdf, "pdf"))).toContain("Missed: left of Notes, not right");
    const sure = setSketchLevel(s, sketchKey.near(0), "sure");
    expect(run(sure).some((h) => h.label === "Reader, q3-report.pdf")).toBe(false);
  });

  it("a sure time leaves out what stood outside it; a maybe only ranks", () => {
    const s = setWhen(placeNear(emptySketch, 1, NOTES), whenChip("today", "Today", NOW));
    expect(run(s).map((h) => h.label)).toContain("Reader, q3-report.pdf");
    const sure = setSketchLevel(s, sketchKey.when, "sure");
    const labels = run(sure).map((h) => h.label);
    expect(labels).not.toContain("Reader, q3-report.pdf");
    expect(run(sure)[0]?.sure).toContain("today");
  });

  it("hides what was said Not it, and loosens the clue that brings the most back", () => {
    const s = setSketchLevel(setKind(placeNear(emptySketch, 1, NOTES), "pdf"), sketchKey.kind, "sure");
    const all = run(s);
    const hidden = new Set(all.map((h) => h.key));
    expect(sketchRecall(R, s, NOW, { appName: name, hidden })).toEqual([]);
    // Made a maybe, "a PDF" still leaves nothing above the bar here, so taking it off is offered.
    const loose = weakestSketchClue(R, s, NOW, { appName: name, hidden });
    expect(loose).toMatchObject({ key: sketchKey.kind, to: "drop" });
    expect(must(loose, "loosen").back).toBeGreaterThan(0);
    expect(sketchKeys(must(loose, "loosen").sketch)).not.toContain(sketchKey.kind);
  });

  it("offers to make a sure clue a maybe when that is enough", () => {
    // Sure it was today: nothing drawn left of Notes stood today. As a maybe, yesterday's PDF comes back.
    const s = setSketchLevel(setWhen(setKind(placeNear(emptySketch, 1, NOTES), "pdf"), whenChip("today", "Today", NOW)), sketchKey.when, "sure");
    expect(run(s)).toEqual([]);
    const loose = weakestSketchClue(R, s, NOW, { appName: name });
    expect(loose).toMatchObject({ key: sketchKey.when, to: "maybe" });
    expect(run(must(loose, "loosen").sketch)[0]?.label).toBe("Reader, q3-report.pdf");
    expect(run(must(loose, "loosen").sketch)[0]?.misses).toContain("close to today");
  });

  it("an app placed in the thing's own cell is refused; placing it again takes it off", () => {
    expect(placeNear(emptySketch, 0, NOTES)).toBe(emptySketch);
    const one = placeNear(emptySketch, 1, NOTES);
    expect(placeNear(one, 1, NOTES).near).toEqual([]);
    // Moving the thing onto an app's cell takes the app off, and its level with it.
    const sure = setSketchLevel(one, sketchKey.near(1), "sure");
    expect(placeThing(sure, 1)).toEqual({ thing: 1, near: [] });
  });
});

describe("kindFit", () => {
  it("reads a web page by its site and a file by its path", () => {
    expect(kindFit({ appId: "dev.mini.reader", viewId: "main", app: "Reader", params: { url: "https://a.example.com/x" } }, "page")).toBe(1);
    expect(kindFit({ appId: "dev.mini.reader", viewId: "main", app: "Reader", params: { path: "/tmp/a.txt" } }, "file")).toBe(1);
    expect(kindFit({ appId: "dev.mini.notes", viewId: "main", app: "Notes" }, "note")).toBe(1);
    expect(kindFit({ appId: "dev.mini.notes", viewId: "main", app: "Notes" }, "pdf")).toBe(0);
  });
});

describe("sketchFromQuery", () => {
  const apps = [{ id: NOTES, name: "Notes" }, { id: "dev.mini.terminal", name: "Terminal" }];
  it("draws a typed beside clue: the thing, the neighbour on its side, what it was and when", () => {
    const s = sketchFromQuery("I think the pdf left of notes yesterday", apps, NOW);
    expect(s).toMatchObject({ thing: 0, near: [{ cell: 1, appId: NOTES }], kind: "pdf" });
    expect(s?.when?.label).toMatch(/yesterday/i);
    expect(s?.sure).toBeUndefined();
    expect(sketchFromQuery("the page under the termnal", apps, NOW)).toMatchObject({ thing: 3, near: [{ cell: 0, appId: "dev.mini.terminal" }], kind: "page" });
    expect(sketchFromQuery("the page right of notes", apps, NOW)).toMatchObject({ thing: 1, near: [{ cell: 0, appId: NOTES }] });
  });
  it("is null without a relation or a neighbour Mini has seen", () => {
    expect(sketchFromQuery("notes yesterday", apps, NOW)).toBeNull();
    expect(sketchFromQuery("the pdf left of calendar", apps, NOW)).toBeNull();
  });
});
