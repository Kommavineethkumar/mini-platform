// What waits on somebody who is about to be away, what became of what they handed over, and the words for both.
import { describe, expect, it } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import type { OrgNotification } from "@mini/types";
import { GONE_MS, cameLine, cameNow, cameWords, covers, keptAfter, parseBook, putGone, type Gone } from "./awayHandedLogic";
import { goTitle, waitsOnYou, whyWaits, type Named } from "./beforeYouGoLogic";
import { OPEN_MS, type Slot } from "./itemQuestionLogic";

const NOW = 1_800_000_000_000, me = "u_me", sam = { id: "u_sam", name: "Sam" }, leo = { id: "u_leo", name: "Leo" }, sara = { id: me, name: "Sara" };
const entry = (key: string, more: Partial<DiscussionEntry> = {}): DiscussionEntry =>
  ({ id: discussionEntryId("dev.mini.canvas", key), app: "dev.mini.canvas", key, title: key, conversation: `c_${key}`, count: 1, lastSeq: 1, lastAt: 100, last: leo, seq: 1, ...more });
const note = (key: string, more: object = {}): Named =>
  ({ entry: entry(key).id, note: { id: `n_${key}`, kind: "message", conversationId: `c_${key}`, messageId: `m_${key}`, body: "@{user:u_me} what do you think?", title: `comments:dev.mini.canvas:${key}`, sender: "Priya", workspaceId: "ws", projectId: null, createdAt: 100, readAt: null, ...more } as OrgNotification });
const slot = (more: object): Slot => ({ id: "x", seq: 1, by: "u_leo", at: NOW - 1000, kind: "ask", message: "m1", conversation: "c_Plan", place: 1, ...more }) as Slot;
const waits = (entries: DiscussionEntry[], notes: Named[] = [], slots: Slot[] = [], seen = true) =>
  waitsOnYou({ me, entries, notes, slots, seen: () => seen, nameOf: (id) => ({ u_leo: "Leo" })[id], now: NOW }).map((w) => `${w.entry.title}: ${whyWaits(w)}`);
const withOf = (to: typeof sam, by = leo, at = 50) => ({ with: { to, by, at } });

describe("what waits", () => {
  it("is what is with them, then what names them, then what is asked, each item once", () => {
    expect(waits([entry("Plan"), entry("Map"), entry("Budget", withOf(sara, leo, 10)), entry("Brief", withOf(sara, sam, 20)), entry("Other")], [note("Map"), note("Budget")], [slot({})]))
      .toEqual(["Brief: Sam handed it to you", "Budget: Leo handed it to you", "Map: Priya named you in a comment", "Plan: Leo asks a question here"]);
  });
  it("leaves out what is resolved, and what is with somebody else", () => {
    expect(waits([entry("Plan", { resolved: { by: leo, at: 1 } }), entry("Map", withOf(sam))], [note("Plan"), note("Map")], [slot({})])).toEqual([]);
  });
  it("takes a comment as answered when their own is the newest, or when it was read and people have written since", () => {
    expect(waits([entry("A", { last: sara, lastAt: 200 })], [note("A")])).toEqual([]);
    expect(waits([entry("A", { lastAt: 9000 })], [note("A", { readAt: 150 })])).toEqual([]);
    expect(waits([entry("A", { lastAt: 9000 })], [note("A")])).toHaveLength(1);
    expect(waits([entry("A")], [note("A", { readAt: 150 })])).toHaveLength(1);
  });
  it("does not take an answer to them, a hand-over that has moved on or 'I have this' for a comment that names them", () => {
    expect(waits([entry("A"), entry("B"), entry("C")], [note("A", { why: "reply" }), note("B", { body: "@{user:u_me} over to you." }), note("C", { body: "@{user:u_me} I have this." })])).toEqual([]);
  });
  it("lists a question only while it is open, not theirs, not answered, and in a discussion they have looked at", () => {
    const plan = [entry("Plan")], mine = slot({ kind: "pick", by: me, picks: [0] });
    expect(waits(plan, [], [slot({}), mine])).toEqual([]);
    expect(waits(plan, [], [slot({}), slot({ kind: "pick", by: me, picks: [] })])).toHaveLength(1);
    expect(waits(plan, [], [slot({ closed: { people: 1 } })])).toEqual([]);
    expect(waits(plan, [], [slot({ by: me })])).toEqual([]);
    expect(waits(plan, [], [slot({ at: NOW - OPEN_MS })])).toEqual([]);
    expect(waits(plan, [], [slot({})], false)).toEqual([]);
    // Named in a question and picked: that was the answer.
    expect(waits(plan, [note("Plan", { messageId: "m1" })], [mine])).toEqual([]);
  });
  it("says it in words for one and for several", () => {
    expect(goTitle(1, "Atlas")).toBe("1 thing in Atlas waits on you. Hand over what cannot wait, or leave it for when you are back.");
    expect(goTitle(3, "Atlas")).toBe("3 things in Atlas wait on you. Hand over what cannot wait, or leave them for when you are back.");
  });
});

const gone = (key: string, more: Partial<Gone> = {}): Gone => ({ app: "dev.mini.canvas", key, title: key, to: sam, at: 60, ...more });
const at = (...l: DiscussionEntry[]) => (g: Gone) => l.find((e) => e.key === g.key);

describe("what became of it", () => {
  const list = [gone("Plan"), gone("Map"), gone("Budget"), gone("Brief"), gone("Site"), gone("Left")];
  const now = at(entry("Plan", { resolved: { by: sam, at: 1 } }), entry("Map"), entry("Budget", withOf(sara, sam)), entry("Brief", withOf(sam, sara)), entry("Site", withOf(leo, sam)));
  it("names who finished it, who gave it back and who has it, and drops what is not there any more", () => {
    expect(cameWords(cameNow(list, now, me))).toBe("While you were away, Sam finished Plan. Map is done. Sam handed Budget back to you. Site is with Leo now. Brief is still with Sam.");
    expect(cameLine(cameNow(list, now, me))).toBe("While you were away, Sam finished Plan, and more");
  });
  it("puts several of one person's in one sentence", () => {
    const by = { resolved: { by: sam, at: 1 } };
    expect(cameWords(cameNow(["A", "B", "C", "D"].map((k) => gone(k)), at(...["A", "B", "C", "D"].map((k) => entry(k, by))), me))).toBe("While you were away, Sam finished A, B and 2 more.");
  });
  it("says what somebody still has once, and again only when something comes of it", () => {
    const kept = keptAfter(list, now, me);
    expect(kept.map((g) => [g.key, g.seen])).toEqual([["Brief", true], ["Site", true]]);
    expect(cameNow(kept, now, me)).toEqual([]);
    expect(cameWords(cameNow(kept, at(entry("Brief", { resolved: { by: sam, at: 9 } }), entry("Site", withOf(leo, sam))), me))).toBe("While you were away, Sam finished Brief.");
    expect(cameLine(cameNow([gone("Brief")], now, me))).toBeNull();
  });
  it("is no news when this person settled it themselves", () => {
    expect(cameNow([gone("Plan")], at(entry("Plan", { resolved: { by: sara, at: 1 } })), me)).toEqual([]);
  });
});

describe("the list on this computer", () => {
  it("reads back what was put in it, and nothing else", () => {
    const g = gone("Plan", { view: "main", was: { to: sara, by: leo, at: 5 } });
    const book = putGone({}, "p", [g]);
    expect(parseBook(JSON.parse(JSON.stringify(book)), 100)).toEqual({ p: [g] });
    expect(parseBook({ p: [{ ...g, to: { id: "no good", name: "x" } }, { ...g, key: "" }, 4], q: "x" }, 100)).toEqual({});
    expect(parseBook({ p: [g] }, 60 + GONE_MS + 1)).toEqual({});
    expect(putGone(book, "p", [])).toEqual({});
  });
});

describe("who covers", () => {
  it("is named for the item the person away handed over, and for no other", () => {
    expect(covers(entry("Plan", withOf(sam, leo)), "u_leo", me)).toBe("Sam has Plan.");
    expect(covers(entry("Plan", withOf(sara, leo)), "u_leo", me)).toBe("You have Plan.");
    expect(covers(entry("Plan", withOf(leo, sam)), "u_leo", me)).toBe("");
    expect(covers(entry("Plan", { ...withOf(sam, leo), resolved: { by: sam, at: 1 } }), "u_leo", me)).toBe("");
    expect(covers(undefined, "u_leo", me)).toBe("");
  });
});
