// @vitest-environment happy-dom
// Half-remembered, loosening a name one word at a time (labs.recall; command.html#recall: "a wrong guess teaches Mini which
// clue to relax"). When a sure name of several words leaves nothing, the sketch offers to take out only the one word whose
// taking out brings the most back, and the words left stay as sure as they were. Only after that does the whole name
// become a maybe, and only then is it taken off. Nothing is loosened without the person's press (frame/RecallSketch.tsx).
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import {
  dropNameWord, emptySketch, nameWordLoosening, placeNear, placeThing, setKind, setName, setSketchLevel, sketchKey, sketchLevel, sketchRecall, weakestSketchClue, type Sketch,
} from "./recallSketch";

const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const hoursAgo = (h: number) => NOW - h * 3_600_000;
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const name = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOTES = "dev.mini.notes", FILES = "dev.mini.files";

function record(ls: { l: ShellLayout; at: number }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Three tables, each left of a note: budget-q3.csv, budget-q2.csv and pricing-q3.csv.
const R = record([
  { l: { mode: 2, items: [pane("a", FILES, { path: "/Users/me/budget-q3.csv" }), pane("m", NOTES, { noteId: "n1" })] }, at: hoursAgo(5) },
  { l: { mode: 2, items: [pane("b", FILES, { path: "/Users/me/budget-q2.csv" }), pane("n", NOTES, { noteId: "n2" })] }, at: hoursAgo(4) },
  { l: { mode: 2, items: [pane("c", FILES, { path: "/Users/me/pricing-q3.csv" }), pane("o", NOTES, { noteId: "n3" })] }, at: hoursAgo(3) },
]);
const labels = (s: Sketch, hidden?: ReadonlySet<string>) => sketchRecall(R, s, NOW, { appName: name, ...(hidden ? { hidden } : {}) }).map((h) => h.label);
const base = setKind(placeNear(placeThing(emptySketch, 0), 1, NOTES), "table");
const sureName = (words: string[]) => setSketchLevel(setName(base, words), sketchKey.name, "sure");

describe("dropNameWord", () => {
  it("takes one word out and keeps how sure the name was", () => {
    const s = dropNameWord(sureName(["budget", "q4"]), "q4");
    expect(s.name).toEqual(["budget"]);
    expect(sketchLevel(s, sketchKey.name)).toBe("sure");
    // The last word out takes the clue off, with its level.
    const none = dropNameWord(s, "budget");
    expect(none.name).toBeUndefined();
    expect(none.sure).toBeUndefined();
  });
});

describe("loosening a sure name one word at a time", () => {
  it("offers the one misremembered word, and the words left still leave out what misses them", () => {
    const s = sureName(["budget", "q4"]);
    expect(labels(s)).toEqual([]);
    const l = weakestSketchClue(R, s, NOW, { appName: name });
    expect(l).toMatchObject({ key: sketchKey.name, to: "word", word: "q4", back: 2 });
    expect(l?.sketch.name).toEqual(["budget"]);
    expect(sketchLevel(l?.sketch ?? emptySketch, sketchKey.name)).toBe("sure");
    // Still sure of "budget": the pricing table stays out.
    expect(labels(l?.sketch ?? emptySketch).sort()).toEqual(["Files, budget-q2.csv", "Files, budget-q3.csv"]);
  });

  it("takes out the word whose taking out brings the most back", () => {
    // "budget" is in two names, "pricing" in one: taking out "pricing" brings both budget tables back.
    expect(nameWordLoosening(R, sureName(["budget", "pricing"]), NOW, { appName: name })).toMatchObject({ word: "pricing", back: 2 });
    // Of three words, only taking out "q2" leaves words one name holds together ("pricing q3").
    expect(nameWordLoosening(R, sureName(["pricing", "q3", "q2"]), NOW, { appName: name })).toMatchObject({ word: "q2", back: 1 });
  });

  it("when no one word brings anything back, the whole name is made a maybe, then taken off", () => {
    const s = sureName(["invoice", "march"]);
    const l = weakestSketchClue(R, s, NOW, { appName: name });
    expect(l).toMatchObject({ key: sketchKey.name, to: "maybe" });
    expect(l?.word).toBeUndefined();
    expect(l?.sketch.name).toEqual(["invoice", "march"]);
  });

  it("a name of one word has no word to spare", () => {
    expect(nameWordLoosening(R, sureName(["invoice"]), NOW, { appName: name })).toBeNull();
    expect(weakestSketchClue(R, sureName(["invoice"]), NOW, { appName: name })).toMatchObject({ to: "maybe" });
  });

  it("on a tie, the word typed last goes", () => {
    const tie = record([
      { l: { mode: 2, items: [pane("a", FILES, { path: "/Users/me/alpha.csv" }), pane("m", NOTES, { noteId: "n1" })] }, at: hoursAgo(5) },
      { l: { mode: 2, items: [pane("b", FILES, { path: "/Users/me/beta.csv" }), pane("n", NOTES, { noteId: "n2" })] }, at: hoursAgo(4) },
    ]);
    expect(nameWordLoosening(tie, sureName(["alpha", "beta"]), NOW, { appName: name })).toMatchObject({ word: "beta", back: 1 });
  });

  it("a sure clue made a maybe still comes before a word when it brings more back", () => {
    // Sure of Notes on the right and of "budget q4": making Notes a maybe brings nothing back (the name still rules all
    // out), so the word goes.
    const s = setSketchLevel(sureName(["budget", "q4"]), sketchKey.near(1), "sure");
    expect(weakestSketchClue(R, s, NOW, { appName: name })).toMatchObject({ key: sketchKey.name, to: "word", word: "q4" });
  });

  it("brings back nothing the person said Not it to", () => {
    const hidden = new Set(sketchRecall(R, setName(base, ["budget"]), NOW, { appName: name }).map((h) => h.key));
    expect(nameWordLoosening(R, sureName(["budget", "q4"]), NOW, { appName: name, hidden })).toBeNull();
  });
});
