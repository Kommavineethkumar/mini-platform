// The one list made from a team's shelf and its discussions: the order, the words, and what a teammate cannot make it say (teamItems.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { Place } from "./itemDiscussions";
import { TEAM_DAYS, appChips, findRows, foundChips, inTurn, itemAt, itemText, itemWords, lately, placesOf, teamItems, type TeamItem } from "./teamItems";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", PORTAL = "dev.mini.portal";
const NOW = 1_800_000_000_000, HOUR = 3_600_000, DAY = 24 * HOUR;
// What a teammate wrote counts as "now" when it is more than a day ahead of the clock, so the clock stands at NOW here.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterAll(() => { vi.useRealTimers(); });
const project: Place = { kind: "project", id: "p1", workspaceId: "ws1" };
type Entry = readonly [string, { value: unknown; seq: number }];
const room = (...e: Entry[]) => ({ head: 9, entries: Object.fromEntries(e) });
const shelf = (app: string, key: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, by: "priya", byName: "Priya", at: NOW - DAY, pos: 0, ...o } }];
const talk = (app: string, key: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, conversation: "c1", count: 3, lastSeq: 3, lastAt: NOW - 2 * HOUR, lastBy: "priya", lastByName: "Priya", ...o } }];
const withMe = { with: { to: "me", toName: "Asha", by: "sara", byName: "Sara", at: NOW - HOUR } };
const resolved = { resolved: { by: "sara", byName: "Sara", at: NOW } };
const list = (s: Entry[], d: Entry[], place: Place = project) => teamItems({ shelf: room(...s), items: room(...d) }, place, "me");
const keys = (l: TeamItem[]) => l.map((i) => i.key);
const only = (l: TeamItem[]): TeamItem => { expect(l).toHaveLength(1); return l[0] as TeamItem; };

describe("one list from two rooms", () => {
  it("puts what is with me first, then the shelf in its order, then open discussions by the newest", () => {
    expect(keys(list(
      [shelf(CANVAS, "second", { pos: 2 }), shelf(CANVAS, "first", { pos: 1 }), shelf(NOTES, "mine-kept", { pos: 9 })],
      [talk(NOTES, "older", { lastAt: NOW - 9 * DAY }), talk(NOTES, "newer"), talk(NOTES, "mine", { with: { ...withMe.with, at: NOW } }), talk(NOTES, "mine-kept", withMe)],
    ))).toEqual(["mine", "mine-kept", "first", "second", "newer", "older"]);
  });
  it("makes one row of an item that is kept and discussed", () => {
    const i = only(list([shelf(CANVAS, "plan", { note: "Start here", title: "Launch plan", view: "board" })], [talk(CANVAS, "plan")]));
    expect(i).toMatchObject({ app: CANVAS, view: "board", title: "Launch plan", place: project, kept: { by: { name: "Priya" }, note: "Start here" }, talk: { count: 3, resolved: false } });
  });
  it("leaves out a resolved discussion, unless the item is kept, and then nobody has it any more", () => {
    expect(list([], [talk(CANVAS, "done", { ...resolved, ...withMe })])).toEqual([]);
    const i = only(list([shelf(CANVAS, "done")], [talk(CANVAS, "done", { ...resolved, ...withMe })]));
    expect(i.with).toBeUndefined();
    expect(itemWords(i, "me")).toBe("Kept by Priya");
    expect(itemAt(i, NOW)).toBe(NOW - DAY);
  });
  it("leaves the open project out of its own list only", () => {
    const own = [talk(PORTAL, "project:p1"), talk(PORTAL, "project:p2")];
    expect(keys(list([], own))).toEqual(["project:p2"]);
    expect(list([], own, { kind: "workspace", id: "ws1" })).toHaveLength(2);
  });
  it("takes nothing that is not wholly right, or that reads as one of Mini's own titles", () => {
    const [, right] = shelf(CANVAS, "plan");
    expect(list([["other", right], shelf(CANVAS, "a", { pos: "1" }), shelf(CANVAS, "b", { title: "comments:dev.mini.vault:secret" }), shelf("core", "c"), shelf(CANVAS, "d", { by: 7 })],
      [talk(CANVAS, "e", { title: "canvas:board" }), talk(CANVAS, "f", { v: 2 }), talk("core", "g"), talk(CANVAS, "h", { count: 0 })])).toEqual([]);
    for (const bad of [null, 7, [], { entries: "x" }, { entries: { a: null } }]) expect(teamItems({ shelf: bad, items: bad }, project, "me")).toEqual([]);
  });
  it("cleans hidden characters from names and lines, and shows no more of a shelf than Mini does", () => {
    const i = only(list([shelf(CANVAS, "plan", { title: "Pay\u202e\nroll", note: "Read\u200b me", byName: "Pri\u202eya" })], []));
    expect([i.title, i.kept?.note, i.kept?.by.name]).toEqual(["Pay roll", "Read me", "Priya"]);
    expect(list(Array.from({ length: 40 }, (_, n) => shelf(CANVAS, `k${n}`, { pos: n })), [])).toHaveLength(24);
  });
});

describe("the words", () => {
  const words = (s: Entry[], d: Entry[]) => itemWords(only(list(s, d)), "me");
  it("say who has it, else the line, else the talk, else who kept it", () => {
    const kept = shelf(CANVAS, "plan"), noted = shelf(CANVAS, "plan", { note: "Start here" });
    expect(words([noted], [talk(CANVAS, "plan", withMe)])).toBe("With you, from Sara");
    expect(words([noted], [talk(CANVAS, "plan")])).toBe("Start here");
    expect(words([kept], [talk(CANVAS, "plan")])).toBe("3 comments, last from Priya");
    expect(words([], [talk(CANVAS, "plan", { count: 1, lastSeq: 1, lastBy: "me" })])).toBe("1 comment from you");
    expect(words([kept], [])).toBe("Kept by Priya");
    expect(words([shelf(CANVAS, "plan", { by: "me", via: "Agent" })], [])).toBe("Kept by you via Agent");
  });
  it("go with the time something last happened, and no time that cannot be right", () => {
    const at = (s: Entry[], d: Entry[]) => itemAt(only(list(s, d)), NOW);
    expect(at([shelf(CANVAS, "plan")], [talk(CANVAS, "plan")])).toBe(NOW - 2 * HOUR);
    expect(at([shelf(CANVAS, "plan", { at: NOW + HOUR })], [])).toBe(NOW);
    expect(at([shelf(CANVAS, "plan", { at: NOW + 9 * DAY })], [])).toBe(0);
  });
});

describe("across workspaces and projects", () => {
  it("names each place once, with a project under its workspace", () => {
    const p = { id: "acct/p1", name: "Launch", role: "" };
    expect(placesOf([{ id: "acct/ws1", name: "Design", role: "member", projects: [p, p] }, { id: "ws2", name: "Ops", role: "member", projects: [] }])).toEqual([
      { place: { kind: "workspace", id: "ws1" }, name: "Design" }, { place: { kind: "project", id: "p1", workspaceId: "ws1" }, name: "Design › Launch" }, { place: { kind: "workspace", id: "ws2" }, name: "Ops" },
    ]);
  });
  it("lists what is with me however old, then the last days, newest first", () => {
    const old = NOW - (TEAM_DAYS + 1) * DAY;
    const all = list([shelf(CANVAS, "old", { at: old }), shelf(CANVAS, "kept"), shelf(CANVAS, "future", { at: NOW + 90 * DAY })],
      [talk(NOTES, "said"), talk(NOTES, "mine", { lastAt: old, with: { ...withMe.with, at: old } })]);
    expect(lately(all.map((item) => ({ item })), "me", NOW).map((r) => r.item.key)).toEqual(["mine", "said", "kept"]);
  });
  it("reads a few at a time, keeps the order, and stops when told to", async () => {
    let now = 0, most = 0, done = 0;
    const each = async (n: number) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, n % 3)); now--; done++; return n * 2; };
    expect(await inTurn([1, 2, 3, 4, 5, 6, 7], 4, each)).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(most).toBe(4);
    done = 0;
    expect(await inTurn([1, 2, 3, 4, 5, 6], 2, each, () => done < 1)).toHaveLength(2);
    expect(await inTurn([], 4, each)).toEqual([]);
  });
});

it("offers a chip for each app only on a long list with several, and never more than five", () => {
  const rows = (...n: number[]) => n.flatMap((count, i) => Array.from({ length: count }, () => ({ app: `a${i}`, name: `App ${i}` })));
  expect(appChips(rows(2, 2, 1))).toEqual([]);
  expect(appChips(rows(5, 5))).toEqual([]);
  expect(appChips(rows(1, 3, 2)).map((c) => [c.name, c.count])).toEqual([["App 1", 3], ["App 2", 2], ["App 0", 1]]);
  const many = appChips(rows(6, 5, 4, 3, 2, 1, 1));
  expect(many.map((c) => [c.name, c.count])).toEqual([["App 0", 6], ["App 1", 5], ["App 2", 4], ["App 3", 3], ["Other apps", 4]]);
  expect(many[4]?.apps).toEqual(["a4", "a5", "a6"]);
});

describe("finding in the list", () => {
  it("needs every word typed, in the title or the note, in any order and case", () => {
    const all = list([shelf(CANVAS, "a", { title: "Launch plan", note: "Dates and owners", pos: 1 }), shelf(NOTES, "b", { title: "Launch brief", pos: 2 })], []);
    const find = (q: string) => keys(findRows(all, q, itemText));
    expect([find(""), find("  "), find("launch"), find("OWNERS launch"), find("launch missing")]).toEqual([["a", "b"], ["a", "b"], ["a", "b"], ["a"], []]);
  });
  it("keeps the chips in their order while one types, counts what was found, and drops the empty ones but not the picked one", () => {
    const rows = (n: Record<string, number>) => Object.entries(n).flatMap(([app, count]) => Array.from({ length: count }, () => ({ app, name: app })));
    const all = rows({ x: 4, y: 3, z: 1 }), chips = (found: Record<string, number>, pick = "") => foundChips(all, rows(found), pick).map((c) => [c.name, c.count]);
    expect(chips({ x: 4, y: 3, z: 1 })).toEqual([["x", 4], ["y", 3], ["z", 1]]);
    expect(chips({ x: 1, y: 2 })).toEqual([["x", 1], ["y", 2]]);
    expect(chips({ y: 2 })).toEqual([]);
    expect(chips({ y: 2 }, "z")).toEqual([["y", 2], ["z", 0]]);
    expect(foundChips(rows({ x: 2 }), rows({ x: 2 }), "")).toEqual([]);
  });
});
