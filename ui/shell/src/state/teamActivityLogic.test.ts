import { describe, expect, it } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { CoreEntry } from "./coreRooms";
import {
  ACTIVITY_KEEP, ACTIVITY_MAX, MARKS_MAX, MERGE_MS, activityId, activityValue, addDid, agoWords, changedItems, markIn, newsLine, nextEntry, parseActivity,
  parseMarks, parseSlot, putMark, thinned, type ActivityEntry,
} from "./teamActivityLogic";

const APP = "dev.mini.canvas", NOW = 1_000_000_000_000;
const raw = (key: string, who: string, seq: number, over: Record<string, unknown> = {}, stamp: Partial<CoreEntry> = {}): CoreEntry => ({
  id: activityId(APP, key, who), seq, by: who, at: NOW - 1000 + seq, value: { v: 1, app: APP, view: "main", key, title: `The ${key}`, by: who, byName: who.toUpperCase(), ...over }, ...stamp,
});
const entry = (key: string, who: string, seq: number, did: string[] = []): ActivityEntry => parseActivity(raw(key, who, seq, { did })) as ActivityEntry;

describe("reading what a teammate wrote", () => {
  it("takes an entry whole, with the Portal's time, and writes the same back", () => {
    const e = entry("plan", "priya", 3, ["added 3 tasks"]);
    expect(e).toMatchObject({ app: APP, view: "main", key: "plan", title: "The plan", by: { id: "priya", name: "PRIYA" }, at: NOW - 997, did: ["added 3 tasks"], seq: 3 });
    expect(parseActivity({ ...raw("plan", "priya", 3), value: activityValue(e) })).toEqual(e);
  });
  it("refuses what somebody else signed, another item's id, and anything missing", () => {
    // Leo's Mini cannot say what Priya did: the Portal's stamp says it was Leo.
    expect(parseActivity(raw("plan", "priya", 1, {}, { by: "leo" }))).toBeNull();
    expect(parseActivity(raw("plan", "priya", 1, {}, { id: activityId(APP, "other", "priya") }))).toBeNull();
    for (const over of [{ v: 2 }, { app: "core" }, { app: "../x" }, { key: "" }, { title: 4 }, { by: "a b" }, { by: undefined }]) expect(parseActivity(raw("plan", "priya", 1, over))).toBeNull();
    for (const value of [null, "x", [], 4]) expect(parseActivity({ ...raw("plan", "priya", 1), value })).toBeNull();
    // It still has its place, so that it can go when the room is full.
    expect(parseSlot(raw("plan", "priya", 7, { v: 9 }))).toMatchObject({ seq: 7, entry: null });
  });
  it("cuts and cleans the words, and keeps no more than two", () => {
    expect(entry("p", "a", 1, ["one", "two", "three"]).did).toEqual(["two", "three"]);
    const [did] = entry("p", "a", 1, [`${"x".repeat(80)}`]).did;
    expect(did).toHaveLength(60);
    expect(entry("p", "a", 1, ["added\n3\u202e tasks."]).did).toEqual(["added 3 tasks"]);
    expect(parseActivity(raw("p", "a", 1, { did: "added" }))?.did).toEqual([]);
    expect(parseActivity(raw("p", "a", 1, { did: [4, {}, " "] }))?.did).toEqual([]);
  });
});

describe("one entry for an item and a person", () => {
  const change = (did: string[], title = "The plan") => ({ app: APP, view: "main", key: "plan", title, by: { id: "priya", name: "Priya" }, did });
  it("puts changes of a few hours together, says each once, and takes the new name", () => {
    const first = nextEntry(null, change(["added a task"]), NOW);
    expect(first).toMatchObject({ id: activityId(APP, "plan", "priya"), did: ["added a task"], seq: 0 });
    const second = nextEntry({ ...first, seq: 4 }, change(["renamed it"], "Launch"), NOW + MERGE_MS - 1);
    expect(second).toMatchObject({ id: first.id, title: "Launch", did: ["added a task", "renamed it"], seq: 4 });
    expect(addDid(second.did, ["added a task"])).toEqual(["renamed it", "added a task"]);
    expect(nextEntry(second, change([]), NOW + MERGE_MS).did).toEqual(second.did);
  });
  it("starts over after that", () => {
    const first = nextEntry(null, change(["added a task"]), NOW);
    expect(nextEntry(first, change(["renamed it"]), NOW + MERGE_MS).did).toEqual(["renamed it"]);
  });
});

it("a full room loses what changed longest ago, usable or not, each only as it was seen", () => {
  const slots = Array.from({ length: ACTIVITY_MAX + 1 }, (_, i) => ({ id: `e${i}`, seq: 1000 - i, entry: null }));
  expect(thinned(slots.slice(1))).toEqual([]);
  const ops = thinned(slots);
  expect(ops).toHaveLength(ACTIVITY_MAX + 1 - ACTIVITY_KEEP);
  expect(ops[0]).toEqual({ op: "del", id: `e${ACTIVITY_MAX}`, ifSeq: 1000 - ACTIVITY_MAX });
  // Far over: no more at once than the Portal takes.
  expect(thinned(Array.from({ length: 900 }, (_, i) => ({ id: `e${i}`, seq: i, entry: null })))).toHaveLength(50);
});

describe("the list and the home page's line", () => {
  it("says a time inside a sentence without a capital, and leaves a date alone", () => {
    expect(["Just now", "Yesterday", "5 min ago", "Dec 3"].map(agoWords)).toEqual(["just now", "yesterday", "5 min ago", "Dec 3"]);
  });
  const all = [entry("old", "leo", 2), entry("plan", "priya", 5, ["added 3 tasks", "renamed it"]), entry("plan", "leo", 4), entry("mine", "me", 9, ["drew a box"]), entry("budget", "me", 8), entry("budget", "leo", 3)];
  it("groups by item, what is new first, and never by one's own change", () => {
    const items = changedItems(all, "me", 3);
    expect(items.map((i) => [i.key, i.fresh])).toEqual([["plan", true], ["mine", false], ["budget", false], ["old", false]]);
    expect(items[0]?.who).toEqual([{ name: "PRIYA", did: "added 3 tasks and renamed it" }, { name: "LEO", did: "changed it" }]);
    expect(items[2]?.who.map((w) => w.name)).toEqual(["You", "LEO"]);
  });
  it("puts one's own items first among what is new, and names one of them on the home page", () => {
    const own = (id: string) => id === discussionEntryId(APP, "old") || id === discussionEntryId(APP, "mine"), none = () => false;
    expect(changedItems(all, "me", 0, own).map((i) => [i.key, i.yours])).toEqual([["old", true], ["budget", false], ["plan", false], ["mine", false]]);
    // Seen before, it is where its time puts it.
    expect(changedItems(all, "me", 3, own).map((i) => i.key)).toEqual(["plan", "mine", "budget", "old"]);
    expect(newsLine(all, "me", 0, none, own)).toBe("PRIYA and LEO changed The old and 2 other things since you were here");
    expect(newsLine(all, "me", 0, (e) => e.key === "plan", own)).toBe("LEO changed The old and 1 other thing since you were here");
    expect(newsLine(all, "me", 3, none, own)).toBe("PRIYA and LEO changed The plan since you were here");
  });
  it("says who and how much, without what the page has already", () => {
    const none = () => false;
    expect(newsLine(all, "me", 9, none)).toBeNull();
    expect(newsLine(all, "me", 4, none)).toBe("PRIYA changed The plan since you were here");
    expect(newsLine(all, "me", 3, none)).toBe("PRIYA and LEO changed The plan since you were here");
    expect(newsLine(all, "me", 0, none)).toBe("PRIYA and LEO changed 3 things since you were here");
    expect(newsLine(all, "me", 0, (e) => e.key === "plan")).toBe("LEO changed 2 other things since you were here");
    expect(newsLine([...all, entry("x", "sam", 20)], "me", 0, none)).toBe("SAM and 2 others changed 4 things since you were here");
    expect(newsLine([entry("mine", "me", 9)], "me", 0, none)).toBeNull();
  });
});

it("a mark goes by the room's own numbers, and a room that started over is no news", () => {
  expect([markIn(undefined, 12), markIn(5, 12), markIn(0, 12), markIn(50, 12)]).toEqual([12, 5, 0, 12]);
  expect(parseMarks({ a: 3, b: -1, c: "4", d: 0 })).toEqual({ a: 3, d: 0 });
  expect(parseMarks([1])).toEqual({});
  let marks: Record<string, number> = {};
  for (let i = 0; i <= MARKS_MAX; i++) marks = putMark(marks, `p${i}`, i);
  expect(Object.keys(marks)).toHaveLength(MARKS_MAX);
  expect(marks.p0).toBeUndefined();
});
