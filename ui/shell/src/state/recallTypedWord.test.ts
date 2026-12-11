// @vitest-environment happy-dom
// Half-remembered, the palette's loosen row naming the word (labs.recall; command.html#recall: "a wrong guess teaches Mini
// which clue to relax"). A typed search with a sure name of several words that leaves nothing gets the one word the sketch
// will offer to take out, worked out from the very sketch the search starts, so the row and the sketch never disagree.
// Nothing is loosened here; this only names the word.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import { emptySketch, seedSketch, sketchFromQuery, sketchKey, sketchLevel, sketchSeedChoices, typedWordLoosening, weakestSketchClue } from "./recallSketch";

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

describe("seedSketch", () => {
  it("starts the same sketch the sketch itself starts from the typed words", () => {
    const q = "definitely the budget pricing table left of notes";
    const c = sketchSeedChoices(R, name);
    const s = seedSketch(R, q, NOW, name);
    expect(s).toEqual(sketchFromQuery(q, c.apps, NOW, c.senders, c.places, c.nameFits));
    expect(s?.name).toEqual(["budget", "pricing"]);
    expect(s?.kind).toBe("table");
    expect(sketchLevel(s ?? emptySketch, sketchKey.name)).toBe("sure");
  });
});

describe("typedWordLoosening", () => {
  it("names the one word the sketch will offer to take out, with the same count", () => {
    const q = "definitely the budget pricing table left of notes";
    const l = typedWordLoosening(R, q, NOW, { appName: name });
    expect(l).toEqual({ word: "pricing", name: ["budget", "pricing"], back: 2 });
    // The sketch, opened from the same words, offers exactly that.
    const s = seedSketch(R, q, NOW, name);
    expect(weakestSketchClue(R, s ?? emptySketch, NOW, { appName: name })).toMatchObject({ to: "word", word: "pricing", back: 2 });
  });

  it("is null when the name was typed as a maybe", () => {
    expect(typedWordLoosening(R, "I think the budget pricing table left of notes", NOW, { appName: name })).toBeNull();
    expect(typedWordLoosening(R, "the budget pricing table left of notes", NOW, { appName: name })).toBeNull();
  });

  it("is null for a name of one word, or when something already fits", () => {
    expect(typedWordLoosening(R, "definitely the budget table left of notes", NOW, { appName: name })).toBeNull();
    expect(typedWordLoosening(R, "definitely the budget q3 table left of notes", NOW, { appName: name })).toBeNull();
  });

  it("is null when no one word brings anything back, so the row names the clue as before", () => {
    // Nothing is a table right of Notes: taking a word out brings nothing back.
    expect(typedWordLoosening(R, "definitely the budget pricing table right of notes for sure", NOW, { appName: name })).toBeNull();
  });

  it("is null without a record or without a beside clue", () => {
    expect(typedWordLoosening(emptyRecall, "definitely the budget pricing table left of notes", NOW, { appName: name })).toBeNull();
    expect(typedWordLoosening(R, "definitely budget pricing", NOW, { appName: name })).toBeNull();
  });
});
