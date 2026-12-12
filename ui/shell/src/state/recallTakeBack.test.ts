// @vitest-environment happy-dom
// Half-remembered, take back a Not it (labs.recall; command.html#recall: "a wrong guess teaches Mini which clue to relax").
// A mark set or taken off on the person's press changes only this device's marks: a layout or a thing taken back ranks as
// before, Undo sets the earlier mark back, a mark is never set for something the record no longer holds, and with the lab
// off nothing is read or written.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { NOT_IT_KEY, RECALL_KEY, captureRecall, emptyRecall, noteRecall, rankRecall, type RecallRecord } from "./layoutRecall";
import {
  __resetRecallForTests, layoutNotItMark, noteNotIt, noteThingNotIt, notItMarks, recallRecord, setLayoutNotItMark, setThingNotItMark, thingNotItMark, thingNotItMarks,
} from "./layoutRecallStore";
import { labRecall } from "./labs";
import { besideRecall } from "./recallBeside";
import { sketchThingKey } from "./recallSketch";
import { isTakeBackKey, takenBackLine, undoHint, undoLabel, undoLine, withNotItMark } from "./recallTakeBack";
import { THING_NOT_IT_KEY, thingPrintOfKey } from "./recallThingNotIt";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes" };
const appName = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv"];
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
const keyOf = (r: RecallRecord, file: string) => sketchThingKey(must(besideRecall(r, Q, NOW, { appName, limit: 10 }).find((h) => h.label.includes(file))).view);

describe("take back a Not it, the pure part", () => {
  it("sets a mark, takes it off, and returns the same marks when nothing changes", () => {
    const m = { a: { n: 1, at: 1 } };
    expect(withNotItMark(m, "a", undefined)).toEqual({});
    expect(withNotItMark(m, "b", undefined)).toBe(m);
    expect(withNotItMark(m, "a", { n: 1, at: 1 })).toBe(m);
    expect(withNotItMark(m, "a", { n: 2, at: 5 })).toEqual({ a: { n: 2, at: 5 } });
    expect(withNotItMark({}, "b", { n: 1, at: 3 })).toEqual({ b: { n: 1, at: 3 } });
    expect(m).toEqual({ a: { n: 1, at: 1 } });
  });

  it("says what it did in plain words, and T alone is the key", () => {
    expect(takenBackLine("Files, budget-q3.csv")).toBe("Took back your Not it on Files, budget-q3.csv. It ranks as before.");
    expect(undoLine({ name: "Notes", said: "noted" })).toBe("Undid Not it on Notes. It shows here again.");
    expect(undoLine({ name: "Notes", said: "taken back" })).toBe("Your Not it on Notes stands again.");
    expect(undoLabel({ name: "Notes", said: "taken back" })).toBe("Undo take back: Notes");
    expect(undoHint({ said: "noted" })).toBe("Pressed it by mistake? Undo shows it again.");
    expect(undoHint({ said: "taken back" })).toBe("Undo puts your Not it back.");
    expect(isTakeBackKey({ key: "t", metaKey: false, ctrlKey: false, altKey: false })).toBe(true);
    expect(isTakeBackKey({ key: "t", metaKey: true, ctrlKey: false, altKey: false })).toBe(false);
    expect(isTakeBackKey({ key: "Delete", metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
  });
});

describe("take back a Not it, kept on this device", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(record()));
    labRecall.value = true;
  });
  afterEach(() => { labRecall.value = false; localStorage.clear(); __resetRecallForTests(); });

  it("a layout taken back ranks as before, and Undo puts its mark back", () => {
    const r = recallRecord(NOW);
    const clues = { apps: ["dev.mini.files"] };
    const plain = rankRecall(r, clues, NOW, { appName, limit: 10 });
    const top = must(plain[0]);
    noteNotIt(top.entry.sig, NOW);
    noteNotIt(top.entry.sig, NOW + 1);
    const mark = must(layoutNotItMark(top.entry.sig, NOW));
    expect(mark.n).toBe(2);
    const lowered = must(rankRecall(r, clues, NOW, { appName, limit: 10, notIt: notItMarks(NOW) }).find((x) => x.entry.sig === top.entry.sig));
    expect(lowered.notIt).toBe(2);
    expect(lowered.fit).toBeLessThan(top.fit);

    setLayoutNotItMark(top.entry.sig, undefined, NOW);
    expect(layoutNotItMark(top.entry.sig, NOW)).toBeUndefined();
    expect(localStorage.getItem(NOT_IT_KEY)).toBeNull();
    const again = rankRecall(r, clues, NOW, { appName, limit: 10, notIt: notItMarks(NOW) });
    expect(again.map((x) => x.entry.sig)).toEqual(plain.map((x) => x.entry.sig));
    expect(again[0]?.notIt).toBe(0);
    expect(again[0]?.fit).toBe(top.fit);

    setLayoutNotItMark(top.entry.sig, mark, NOW);
    expect(JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}")).toEqual({ [top.entry.sig]: { n: 2, at: NOW + 1 } });
    // Read afresh (another window, a reload): the mark is there.
    __resetRecallForTests();
    labRecall.value = true;
    expect(layoutNotItMark(top.entry.sig, NOW)?.n).toBe(2);
  });

  it("a thing taken back ranks as before, and Undo puts its mark back by fingerprint only", () => {
    const r = recallRecord(NOW);
    const key = keyOf(r, "budget-q3-final.csv");
    const plain = besideRecall(r, Q, NOW, { appName, limit: 10 }).map((h) => h.label);
    noteThingNotIt(key, NOW);
    const mark = must(thingNotItMark(key, NOW));
    setThingNotItMark(key, undefined, NOW);
    expect(thingNotItMarks(NOW)).toEqual({});
    expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
    expect(besideRecall(r, Q, NOW, { appName, limit: 10, notIt: thingNotItMarks(NOW) }).map((h) => h.label)).toEqual(plain);
    setThingNotItMark(key, mark, NOW);
    expect(thingNotItMarks(NOW)).toEqual({ [thingPrintOfKey(key)]: mark });
    expect(localStorage.getItem(THING_NOT_IT_KEY)).not.toContain("budget");
  });

  it("never sets a mark for something the record no longer holds", () => {
    setLayoutNotItMark("not-a-kept-layout", { n: 1, at: NOW }, NOW);
    expect(notItMarks(NOW)).toEqual({});
    setThingNotItMark("dev.mini.files/main/{\"path\":\"/nowhere.csv\"}", { n: 1, at: NOW }, NOW);
    expect(thingNotItMarks(NOW)).toEqual({});
  });

  it("reads and writes nothing with the lab off", () => {
    const r = recallRecord(NOW);
    const sig = must(r.entries[0]).sig;
    noteNotIt(sig, NOW);
    labRecall.value = false;
    expect(layoutNotItMark(sig, NOW)).toBeUndefined();
    setLayoutNotItMark(sig, undefined, NOW);
    setThingNotItMark(keyOf(r, "budget-q2.csv"), { n: 1, at: NOW }, NOW);
    expect(JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}")[sig]?.n).toBe(1);
    expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
  });
});
