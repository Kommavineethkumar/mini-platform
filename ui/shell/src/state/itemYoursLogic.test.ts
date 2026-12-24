import { describe, expect, it } from "vitest";
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import { CHOICES_MAX, FORGET_MS, PLACES_MAX, isYours, parseYours, tidied, withChoice, yoursRows, type Choices } from "./itemYoursLogic";

const entry = (id: string, over: Partial<DiscussionEntry> = {}): DiscussionEntry =>
  ({ id, app: "dev.mini.notes", key: id, title: id, conversation: `c-${id}`, count: 1, lastSeq: 1, lastAt: 1, last: { id: "priya", name: "Priya" }, seq: 1, ...over });
const sara = { to: { id: "me", name: "Sara" }, by: { id: "priya", name: "Priya" }, at: 1 };

describe("whose an item is", () => {
  it("is by choice first, then by a comment, then while it is with them or they had the last word", () => {
    expect(isYours(undefined, undefined, "me")).toBe(false);
    expect(isYours(undefined, entry("a"), "me")).toBe(false);
    expect(isYours(undefined, entry("a", { with: sara }), "me")).toBe(true);
    expect(isYours(undefined, entry("a", { last: { id: "me", name: "Sara" } }), "me")).toBe(true);
    expect(isYours(undefined, entry("a", { last: { id: "", name: "" } }), undefined)).toBe(false);
    expect([isYours(["said", 1], undefined, "me"), isYours(["asked", 1], undefined, "me")]).toEqual([true, true]);
    expect(isYours(["off", 1], entry("a", { with: sara }), "me")).toBe(false);
  });
  it("a comment never takes the place of what was chosen", () => {
    const off = withChoice({}, "p", "a", "off", 1);
    expect(withChoice(off, "p", "a", "said", 2)).toBe(off);
    expect(withChoice(off, "p", "a", "asked", 2)).toEqual({ p: { a: ["asked", 2] } });
    expect(withChoice(withChoice({}, "p", "a", "said", 1), "p", "a", "off", 2)).toEqual({ p: { a: ["off", 2] } });
    // Another place is another item.
    expect(withChoice(off, "q", "a", "said", 2)).toEqual({ p: { a: ["off", 1] }, q: { a: ["said", 2] } });
  });
});

describe("what is kept", () => {
  it("drops what is not a choice", () => {
    expect(parseYours({ p: { a: ["asked", 1], b: ["always", 1], c: ["off", "x"], d: null, e: ["said"] }, q: 4, r: { x: 1 } })).toEqual({ p: { a: ["asked", 1] } });
    expect([parseYours(null), parseYours([1]), parseYours("x")]).toEqual([{}, {}, {}]);
  });
  it("has an end: what came by itself goes first, the oldest first", () => {
    const full: Choices = Object.fromEntries(Array.from({ length: CHOICES_MAX }, (_, i) => [`i${i}`, i === 7 || i === 9 ? ["said", 100 - i] as const : ["asked", i] as const]));
    const one = withChoice({ p: full }, "p", "new", "asked", 999).p as Choices;
    expect(Object.keys(one)).toHaveLength(CHOICES_MAX);
    expect([one.i9, one.i7?.[0], one.i0?.[0], one.new?.[0]]).toEqual([undefined, "said", "asked", "asked"]);
    let all: Record<string, Choices> = {};
    for (let i = 0; i <= PLACES_MAX; i++) all = withChoice(all, `p${i}`, "a", "asked", i);
    expect([Object.keys(all).length, all.p0]).toEqual([PLACES_MAX, undefined]);
  });
  it("forgets an item without a discussion, once it is old", () => {
    const all = { p: { gone: ["said", 0], has: ["off", 0], new: ["asked", 10] } as Choices };
    expect(tidied(all, "p", (id) => id === "has", FORGET_MS)).toEqual({ p: { has: ["off", 0], new: ["asked", 10] } });
    expect(tidied(all, "p", () => true, FORGET_MS)).toBe(all);
    expect(tidied({ p: { gone: ["said", 0] } }, "p", () => false, FORGET_MS)).toEqual({});
  });
});

it("the list has what is new first, and a resolved one only while it has something new", () => {
  const r = { by: { id: "priya", name: "Priya" }, at: 1 }, all = [entry("old", { lastAt: 1 }), entry("late", { lastAt: 9 }), entry("new", { lastAt: 2 }), entry("shut", { lastAt: 8, resolved: r }), entry("shutnew", { lastAt: 3, resolved: r }), entry("theirs", { lastAt: 10 })];
  const got = yoursRows(all, (e) => e.id !== "theirs", (e) => (e.id.endsWith("new") ? 2 : 0));
  expect([got.rows.map((e) => e.id), got.fresh]).toEqual([["shutnew", "new", "late", "old"], 2]);
});
