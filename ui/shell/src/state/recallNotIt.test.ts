// @vitest-environment happy-dom
// Half-remembered, Not it loosens a clue (labs.recall; command.html#recall: "Not it loosens your weakest clue instead of
// starting over"). After "Not it", while things are still left, the sketch offers the one sure clue whose loosening adds
// the most things that do not fit now: a word out of a sure name of several, or a sure clue made a maybe. Maybes are never
// offered, nothing is taken off, and things already fitting or said "Not it" are not counted as new.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import {
  emptySketch, notItLoosening, placeNear, placeThing, setKind, setName, setSketchLevel, sketchKey, sketchLevel, sketchRecall, type Sketch,
} from "./recallSketch";

const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const hoursAgo = (h: number) => NOW - h * 3_600_000;
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const name = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOTES = "dev.mini.notes", FILES = "dev.mini.files", TERM = "dev.mini.term";

function record(ls: { l: ShellLayout; at: number }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}
const fileBeside = (file: string, beside: string, k: number, h: number): { l: ShellLayout; at: number } =>
  ({ l: { mode: 2, items: [pane(`f${k}`, FILES, { path: `/Users/me/${file}` }), pane(`n${k}`, beside, beside === NOTES ? { noteId: `n${k}` } : undefined)] }, at: hoursAgo(h) });

// Five tables, each left of a note.
const R = record([
  fileBeside("budget-q3.csv", NOTES, 1, 6),
  fileBeside("budget-q3-final.csv", NOTES, 2, 5),
  fileBeside("budget-q2.csv", NOTES, 3, 4),
  fileBeside("pricing-q3.csv", NOTES, 4, 3),
  fileBeside("pricing-q3-draft.csv", NOTES, 5, 2),
]);
const keyOf = (s: Sketch, label: string) => {
  const h = sketchRecall(R, s, NOW, { appName: name }).find((x) => x.label === label);
  if (!h) throw new Error(`no ${label}`);
  return h.key;
};
const base = setKind(placeNear(placeThing(emptySketch, 0), 1, NOTES), "table");
const sureName = (words: string[]) => setSketchLevel(setName(base, words), sketchKey.name, "sure");

describe("notItLoosening", () => {
  it("takes out the word of a sure name that adds the most new things, and keeps the rest sure", () => {
    const s = sureName(["budget", "q3"]);
    const hidden = new Set([keyOf(s, "Files, budget-q3.csv")]);
    expect(sketchRecall(R, s, NOW, { appName: name, hidden }).map((h) => h.label)).toEqual(["Files, budget-q3-final.csv"]);
    const l = notItLoosening(R, s, NOW, { appName: name, hidden });
    // Taking out "budget" adds both pricing tables; taking out "q3" adds only budget-q2.
    expect(l).toMatchObject({ key: sketchKey.name, to: "word", word: "budget", back: 2 });
    expect(l?.sketch.name).toEqual(["q3"]);
    expect(sketchLevel(l?.sketch ?? emptySketch, sketchKey.name)).toBe("sure");
  });

  it("does not count a thing said Not it as new", () => {
    const s = sureName(["budget", "q3"]);
    const hidden = new Set([keyOf(s, "Files, budget-q3.csv"), keyOf(sureName(["pricing"]), "Files, pricing-q3.csv")]);
    const l = notItLoosening(R, s, NOW, { appName: name, hidden });
    // Each word now adds one: on a tie, the word typed last.
    expect(l).toMatchObject({ to: "word", word: "q3", back: 1 });
  });

  it("makes a sure name of one word a maybe", () => {
    const s = sureName(["q3"]);
    const hidden = new Set([keyOf(s, "Files, pricing-q3.csv")]);
    const l = notItLoosening(R, s, NOW, { appName: name, hidden });
    expect(l).toMatchObject({ key: sketchKey.name, to: "maybe", back: 1 });
    expect(l?.sketch.name).toEqual(["q3"]);
    expect(sketchRecall(R, l?.sketch ?? emptySketch, NOW, { appName: name, hidden }).map((h) => h.label)).toContain("Files, budget-q2.csv");
  });

  it("makes a sure neighbour a maybe when it is the one that leaves things out", () => {
    const r = record([fileBeside("budget-q3.csv", NOTES, 1, 5), fileBeside("budget-q2.csv", NOTES, 2, 4), fileBeside("budget-q1.csv", TERM, 3, 3)]);
    const s = setSketchLevel(base, sketchKey.near(1), "sure");
    const first = sketchRecall(r, s, NOW, { appName: name });
    expect(first.map((h) => h.label).sort()).toEqual(["Files, budget-q2.csv", "Files, budget-q3.csv"]);
    const hidden = new Set([first[0]?.key ?? ""]);
    const l = notItLoosening(r, s, NOW, { appName: name, hidden });
    expect(l).toMatchObject({ key: sketchKey.near(1), to: "maybe", back: 1 });
  });

  it("offers nothing when every clue is a maybe, or when loosening adds nothing new", () => {
    expect(notItLoosening(R, setName(base, ["budget"]), NOW, { appName: name })).toBeNull();
    // Sure of "budget" when every kept table is a budget: making it a maybe adds none.
    const only = record([fileBeside("budget-q3.csv", NOTES, 1, 5), fileBeside("budget-q2.csv", NOTES, 2, 4)]);
    expect(notItLoosening(only, sureName(["budget"]), NOW, { appName: name })).toBeNull();
  });
});
