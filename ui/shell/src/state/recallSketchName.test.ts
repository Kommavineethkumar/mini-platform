// @vitest-environment happy-dom
// Half-remembered, words of its name in the sketch (labs.recall; command.html#recall): the person can add words they
// remember from the thing's name ("budget", "q3"). They are read against the view's kept title (only with "Keep titles
// too" on), its kept file name or its site, never page text. A maybe only changes the order; a sure name leaves out a
// view that misses a word. Typed searches seed the words, and a how-sure word marks the name or the kind it stands by.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import { readBesideQuery } from "./recallBeside";
import {
  emptySketch, keptNameFits, loosenSketchClue, nameFit, nameWords, placeNear, placeThing, setKind, setName, setSketchLevel, sketchClueName, sketchFromQuery,
  sketchKey, sketchKeys, sketchLine, sketchRecall, weakestSketchClue, type Sketch,
} from "./recallSketch";

const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser" };
const APPS = Object.entries(NAMES).map(([id, name]) => ({ id, name }));
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const name = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOTES = "dev.mini.notes", FILES = "dev.mini.files";

function record(ls: { l: ShellLayout; at: number; titles?: Record<string, string> }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}`, ...(x.titles ? { title: (i: ViewItem) => x.titles?.[i.id] } : {}) });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Two tables, each left of a note: budget.csv on Monday, q3-pricing.csv on Tuesday; a page from the Agent beside Notes.
const R = record([
  { l: { mode: 2, items: [pane("u", FILES, { path: "/Users/me/budget.csv" }), pane("m", NOTES, { noteId: "n2" })] }, at: day(2, 10) },
  { l: { mode: 2, items: [pane("t", FILES, { path: "/Users/me/q3-pricing.csv" }), pane("n", NOTES, { noteId: "n1" })] }, at: day(1, 15), titles: { n: "Atlas launch notes" } },
  { l: { mode: 2, items: [pane("b", "dev.mini.browser", { url: "https://harbourferries.example/timetable", from: "dev.mini.agent" }), pane("o", NOTES, { noteId: "n3" })] }, at: day(1, 16) },
]);
const run = (s: Sketch) => sketchRecall(R, s, NOW, { appName: name });
const labels = (s: Sketch) => run(s).map((h) => h.label);
// A table on the left, Notes beside it.
const base = setKind(placeNear(placeThing(emptySketch, 0), 1, NOTES), "table");

describe("nameWords and nameFit", () => {
  it("keeps lower-case words of two letters or more, no joining words, each once", () => {
    expect(nameWords("The Budget, budget and Q3 x")).toEqual(["budget", "q3"]);
    expect(nameWords("  ")).toEqual([]);
  });
  it("reads a kept file name, site and title, never a sender's app id or a file's kind", () => {
    const v = (params: Record<string, unknown>, title?: string) => ({ appId: FILES, app: "Files", viewId: "main", params, ...(title ? { title } : {}) }) as never;
    expect(nameFit(v({ path: "/Users/me/q3-pricing.csv" }), ["pricing", "q3"]).missed).toEqual([]);
    expect(nameFit(v({ path: "/Users/me/q3-pricing.csv" }), ["pricng"]).found).toEqual(["pricng"]);
    expect(nameFit(v({ path: "/Users/me/q3-pricing.csv" }), ["table"]).found).toEqual([]);
    expect(nameFit(v({ url: "https://harbourferries.example/timetable", from: "dev.mini.agent" }), ["harbourferries", "agent"])).toMatchObject({ found: ["harbourferries"], missed: ["agent"] });
    expect(nameFit(v({}, "Atlas launch notes"), ["atlas"]).fit).toBe(1);
  });
});

describe("the name clue in sketchRecall", () => {
  it("a maybe name changes the order and says what it missed", () => {
    expect(labels(base).slice(0, 2)).toEqual(["Files, q3-pricing.csv", "Files, budget.csv"]);
    const s = setName(base, ["budget"]);
    expect(sketchKeys(s)).toContain(sketchKey.name);
    const hits = run(s);
    expect(hits.map((h) => h.label).slice(0, 2)).toEqual(["Files, budget.csv", "Files, q3-pricing.csv"]);
    expect(sketchLine(hits[1] ?? { reason: "", sure: [], misses: [] })).toContain("Missed: no “budget” in its name");
  });
  it("a sure name leaves out a view that misses any word, and says so under Sure", () => {
    const s = setSketchLevel(setName(base, ["pricing", "q3"]), sketchKey.name, "sure");
    const hits = run(s);
    expect(hits.map((h) => h.label)).toEqual(["Files, q3-pricing.csv"]);
    expect(hits[0]?.sure).toContain("“pricing q3” in its name");
    expect(run(setSketchLevel(setName(base, ["pricing", "budget"]), sketchKey.name, "sure"))).toEqual([]);
  });
  it("names the clue, and loosening makes it a maybe first, then takes it off", () => {
    const s = setSketchLevel(setName(base, ["pricing", "budget"]), sketchKey.name, "sure");
    expect(sketchClueName(s, sketchKey.name)).toBe("“pricing budget” in its name");
    // A name of one word has no word to spare: it is made a maybe first (several words: recallSketchWord.test.ts).
    const one = setSketchLevel(setName(base, ["invoice"]), sketchKey.name, "sure");
    const l = weakestSketchClue(R, one, NOW, { appName: name });
    expect(l).toMatchObject({ key: sketchKey.name, to: "maybe" });
    expect(loosenSketchClue(setSketchLevel(s, sketchKey.name, "maybe"), sketchKey.name).name).toBeUndefined();
    // Clearing the words drops how sure the name was.
    expect(setName(s, []).sure).toBeUndefined();
  });
});

describe("typed searches seed the name", () => {
  const fits = keptNameFits(R);
  it("reads only words some kept name holds, never a kind or an app", () => {
    expect(fits("budget")).toBe(true);
    expect(fits("harbourferries")).toBe(true);
    expect(fits("agent")).toBe(false);
    expect(fits("quarterly")).toBe(false);
    const s = sketchFromQuery("the budget table next to notes", APPS, NOW, [], [], fits);
    expect(s).toMatchObject({ kind: "table", name: ["budget"] });
    expect(s?.sure).toBeUndefined();
    expect(sketchFromQuery("the quarterly table next to notes", APPS, NOW, [], [], fits)?.name).toBeUndefined();
    expect(sketchFromQuery("the budget table next to notes", APPS, NOW)?.name).toBeUndefined();
  });
  it("a how-sure word marks the name or the kind it stands by", () => {
    expect(sketchFromQuery("definitely the budget table next to notes", APPS, NOW, [], [], fits)?.sure).toEqual([sketchKey.name]);
    expect(sketchFromQuery("the budget definitely table next to notes", APPS, NOW, [], [], fits)?.sure).toEqual([sketchKey.kind]);
    expect(sketchFromQuery("the budget table for sure next to notes", APPS, NOW, [], [], fits)?.sure).toEqual([sketchKey.kind]);
    // Without name words the thing's words are one clue, as before: a mark by any of them marks the kind.
    expect(sketchFromQuery("definitely the budget table next to notes", APPS, NOW)?.sure).toEqual([sketchKey.kind]);
    const read = readBesideQuery("definitely the budget table next to notes", NOW);
    expect(read?.levels.get("thing")).toBe("sure");
    expect(read?.parts).toBeUndefined();
  });
});
