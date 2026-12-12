// @vitest-environment happy-dom
// Half-remembered, Not it on a thing remembered between searches (labs.recall; command.html#recall: "a wrong guess teaches
// Mini which clue to relax"). A thing said Not it keeps a mark on this device by its fingerprint, never its name; each mark
// lowers its fit and never leaves it out; marks for things the record no longer holds are dropped; a Forget drops the mark
// with the thing and Undo puts it back; Forget layout history clears them; with the lab off nothing is read or kept.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { NOT_IT_FACTOR, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import {
  __resetRecallForTests, forgetLayoutHistory, forgetRecalledLayout, forgetRecalledThing, noteThingNotIt, recallRecord, thingNotItMarks,
  unforgetRecalledLayout, unforgetRecalledThing,
} from "./layoutRecallStore";
import { labRecall } from "./labs";
import { besideRecall } from "./recallBeside";
import { seedSketch, sketchRecall, sketchThingKey } from "./recallSketch";
import {
  THING_NOT_IT_KEY, keepThingMarksIn, parseThingNotIt, thingNotItCount, thingPrint, thingPrintOfKey, thingPrintsIn,
} from "./recallThingNotIt";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes" };
const appName = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
// Five tables, each left of a note.
const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"];
function record(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  FILES.forEach((file, k) => {
    const at = NOW - (6 - k) * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
    const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }));
    r = noteRecall(r, e, at);
  });
  return r;
}
const Q = "the budget table left of notes";
const typed = (r: RecallRecord, notIt = {}) => besideRecall(r, Q, NOW, { appName, limit: 10, notIt });
const keyOf = (r: RecallRecord, file: string) => sketchThingKey(must(typed(r).find((h) => h.label.includes(file))).view);
const stored = () => localStorage.getItem(THING_NOT_IT_KEY);

describe("Not it on a thing, the pure part", () => {
  it("keys a mark by a short fingerprint of the thing, the same for the sketch and the typed rows", () => {
    const r = record();
    const key = keyOf(r, "budget-q3.csv");
    expect(thingPrintOfKey(key)).toMatch(/^[0-9a-f]{8}$/);
    expect(thingPrintOfKey(key)).toBe(thingPrintOfKey(key));
    expect(thingPrintOfKey(keyOf(r, "budget-q2.csv"))).not.toBe(thingPrintOfKey(key));
    const s = must(seedSketch(r, Q, NOW, appName));
    const hit = must(sketchRecall(r, s, NOW, { appName, limit: 10 }).find((h) => h.label.includes("budget-q3.csv")));
    expect(thingPrint(hit.view)).toBe(thingPrintOfKey(key));
    expect(thingPrintsIn(r).has(thingPrintOfKey(key))).toBe(true);
  });

  it("lowers a marked thing's fit on the typed rows and in the sketch, and never leaves it out", () => {
    const r = record();
    const before = typed(r);
    const top = must(before[0]);
    const key = sketchThingKey(top.view);
    const marks = { [thingPrintOfKey(key)]: { n: 1, at: NOW } };
    const after = typed(r, marks);
    expect(after.map((h) => h.label).sort()).toEqual(before.map((h) => h.label).sort());
    const again = must(after.find((h) => h.label === top.label));
    expect(again.notIt).toBe(1);
    expect(again.score).toBeCloseTo(top.score * NOT_IT_FACTOR);
    expect(after[0]?.label).not.toBe(top.label);
    expect(after.filter((h) => h.notIt)).toHaveLength(1);

    const s = must(seedSketch(r, Q, NOW, appName));
    const plain = sketchRecall(r, s, NOW, { appName, limit: 10 });
    const first = must(plain[0]);
    const lowered = sketchRecall(r, s, NOW, { appName, limit: 10, notIt: { [thingPrintOfKey(first.key)]: { n: 2, at: NOW } } });
    expect(lowered.map((h) => h.key).sort()).toEqual(plain.map((h) => h.key).sort());
    const firstAgain = must(lowered.find((h) => h.key === first.key));
    expect(firstAgain.notIt).toBe(2);
    expect(firstAgain.score).toBeCloseTo(first.score * NOT_IT_FACTOR ** 2);
    expect(thingNotItCount({ [thingPrintOfKey(first.key)]: { n: 2, at: NOW } }, first.key)).toBe(2);
  });

  it("reads stored marks defensively: only fingerprints, only for things the record holds", () => {
    const r = record();
    const p = thingPrintOfKey(keyOf(r, "budget-q3.csv"));
    const raw = { [p]: { n: 40, at: 1 }, "/Users/me/budget-q3.csv": { n: 1, at: 1 }, deadbeef: { n: 1, at: 1 }, [thingPrintOfKey("x")]: "no" };
    expect(parseThingNotIt(raw, r)).toEqual({ [p]: { n: 10, at: 1 } });
    expect(parseThingNotIt(null, r)).toEqual({});
    expect(parseThingNotIt([p], r)).toEqual({});
    const m = { [p]: { n: 1, at: 1 } };
    expect(keepThingMarksIn(m, r)).toBe(m);
    expect(keepThingMarksIn(m, emptyRecall)).toEqual({});
  });
});

describe("Not it on a thing, kept on this device", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(record()));
    labRecall.value = true;
  });
  afterEach(() => { labRecall.value = false; localStorage.clear(); __resetRecallForTests(); });

  it("keeps a fingerprint, never the name, and a second Not it counts twice", () => {
    const r = recallRecord(NOW);
    const key = keyOf(r, "budget-q3.csv");
    noteThingNotIt(key, NOW);
    noteThingNotIt(key, NOW + 1);
    const p = thingPrintOfKey(key);
    expect(thingNotItMarks(NOW)).toEqual({ [p]: { n: 2, at: NOW + 1 } });
    expect(stored()).not.toContain("budget");
    expect(JSON.parse(stored() ?? "{}")).toEqual({ [p]: { n: 2, at: NOW + 1 } });
    // Read afresh (another window, a reload): the mark is still there.
    __resetRecallForTests();
    labRecall.value = true;
    expect(thingNotItMarks(NOW)[p]?.n).toBe(2);
  });

  it("keeps nothing and reads nothing with the lab off, and nothing for a thing the record does not hold", () => {
    labRecall.value = false;
    noteThingNotIt(keyOf(record(), "budget-q3.csv"), NOW);
    expect(stored()).toBeNull();
    expect(thingNotItMarks(NOW)).toEqual({});
    labRecall.value = true;
    noteThingNotIt("dev.mini.files/main/{\"path\":\"/nowhere.csv\"}", NOW);
    expect(thingNotItMarks(NOW)).toEqual({});
  });

  it("Forget this thing drops its mark, and Undo puts the mark back", () => {
    const r = recallRecord(NOW);
    const key = keyOf(r, "budget-q3.csv");
    noteThingNotIt(key, NOW);
    const e = must(r.entries.find((x) => x.id === "rc0"));
    const f = must(forgetRecalledThing(e.id, 0, NOW));
    expect(thingNotItMarks(NOW)).toEqual({});
    expect(stored()).toBeNull();
    expect(unforgetRecalledThing(f, NOW)).toBe(true);
    expect(thingNotItMarks(NOW)[thingPrintOfKey(key)]?.n).toBe(1);
  });

  it("forgetting the last layout that held the thing drops its mark too, and Undo puts it back", () => {
    const r = recallRecord(NOW);
    const key = keyOf(r, "budget-q2.csv");
    noteThingNotIt(key, NOW);
    const e = must(r.entries.find((x) => x.id === "rc2"));
    const f = must(forgetRecalledLayout(e.sig, NOW));
    expect(thingNotItMarks(NOW)).toEqual({});
    expect(unforgetRecalledLayout(f, NOW)).toBe(true);
    expect(thingNotItMarks(NOW)[thingPrintOfKey(key)]?.n).toBe(1);
  });

  it("Forget layout history clears every mark on things", () => {
    noteThingNotIt(keyOf(recallRecord(NOW), "budget-q3.csv"), NOW);
    expect(stored()).not.toBeNull();
    forgetLayoutHistory();
    expect(stored()).toBeNull();
    expect(thingNotItMarks(NOW)).toEqual({});
  });
});
