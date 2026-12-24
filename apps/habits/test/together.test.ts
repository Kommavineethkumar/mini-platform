// The rules of a habit kept together: what is shared, what is shown, and what each computer writes.
import { describe, expect, it } from "vitest";
import type { DayState, HabitView } from "../src/core";
import { dateText, parseDate } from "../src/days";
import { cheersFor, entryProblem, goalWords, groups, lastDays, mostInWeek, linked, type Links, names, newsOf, noteWith, oftenOf, type Op, parseLinks, type RoomEntry, sharedOf, type SharedHabit, timesIn, unlinked, wanted, weekDays, wordsOf } from "../src/together";

const TODAY = parseDate("2026-12-24") as number, day = (back: number) => dateText(TODAY - back);
const read: SharedHabit = { name: "Read", every: "day", days: [], times: 0, amount: 1, unit: "" };
const h = (id: string, value: Partial<SharedHabit> = {}, by = "asha"): RoomEntry => ({ id: `h:${id}`, by, value: { ...read, ...value } });
const m = (id: string, by: string, done: number[] = [], o: { tag?: string; name?: string; since?: number; as?: string } = {}): RoomEntry =>
  ({ id: `m:${id}:${o.tag ?? "t1"}:${o.as ?? by}`, by, value: { name: o.name ?? by, since: day(o.since ?? 30), done: done.map(day) } });
const c = (id: string, to: string, by: string, back = 0, as = by): RoomEntry => ({ id: `c:${id}:${to}:${as}`, by, value: { name: by, day: day(back) } });
const goal = (id: string, times: number, by = "asha"): RoomEntry => ({ id: `g:${id}`, by, value: { times } });
const n = (id: string, by: string, text: string, back = 0, as = by): RoomEntry => ({ id: `n:${id}:${as}`, by, value: { day: day(back), text } });
const view = (id: string, states: DayState[], o: Partial<HabitView> = {}): HabitView => ({
  id, name: "Read", every: "day", days: [], times: 0, amount: 1, unit: "", from: day(100), howOften: "Every day", status: "active", today: { due: true, state: "open", amount: 0 },
  week: { done: 0, of: 7 }, run: { count: 0, unit: "days", text: "" }, last30: { done: 0, text: "" }, note: "",
  recent: Array.from({ length: 7 }, (_, i) => ({ date: day(6 - i), state: states[i - (7 - states.length)] ?? "notdone", amount: 0 })), ...o,
});
const links = (...list: Links["list"]): Links => ({ tag: "t1", list });
const link = (habit: string, id: string, o: Partial<Links["list"][number]> = {}) => ({ habit, place: "p", id, since: day(30), made: false, ...o });

describe("what may be in the room", () => {
  it("takes the five kinds and nothing else", () => {
    for (const e of [h("a"), h("a", { every: "days", days: ["mon"] }), h("a", { every: "week", times: 3 }), m("a", "x", [0, 1]), c("a", "x", "y"), goal("a", 12), n("a", "x", "Two chapters")]) expect(entryProblem(e.id, e.value)).toBeNull();
    for (const [id, value] of [["x:a", read], ["h:a", { ...read, name: " " }], ["h:a", { ...read, every: "days" }], ["h:a", { ...read, every: "week" }], ["h:a", { ...read, amount: 0 }], ["h:a", { ...read, name: "x".repeat(61) }],
      ["m:a:t:x", { name: "x", since: "soon", done: [] }], ["m:a:t:x", { name: "x", since: day(1), done: Array(8).fill(day(0)) }], ["m:a:t:x", { name: "x", since: day(1), done: ["2026-02-31"] }], ["c:a:x:y", { name: "x" }], ["n:a:x", { day: day(0), text: " " }], ["n:a:x", { day: day(0), text: "x".repeat(141) }], ["n:a:x", { day: "soon", text: "x" }], ["h:a", null], ["g:a", { times: 0 }], ["g:a", { times: 1000 }], ["g:a", { times: 2.5 }]] as const) expect(entryProblem(id, value), id).not.toBeNull();
  });
});

describe("what everyone sees", () => {
  it("shows a habit with its people, the person looking first, and nothing of one nobody keeps", () => {
    const [g, ...rest] = groups([h("a"), h("b", { name: "Alone" }), m("a", "zoe", [0]), m("a", "ben"), m("a", "me", [1])], "me");
    expect(rest).toEqual([]);
    expect(g?.people.map((p) => [p.id, p.me])).toEqual([["me", true], ["ben", false], ["zoe", false]]);
  });
  it("trusts who the Portal says wrote an entry, not what the entry says", () => {
    const [g] = groups([h("a"), m("a", "ben"), m("a", "mallory", [0], { as: "asha" }), c("a", "ben", "mallory", 0, "asha"), c("a", "ben", "ben")], "me");
    expect(g?.people.map((p) => p.id)).toEqual(["ben"]);
    expect(g?.cheers).toEqual([]);
  });
  it("reads a person's two computers as one, and no day from before they joined", () => {
    const [g] = groups([h("a"), m("a", "ben", [0], { tag: "t1" }), m("a", "ben", [1, 5], { tag: "t2", since: 2 })], undefined);
    expect(g?.people).toHaveLength(1);
    expect([...(g?.people[0]?.done ?? [])].sort()).toEqual([day(1), day(0)]);
  });
  it("cannot be turned about by a name", () => {
    const [g] = groups([h("a", { name: "Re\u202Ead" }), m("a", "ben", [], { name: "\u202EneB\n" }), m("a", "x", [], { name: "\u200F" })], undefined);
    expect([g?.habit.name, ...(g?.people.map((p) => p.name) ?? [])]).toEqual(["Re ad", "neB", "Someone"]);
  });
  it("cheers for the newest day, today or yesterday, and never for an older one", () => {
    const at = (done: number[]) => groups([h("a"), m("a", "ben", done), c("a", "ben", "zoe", 0), c("a", "ben", "asha", 1)], "me")[0];
    const see = (done: number[]) => { const g = at(done), p = g?.people[0]; return g && p ? [newsOf(p, TODAY)?.when, cheersFor(g, p, TODAY).map((x) => x.from)] : []; };
    expect(see([0, 1])).toEqual(["today", ["zoe"]]);
    expect(see([1])).toEqual(["yesterday", ["asha"]]);
    expect(see([2])).toEqual([undefined, []]);
    // East of here it is tomorrow already.
    expect(see([-1])).toEqual(["today", []]);
  });
  it("has a line about the newest day only, from the person whose day it was, and never one that turns the text about", () => {
    const at = (...e: RoomEntry[]) => { const [g] = groups([h("a"), m("a", "asha", [0, 1]), ...e], "ben"); return g ? wordsOf(g, g.people[0] as never, TODAY) : ""; };
    expect(at(n("a", "asha", "Two chapters"))).toBe("Two chapters");
    expect(at(n("a", "asha", "a\u202Eb"))).toBe("a b");
    expect(at(n("a", "asha", "Yesterday's", 1))).toBe("");
    expect(at(n("a", "ben", "Not mine", 0, "asha"))).toBe("");
  });
  it("counts the last 7 days, today last", () => {
    const [g] = groups([h("a"), m("a", "ben", [0, 2]), m("a", "zoe", [0, 7])], undefined);
    expect(g && lastDays(g, TODAY).map((d) => d.count)).toEqual([0, 0, 0, 0, 1, 0, 2]);
  });
  it("counts this week, Monday to Sunday, against the goal they set, and never says what is missing", () => {
    // Today is a Thursday: three days back is Monday, and four is last week.
    const [g] = groups([h("a"), goal("a", 5), m("a", "me", [0, 3, 4]), m("a", "ben", [1, 3, 6])], "me");
    expect(g?.goal).toBe(5);
    const week = weekDays(g as never, TODAY);
    expect(week.map((d) => d.count)).toEqual([2, 0, 1, 1, 0, 0, 0]);
    expect(timesIn(week)).toBe(4);
    expect(noteWith(g as never, TODAY)).toBe("with ben, 4 of 5 together this week");
    expect(goalWords(4, 5)).toBe("4 of 5 this week, between you");
    expect(goalWords(5, 5)).toBe("You reached 5 this week, between you");
    expect(goalWords(7, 5)).toBe("You reached 5 this week, between you, and went on to 7");
  });
  it("knows how often it is when everybody does it as often as they mean to", () => {
    const most = (habit: Partial<SharedHabit>) => mostInWeek(groups([h("a", habit), m("a", "x"), m("a", "y")], undefined)[0] as never);
    expect([most({}), most({ every: "days", days: ["mon", "thu"] }), most({ every: "week", times: 3 })]).toEqual([14, 4, 6]);
  });
  it("says who, in a line that stays short", () => {
    expect(names(["Asha", "Ben", "Cara"])).toBe("Asha, Ben and Cara");
    expect(names(["Asha", "Ben", "Cara", "Dov", "Eve"])).toBe("Asha, Ben and 3 others");
    expect(oftenOf({ ...read, every: "days", days: ["fri", "mon"], amount: 20, unit: "pages" })).toBe("Mon and Fri, 20 pages");
    const note = (...e: RoomEntry[]) => { const g = groups([h("a"), m("a", "me", [0]), ...e], "me")[0]; return g && noteWith(g, TODAY); };
    expect(note()).toBe("");
    expect(note(m("a", "Asha"))).toBe("with Asha");
    expect(note(m("a", "Asha"), c("a", "me", "Asha"))).toBe("Asha cheered you on");
  });
});

describe("what a computer writes", () => {
  const ops = (entries: RoomEntry[], l: Links, habits: HabitView[], name = "Me"): Op[] => wanted({ entries, me: "me", name, place: "p", links: l, habits, today: TODAY });
  /** Applies what was asked until nothing is, as the page does. */
  const settle = (entries: RoomEntry[], l: Links, habits: HabitView[]) => {
    const at = new Map(entries.map((e) => [e.id, e]));
    for (const op of ops([...at.values()], l, habits)) if (op.op === "del") at.delete(op.id); else at.set(op.id, { id: op.id, by: "me", value: op.value });
    expect(ops([...at.values()], l, habits)).toEqual([]);
    return [...at.values()];
  };
  it("shares only the days done since it was kept together, and nothing of a skip, a miss or another habit", () => {
    const habits = [view("h1", ["done", "done", "skipped", "partly", "done"]), view("h2", ["done"], { name: "Secret" })];
    const out = settle([], links(link("h1", "a", { since: day(3), made: true })), habits);
    expect(out).toEqual([{ id: "m:a:t1:me", by: "me", value: { name: "Me", since: day(3), done: [day(3), day(0)] } }, { id: "h:a", by: "me", value: sharedOf(view("h1", [])) }]);
    expect(JSON.stringify(out)).not.toContain("Secret");
  });
  it("follows a tick, a tick taken back, and a new name from where it was first shared", () => {
    const l = links(link("h1", "a", { made: true })), was = settle([], l, [view("h1", ["done"])]);
    expect(ops(was, l, [view("h1", ["open"])])).toMatchObject([{ op: "set", id: "m:a:t1:me", value: { done: [] } }]);
    expect(ops(was, l, [view("h1", ["done"], { name: "Read a book" })])).toMatchObject([{ op: "set", id: "h:a", value: { name: "Read a book" } }]);
    const joined = links(link("h1", "a"));
    expect(ops([h("a"), ...was.slice(0, 1)], joined, [view("h1", ["done"], { name: "My reading" })])).toEqual([]);
  });
  it("does nothing for another place, and nothing for a habit it cannot see here", () => {
    expect(ops([h("a"), m("a", "asha")], links(link("h1", "a", { place: "elsewhere" })), [view("h1", ["done"])])).toEqual([]);
    expect(ops([h("a"), m("a", "asha")], { tag: "", list: [] }, [view("h1", ["done"])])).toEqual([]);
  });
  it("leaves without touching the others, and the last one to leave clears it away", () => {
    const l = links(link("h1", "a")), room = settle([h("a"), m("a", "asha", [0]), c("a", "asha", "me"), c("a", "me", "asha")], l, [view("h1", ["done"])]);
    const without = settle(room, links(), [view("h1", ["done"])]);
    expect(without.map((e) => e.id)).toEqual(["h:a", "m:a:t1:asha", "c:a:me:asha"]);
    expect(settle(without.filter((e) => e.by !== "asha" || e.id.startsWith("h:")).concat(m("a", "me")), links(), [])).toEqual([]);
  });
  it("takes a stopped or deleted habit away, and puts it back when it comes back", () => {
    const l = links(link("h1", "a", { made: true })), on = [view("h1", ["done"])], room = settle([], l, on);
    expect(settle(room, l, [])).toEqual([]);
    expect(settle(room, l, [view("h1", ["done"], { status: "stopped" })])).toEqual([]);
    expect(settle([], l, on)).toEqual(room);
  });
  it("keeps a person's cheers while another computer of theirs still keeps the habit", () => {
    const room = [h("a"), m("a", "me", [0]), m("a", "me", [], { tag: "t2" }), c("a", "asha", "me")];
    expect(settle(room, links(), []).map((e) => e.id)).toEqual(["h:a", "m:a:t2:me", "c:a:asha:me"]);
  });
  it("takes a line away after two days, and with the habit, and leaves the others' lines", () => {
    const o = { me: "asha", name: "asha", place: "p", habits: [view("x", ["done"])], today: TODAY }, room = [h("a"), m("a", "asha", [0]), m("a", "ben", [0], { since: 0 }), n("a", "ben", "Mine")];
    expect(wanted({ ...o, links: links(link("x", "a")), entries: [...room, n("a", "asha", "Late", 1)] })).toEqual([]);
    expect(wanted({ ...o, links: links(link("x", "a")), entries: [...room, n("a", "asha", "Old", 3)] })).toEqual([{ op: "del", id: "n:a:asha" }]);
    expect(wanted({ ...o, links: links(), entries: [...room, n("a", "asha", "New")] })).toEqual([{ op: "del", id: "m:a:t1:asha" }, { op: "del", id: "n:a:asha" }]);
  });
  it("puts a missing or a wrong entry of its own right, and clears its own old cheers", () => {
    const l = links(link("h1", "a")), habits = [view("h1", ["done"])];
    expect(ops([m("a", "asha")], l, habits).map((o) => o.id)).toEqual(["m:a:t1:me", "h:a"]);
    expect(ops([h("a"), { ...m("a", "me", [0]), by: "mallory" }], l, habits).map((o) => o.id)).toEqual(["m:a:t1:me"]);
    expect(ops([h("a"), m("a", "asha"), c("a", "asha", "me", 9), c("a", "asha", "zoe", 9)], links(), habits)).toEqual([{ op: "del", id: "c:a:asha:me" }]);
  });
});

describe("what is kept on this computer", () => {
  it("reads anything, and keeps a habit in a place once", () => {
    for (const v of [undefined, null, 3, {}, { tag: "T!", list: [] }, { tag: "t", list: 3 }]) expect(parseLinks(v)).toEqual({ tag: "", list: [] });
    expect(parseLinks({ tag: "t", list: [link("h", "a"), { ...link("h", "a"), since: "x" }, 7] }).list).toEqual([link("h", "a")]);
    let l = linked(parseLinks(undefined), link("h", "a"), "t9");
    l = linked(l, link("h", "a", { place: "q" }), "zz");
    expect(l).toMatchObject({ tag: "t9", list: [{ place: "p" }, { place: "q" }] });
    l = linked(l, link("h", "b"), "zz");
    expect(l.list.map((x) => `${x.place}${x.id}`)).toEqual(["qa", "pb"]);
    expect(unlinked(l, link("h", "zzz"))).toBe(l);
    expect(unlinked(l, link("h", "b")).list).toHaveLength(1);
  });
});
