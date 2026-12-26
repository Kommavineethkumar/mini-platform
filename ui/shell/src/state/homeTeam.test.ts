import { describe, expect, it } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import {
  FIRST_LOOK_MS, LOOK_MS, PLACES_MAX, SEEN_MAX, hereRef, inSight, markSeen, namesOf, parseLooks, putLook, sameThing, seenRows, teamRows,
  type Look, type TeamInput, type TeamNote, type TeamRow,
} from "./homeTeam";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import type { Person } from "./peopleHereLogic";

const NOW = 1_800_000_000_000, MIN = 60_000;
const NOTES = "dev.mini.notes";
const at = (id: string, name: string, key?: string, title = key ?? ""): Person => ({ id, name, seenAt: NOW, led: false, ...(key ? { app: { id: NOTES, name: "Notes" }, item: { key, title } } : {}) });
const entry = (key: string, over: Partial<DiscussionEntry> = {}): DiscussionEntry =>
  ({ id: discussionEntryId(NOTES, key), app: NOTES, key, title: key, conversation: `c-${key}`, count: 3, lastSeq: 3, lastAt: NOW - 5 * MIN, last: { id: "priya", name: "Priya" }, seq: 1, ...over });
const note = (id: string, over: Partial<TeamNote> = {}): TeamNote => ({ id, stamp: `${id}-1`, at: NOW - MIN, who: "Sara", what: "assigned you", title: "Fix login", appId: "dev.mini.teamboard", inline: true, ...over });
const rows = (over: Partial<TeamInput> = {}): TeamRow[] => teamRows({
  me: "me", people: [], entries: [], unread: () => 1, notes: [], layout: null, look: null, gone: new Set(), covered: () => false, now: NOW,
  ago: (t) => `${Math.round((NOW - t) / MIN)} min ago`, appName: (id) => (id === NOTES ? "Notes" : "Board"), ...over,
});
const keys = (r: readonly TeamRow[]) => r.map((x) => (x.kind === "here" ? x.names : x.title));

describe("who is here", () => {
  it("lists teammates with something open that can be gone to, one row for each item", () => {
    const r = rows({ people: [at("priya", "Priya", "plan", "Launch plan"), at("sara", "Sara", "plan", "Launch plan"), at("bo", "Bo"), at("me", "Ana", "x")] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "here", names: "Priya and Sara", place: "Launch plan in Notes" });
  });
  it("takes two of the first places while there is other news", () => {
    const people = ["a", "b", "c"].map((id) => at(id, id.toUpperCase(), `item-${id}`));
    expect(keys(rows({ people, notes: [note("n")] }))).toEqual(["A", "B", "Sara assigned you Fix login", "C"]);
  });
  it("leaves out someone whose row was pressed, until they are somewhere else", () => {
    const p = at("priya", "Priya", "plan");
    expect(rows({ people: [p], gone: new Set([hereRef(p)]) })).toEqual([]);
    expect(rows({ people: [at("priya", "Priya", "other")], gone: new Set([hereRef(p)]) })).toHaveLength(1);
  });
  it("cleans a name another computer sent", () => {
    expect(namesOf([{ name: "Pri\u202eya\n" }])).toBe("Priya");
    expect(namesOf([{ name: "\u200b" }])).toBe("A teammate");
    expect(namesOf([{ name: "x".repeat(5000) }]).length).toBeLessThanOrEqual(120);
    expect(namesOf([{ name: "A" }, { name: "B" }, { name: "C" }])).toBe("A and 2 others");
  });
});

describe("discussions", () => {
  it("says what is new and from whom, newest first", () => {
    const r = rows({ entries: [entry("old", { lastAt: NOW - 60 * MIN }), entry("new")], unread: (e) => (e.key === "new" ? 3 : 1) });
    expect(r.map((x) => x.kind === "talk" && [x.title, x.sub])).toEqual([
      ["new", "3 new comments, the last from Priya · 5 min ago"], ["old", "New comment from Priya · 60 min ago"],
    ]);
  });
  it("is silent about what was read and about the person's own message", () => {
    expect(rows({ entries: [entry("read")], unread: () => 0 })).toEqual([]);
    expect(rows({ entries: [entry("mine", { last: { id: "me", name: "Ana" } })], unread: () => 2 })).toEqual([]);
  });
  it("puts the discussions that are their own before the others, after what was handed over", () => {
    const handed = entry("handed", { with: { to: { id: "me", name: "Ana" }, by: { id: "sara", name: "Sara" }, at: NOW - 50 * MIN }, lastAt: NOW - 50 * MIN });
    const r = rows({ entries: [entry("new"), entry("own", { lastAt: NOW - 40 * MIN }), handed], yours: (e) => e.id !== entry("new").id });
    expect(keys(r)).toEqual(["handed", "own", "new"]);
    expect(r[1]).not.toHaveProperty("yours");
  });
  it("puts what was handed to this person first, until something newer is said", () => {
    const hand = { to: { id: "me", name: "Ana" }, by: { id: "sara", name: "Sara" }, at: NOW - 50 * MIN };
    const handed = entry("handed", { with: hand, lastAt: hand.at });
    const r = rows({ entries: [entry("new"), handed] });
    expect(r[0]).toMatchObject({ title: "handed", sub: "Sara handed this to you · 50 min ago" });
    expect(rows({ entries: [entry("new"), { ...handed, lastAt: NOW - 20 * MIN }] })[1]).toMatchObject({ sub: "New comment from Priya · 20 min ago" });
  });
  it("and who is at the same item are one row", () => {
    const r = rows({ people: [at("sara", "Sara", "plan")], entries: [entry("plan")] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "talk", sub: "New comment from Priya · Sara is there now" });
  });
  it("a teammate's clock that is ahead counts as now", () => {
    expect(rows({ entries: [entry("x", { lastAt: 8e15 })] })[0]).toMatchObject({ at: NOW, sub: "New comment from Priya · 0 min ago" });
  });
});

it("what is in Right now is not said again", () => {
  const r = rows({
    people: [at("priya", "Priya", "plan")], entries: [entry("spec")], notes: [note("n", { thing: { appId: "dev.mini.teamboard", key: "t1", title: "Fix login" } })],
    covered: () => true,
  });
  expect(r).toEqual([]);
  expect(sameThing({ appId: NOTES, key: "k", title: "Plan" }, { appId: NOTES, id: "note:k", title: "Plan " })).toBe(true);
  expect(sameThing({ appId: NOTES, key: "k", title: "Plan" }, { appId: "dev.mini.canvas", id: "k", title: "Plan" })).toBe(false);
});

it("an app that was shared is named in the second line", () => {
  expect(rows({ notes: [note("a", { what: "shared an app with you", title: "Habits", inline: false })] })[0]).toMatchObject({ title: "Sara shared an app with you", sub: "Habits · 1 min ago" });
});

describe("since the person last looked", () => {
  it("what was seen is no news until it changes", () => {
    const e = entry("plan"), look = markSeen(null, rows({ entries: [e], notes: [note("n")] }), NOW);
    expect(rows({ entries: [e], notes: [note("n")], look })).toEqual([]);
    expect(keys(rows({ entries: [{ ...e, lastSeq: 4 }], notes: [note("n", { stamp: "n-2" })], look }))).toEqual(["plan", "Sara assigned you Fix login"]);
  });
  it("a first look goes back a week, and a later one never brings up what was older", () => {
    const old = entry("old", { lastAt: NOW - FIRST_LOOK_MS - 1 });
    expect(rows({ entries: [old] })).toEqual([]);
    expect(rows({ entries: [old], look: markSeen(null, [], NOW) })).toEqual([]);
    // Away for a month: everything since is news.
    expect(rows({ entries: [old], look: { from: NOW - 5 * FIRST_LOOK_MS, seen: {} } })).toHaveLength(1);
  });
  it("another team layout is news, the first one met is not", () => {
    const layout = { name: "Review bench", rev: "r1" };
    expect(rows({ layout })).toEqual([]);
    const look = markSeen(null, [], NOW, "r1");
    expect(rows({ layout, look })).toEqual([]);
    const next = rows({ layout: { ...layout, rev: "r2" }, look });
    expect(next).toMatchObject([{ kind: "layout", title: "Review bench" }]);
    // Leaving before the row was seen does not lose it.
    expect(rows({ layout: { ...layout, rev: "r2" }, look: markSeen(look, [], NOW, "r2") })).toHaveLength(1);
    expect(rows({ layout: { ...layout, rev: "r2" }, look: markSeen(look, next, NOW, "r2") })).toEqual([]);
  });
  it("a mark has a limit, and what it lets go of does not come back", () => {
    const many = Array.from({ length: SEEN_MAX + 5 }, (_, n) => entry(`e${n}`, { lastAt: NOW - n * MIN }));
    const look = markSeen(null, rows({ entries: many }), NOW, "r1");
    expect(Object.keys(look.seen)).toHaveLength(SEEN_MAX + 1);
    expect(look.seen.layout?.[0]).toBe("r1");
    expect(rows({ entries: many, look })).toEqual([]);
  });
  it("reads only marks from storage, and keeps the places used last", () => {
    expect(parseLooks({ a: { from: 1, seen: { x: ["1", 2], y: [1, 2], z: "no" } }, b: { from: "1", seen: {} }, c: null })).toEqual({ a: { from: 1, seen: { x: ["1", 2] } } });
    expect(parseLooks("x")).toEqual({});
    let all: Record<string, Look> = {};
    for (let n = 0; n <= PLACES_MAX; n++) all = putLook(all, `p${n}`, { from: n, seen: {} });
    expect(Object.keys(all)).toHaveLength(PLACES_MAX);
    expect(all.p0).toBeUndefined();
  });
});

describe("what counts as seen", () => {
  const [talk, , here] = rows({ entries: [entry("plan")], notes: [note("n")], people: [at("bo", "Bo", "z")] }).sort((a, b) => (a.kind === "here" ? 1 : b.kind === "here" ? -1 : 0)) as [TeamRow, TeamRow, TeamRow];
  it("a row on the page for a moment, with the person still there after it", () => {
    const s = inSight(new Map(), [talk], NOW);
    expect(seenRows(s, NOW + LOOK_MS)).toEqual([talk]);
    expect(seenRows(s, NOW + LOOK_MS - 1)).toEqual([]);
    // Nobody touched anything since it came: nobody was there.
    expect(seenRows(s, NOW - MIN)).toEqual([]);
  });
  it("a row that says something new starts over", () => {
    const s = inSight(inSight(new Map(), [talk], NOW), [{ ...talk, stamp: "9" }], NOW + LOOK_MS);
    expect(seenRows(s, NOW + LOOK_MS + 1)).toEqual([]);
  });
  it("who is here is never marked", () => {
    expect(here.kind).toBe("here");
    expect(seenRows(inSight(new Map(), [here], NOW), NOW + MIN)).toEqual([]);
  });
});
