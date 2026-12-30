// The rules of a habit kept together: what is shared, what is shown, and what each computer writes.
import { describe, expect, it } from "vitest";
import type { DayState, HabitView } from "../src/core";
import { dateText, parseDate } from "../src/days";
import { firstTime, nextChange, whenWords } from "../src/meet";
import { awayNow, cheersFor, countFor, endWords, entryProblem, goalNow, goalWords, groups, lastDays, meetsNow, meetWords, mostInWeek, linked, LINKS, type Links, names, newsOf, noteWith, oftenOf, type Op, parseLinks, type RoomEntry, rowWords, sharedOf, startsOn, type SharedHabit, timesIn, unlinked, untilWords, wanted, weekDays, wordsOf } from "../src/together";

const TODAY = parseDate("2026-12-24") as number, day = (back: number) => dateText(TODAY - back);
/** Nine in the morning of that day. */
const NOW = new Date(2026, 11, 24, 9).getTime(), HOUR = 3_600_000;
const read: SharedHabit = { name: "Read", every: "day", days: [], times: 0, amount: 1, unit: "" };
const h = (id: string, value: Partial<SharedHabit> = {}, by = "asha"): RoomEntry => ({ id: `h:${id}`, by, value: { ...read, ...value } });
const m = (id: string, by: string, done: number[] = [], o: { tag?: string; name?: string; since?: number; as?: string } = {}): RoomEntry =>
  ({ id: `m:${id}:${o.tag ?? "t1"}:${o.as ?? by}`, by, value: { name: o.name ?? by, since: day(o.since ?? 30), done: done.map(day) } });
const c = (id: string, to: string, by: string, back = 0, as = by): RoomEntry => ({ id: `c:${id}:${to}:${as}`, by, value: { name: by, day: day(back) } });
const goal = (id: string, times: number, by = "asha"): RoomEntry => ({ id: `g:${id}`, by, value: { times } });
const n = (id: string, by: string, text: string, back = 0, as = by): RoomEntry => ({ id: `n:${id}:${as}`, by, value: { day: day(back), text } });
/** A time to do it together, and that somebody is in for it. */
const t = (id: string, by: string, at: number, place?: string, as = by): RoomEntry => ({ id: `t:${id}:${as}`, by, value: { at, ...(place ? { place } : {}) } });
const i = (id: string, to: string, by: string, at: number, as = by): RoomEntry => ({ id: `i:${id}:${to}:${as}`, by, value: { at } });
/** Kept together until `-until` days from now, agreed `from` days ago. */
const end = (id: string, until: number, from = 10): RoomEntry => ({ id: `u:${id}`, by: "asha", value: { from: day(from), until: day(until) } });
const counted = (e: RoomEntry, days: number, from = 10): RoomEntry => ({ ...e, value: { ...(e.value as object), sum: { from: day(from), days } } });
/** Away since `from` days ago, back in `-back` days. */
const off = (by: string, from: number, back: number, as = by): RoomEntry => ({ id: `a:${as}`, by, value: { name: by, from: day(from), back: day(back) } });
const view = (id: string, states: DayState[], o: Partial<HabitView> = {}): HabitView => ({
  id, name: "Read", every: "day", days: [], times: 0, amount: 1, unit: "", from: day(100), howOften: "Every day", status: "active", today: { due: true, state: "open", amount: 0 },
  week: { done: 0, of: 7 }, run: { count: 0, unit: "days", text: "" }, last30: { done: 0, text: "" }, note: "",
  recent: Array.from({ length: 7 }, (_, i) => ({ date: day(6 - i), state: states[i - (7 - states.length)] ?? "notdone", amount: 0 })), ...o,
});
const links = (...list: Links["list"]): Links => ({ tag: "t1", list });
const link = (habit: string, id: string, o: Partial<Links["list"][number]> = {}) => ({ habit, place: "p", id, since: day(30), made: false, ...o });

describe("a large amount kept together", () => {
  const walk = view("h1", ["done"], { name: "Walk", amount: 10_000, unit: "steps" }), wire = { name: "Walk", every: "day", days: [], times: 0, amount: 999, aim: 10_000, unit: "steps" };
  const write = (entries: RoomEntry[], habit = walk) => wanted({ entries, me: "me", name: "Me", place: "p", links: links(link("h1", "a", { since: day(2), made: true })), habits: [habit], today: TODAY }).filter((op) => op.id === "h:a");
  it("is written so that a Mini of the version before still shows the habit, and read whole here", () => {
    expect(write([])).toEqual([{ op: "set", id: "h:a", value: wire }]);
    expect(entryProblem("h:a", wire)).toBeNull();
    const there: RoomEntry = { id: "h:a", by: "me", value: wire };
    expect(groups([there, m("a", "me")], "me")[0]?.habit).toEqual({ name: "Walk", every: "day", days: [], times: 0, amount: 10_000, unit: "steps" });
    expect(write([there])).toEqual([]);
    expect(write([there], { ...walk, amount: 12_000 })).toEqual([{ op: "set", id: "h:a", value: { ...wire, aim: 12_000 } }]);
    expect(write([there], { ...walk, amount: 8 })).toEqual([{ op: "set", id: "h:a", value: { name: "Walk", every: "day", days: [], times: 0, amount: 8, unit: "steps" } }]);
  });
  it("is remembered whole for telling what changed", () => {
    const list = links(link("h1", "a", { seen: sharedOf(walk) }));
    expect(LINKS.pack(list)).toMatchObject({ list: [{ seen: { amount: 999, aim: 10_000 } }] });
    expect(parseLinks(LINKS.pack(list))).toEqual(list);
  });
});

describe("a day to start on", () => {
  const s = (id: string, ahead: number, by = "asha"): RoomEntry => ({ id: `s:${id}`, by, value: { from: day(-ahead) } });
  const at = (o: { entries: RoomEntry[]; habits: HabitView[]; made?: boolean }) => wanted({ entries: o.entries, me: "me", name: "Me", place: "p", links: links(link("h1", "a", { since: day(2), made: o.made ?? true })), habits: o.habits, today: TODAY }).map((op) => [op.op, op.id, op.op === "set" ? op.value : null]);
  it("is only of who shared it, and is over once it has come", () => {
    expect(entryProblem("s:a", { from: day(-3) })).toBeNull(); expect(entryProblem("s:a", { from: "soon" })).not.toBeNull();
    const [mine] = groups([h("a"), m("a", "asha"), s("a", 3)], "me"), [other] = groups([h("a"), m("a", "asha"), s("a", 3, "ben")], "me");
    expect(mine && startsOn(mine, TODAY)).toBe(TODAY + 3); expect(mine && startsOn(mine, TODAY + 3)).toBeUndefined(); expect(other?.start).toBeUndefined();
  });
  it("asks nothing of the week before it, and less of the week it is in", () => {
    // Thursday: they started on Wednesday, so 5 of the 7 days count.
    const g = (ahead: number) => groups([h("a"), goal("a", 14), m("a", "me"), m("a", "asha"), s("a", ahead)], "me")[0] as ReturnType<typeof groups>[number];
    expect(goalNow(g(2), TODAY)).toBeUndefined(); expect(goalNow(g(-1), TODAY)).toBe(10); expect(goalNow(g(-3), TODAY)).toBe(14); expect(goalNow(g(-30), TODAY)).toBe(14); expect(noteWith(g(2), TODAY, NOW)).toBe("with asha");
  });
  it("follows the habit of who shared it while it is to come, and stays once it has", () => {
    const all = (since: string) => ({ name: "Me", since, done: [] as string[] }), to = view("h1", ["done"], { from: day(-3), status: "later" }), was = [h("a", {}, "me"), s("a", 3, "me")];
    expect(at({ entries: [], habits: [to] })).toEqual([["set", "s:a", { from: day(-3) }], ["set", "m:a:t1:me", all(day(-3))], ["set", "h:a", read]]);
    expect(at({ entries: was, habits: [{ ...to, status: "paused" }] })).toEqual([["set", "m:a:t1:me", all(day(-3))]]);
    expect(at({ entries: was, habits: [view("h1", [], { from: day(0) })] })).toEqual([["del", "s:a", null], ["set", "m:a:t1:me", all(day(2))]]);
    expect(at({ entries: [h("a", {}, "me"), s("a", 0, "me")], habits: [view("h1", ["done", "done"])] })).toEqual([["set", "m:a:t1:me", { ...all(day(0)), done: [day(0)] }]]);
    // Whose habit it is not says nothing about the day, whatever theirs is.
    expect(at({ entries: [h("a"), s("a", 3)], habits: [{ ...to, from: day(-1) }], made: false })).toEqual([["set", "m:a:t1:me", all(day(-3))]]);
  });
});

describe("what may be in the room", () => {
  it("takes the kinds it knows and nothing else", () => {
    for (const e of [h("a"), h("a", { every: "days", days: ["mon"] }), h("a", { every: "week", times: 3 }), m("a", "x", [0, 1]), c("a", "x", "y"), goal("a", 12), n("a", "x", "Two chapters"), off("x", 1, -3), t("a", "x", NOW, "The gate"), t("a", "x", NOW), i("a", "x", "y", NOW)]) expect(entryProblem(e.id, e.value)).toBeNull();
    for (const [id, value] of [["x:a", read], ["h:a", { ...read, name: " " }], ["h:a", { ...read, every: "days" }], ["h:a", { ...read, every: "week" }], ["h:a", { ...read, amount: 0 }], ["h:a", { ...read, name: "x".repeat(61) }],
      ["m:a:t:x", { name: "x", since: "soon", done: [] }], ["m:a:t:x", { name: "x", since: day(1), done: Array(8).fill(day(0)) }], ["m:a:t:x", { name: "x", since: day(1), done: ["2026-02-31"] }], ["c:a:x:y", { name: "x" }], ["n:a:x", { day: day(0), text: " " }], ["n:a:x", { day: day(0), text: "x".repeat(141) }], ["n:a:x", { day: "soon", text: "x" }], ["h:a", null], ["a:x", { name: "x", from: day(0), back: day(0) }], ["a:x", { name: "x", from: day(0) }], ["g:a", { times: 0 }], ["g:a", { times: 1000 }], ["g:a", { times: 2.5 }], ["t:a:x", { at: "soon" }], ["t:a:x", { at: 1.5 }], ["t:a:x", { at: NOW, place: "x".repeat(61) }], ["i:a:x:y", {}]] as const) expect(entryProblem(id, value), id).not.toBeNull();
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
    expect(noteWith(g as never, TODAY, NOW)).toBe("with ben, 4 of 5 together this week");
    expect(goalWords(4, 5)).toBe("4 of 5 this week, between you");
    expect(goalWords(5, 5)).toBe("You reached 5 this week, between you");
    expect(goalWords(7, 5)).toBe("You reached 5 this week, between you, and went on to 7");
  });
  it("knows who is away, and asks less of the week for the days they are", () => {
    const g = (habit: Partial<SharedHabit>, times: number, ...e: RoomEntry[]) => groups([h("a", habit), goal("a", times), m("a", "me"), m("a", "ben"), ...e], "me")[0] as never;
    expect(awayNow(g({}, 14, off("ben", 0, -4)), TODAY).map((p) => p.name)).toEqual(["ben"]);
    for (const e of [off("ben", 9, 0), off("zoe", 0, -4), off("zoe", 0, -4, "ben"), off("ben", -2, -4)]) expect(awayNow(g({}, 14, e), TODAY)).toEqual([]);
    // Thursday to Sunday, 4 of the 14 days there are.
    expect(goalNow(g({}, 14, off("ben", 0, -4)), TODAY)).toBe(10); expect(goalNow(g({}, 7, off("ben", 0, -30)), TODAY)).toBe(5); expect(goalNow(g({}, 14), TODAY)).toBe(14);
    // Back since today: Tuesday and Wednesday were still days away. Last week's do not count.
    expect(goalNow(g({}, 14, off("ben", 2, 0)), TODAY)).toBe(12); expect(goalNow(g({}, 14, off("ben", 9, 3)), TODAY)).toBe(14);
    expect(goalNow(g({ every: "days", days: ["mon", "fri"] }, 4, off("ben", 0, -4)), TODAY)).toBe(3); expect(goalNow(g({ every: "week", times: 7 }, 14, off("ben", 0, -4)), TODAY)).toBe(10);
    expect(goalNow(g({}, 2, off("ben", 9, -9), off("me", 9, -9)), TODAY)).toBe(1); expect(noteWith(g({}, 14, off("ben", 0, -4)), TODAY, NOW)).toBe("with ben, 0 of 10 together this week");
  });
  it("adds up what they did until the last day they agreed on, and names nobody", () => {
    const g = (...e: RoomEntry[]) => groups([h("a"), counted(m("a", "me"), 4), counted(m("a", "ben"), 3), ...e], "me")[0] as never;
    expect(endWords(g(), TODAY)).toBeNull(); expect(untilWords(g(), TODAY)).toBe("");
    expect(endWords(g(end("a", -7)), TODAY)).toEqual({ when: "Until Thursday 31 December, 7 days left.", came: "Done 7 times between you so far." });
    expect(endWords(g(end("a", -1)), TODAY)?.when).toBe("Until Friday 25 December, 1 day left."); expect(endWords(g(end("a", 0)), TODAY)?.when).toBe("Today is the last day.");
    expect(endWords(g(end("a", 1)), TODAY)).toEqual({ when: "You kept it together until Wednesday 23 December.", came: "Done 7 times between you." });
    expect(noteWith(g(end("a", -7)), TODAY, NOW)).toBe("with ben, until 31 December"); expect(noteWith(g(end("a", 1)), TODAY, NOW)).toBe("with ben, done 7 times together");
    expect(noteWith(g(end("a", -7), goal("a", 5)), TODAY, NOW)).toBe("with ben, 0 of 5 together this week");
    // Counted from another day, it is not part of this. Nobody can have done it on more days than there were.
    expect(endWords(g(end("a", -7, 3)), TODAY)?.came).toBe(""); expect(endWords(g(end("a", 9), counted(m("a", "zoe"), 90)), TODAY)?.came).toBe("Done 6 times between you.");
    // A person's two computers are one person.
    expect(endWords(g(end("a", 1), counted(m("a", "ben", [], { tag: "t2" }), 5)), TODAY)?.came).toBe("Done 9 times between you.");
  });
  it("counts the days done in between only, and none from before the person joined", () => {
    const days = [12, 10, 8, 5, 2, 0].map((b) => ({ date: day(b), state: b === 5 ? "skipped" : "done" })), at = (from: number, until: number, since: number) => countFor({ from: TODAY - from, until: TODAY - until }, day(since), days);
    expect(at(10, 2, 30)).toEqual({ from: day(10), days: 3 }); expect(at(10, 2, 9)).toEqual({ from: day(10), days: 2 }); expect(at(10, -5, 30).days).toBe(4);
  });
  it("knows how often it is when everybody does it as often as they mean to", () => {
    const most = (habit: Partial<SharedHabit>) => mostInWeek(groups([h("a", habit), m("a", "x"), m("a", "y")], undefined)[0] as never);
    expect([most({}), most({ every: "days", days: ["mon", "thu"] }), most({ every: "week", times: 3 })]).toEqual([14, 4, 6]);
  });
  it("says who, in a line that stays short", () => {
    expect(names(["Asha", "Ben", "Cara"])).toBe("Asha, Ben and Cara");
    expect(names(["Asha", "Ben", "Cara", "Dov", "Eve"])).toBe("Asha, Ben and 3 others");
    expect(oftenOf({ ...read, every: "days", days: ["fri", "mon"], amount: 20, unit: "pages" })).toBe("Mon and Fri, 20 pages");
    const note = (...e: RoomEntry[]) => { const g = groups([h("a"), m("a", "me", [0]), ...e], "me")[0]; return g && noteWith(g, TODAY, NOW); };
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
  it("says how many days it was only while there is a last day, and leaves a count it does not know yet", () => {
    const l = links(link("h1", "a")), habits = [view("h1", ["done"])], me = { ...m("a", "me", [0]), value: { name: "Me", since: day(30), done: [day(0)] } };
    const say = (entries: RoomEntry[], days?: number, from = 10) => wanted({ entries, me: "me", name: "Me", place: "p", links: l, habits, today: TODAY, ...(days === undefined ? {} : { counts: new Map([["a", { from: day(from), days }]]) }) });
    expect(say([h("a"), me], 4)).toEqual([]);
    expect(say([h("a"), me, end("a", -7)], 4)).toMatchObject([{ id: "m:a:t1:me", value: { sum: { from: day(10), days: 4 } } }]);
    expect(say([h("a"), counted(me, 4), end("a", -7)])).toEqual([]); expect(say([h("a"), counted(me, 4), end("a", -7)], 4)).toEqual([]); expect(say([h("a"), counted(me, 4), end("a", -7)], 9, 40)).toEqual([]);
    expect(say([h("a"), counted(me, 4)], 4)).toEqual([{ op: "set", id: "m:a:t1:me", value: me.value }]);
    expect(wanted({ entries: [h("a"), counted(me, 4), end("a", -7)], me: "me", name: "Me", place: "p", links: links(), habits, today: TODAY }).map((o) => o.id)).toEqual(["m:a:t1:me", "h:a", "u:a"]);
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
  it("remembers the days in a row they kept it going between them, names nobody, and forgets it with the habit", () => {
    const l = links(link("h1", "a")), done = (...on: number[]) => [view("h1", Array.from({ length: 7 }, (_, i): DayState => (on.includes(6 - i) ? "done" : "notdone")))];
    const others = m("a", "asha", [1, 3, 5]), row = (from: number, to: number): RoomEntry => ({ id: "r:a", by: "asha", value: { from: day(from), to: day(to) } });
    const said = (entries: RoomEntry[]) => rowWords(groups(entries, "me")[0] as never, TODAY);
    expect(entryProblem("r:a", { from: day(3), to: day(0) })).toBeNull(); for (const bad of [{ from: day(0), to: day(3) }, { from: day(9) }, { from: "2001-01-01", to: day(0) }]) expect(entryProblem("r:a", bad)).not.toBeNull();
    const room = settle([h("a"), others, m("a", "me", [2, 0], { name: "Me" })], l, done(0, 2));
    // Their own days first, and the run once those are there for everybody.
    expect(ops([h("a"), others], l, done(0, 2)).map((o) => o.id)).toEqual(["m:a:t1:me"]);
    expect(room.find((e) => e.id === "r:a")).toEqual({ id: "r:a", by: "me", value: { from: day(3), to: day(0) } }); expect(said(room)).toBe("4 days in a row");
    expect(said([h("a"), others, m("a", "me", [0, 2, 4, 6]), row(30, 1)])).toBe("31 days in a row");
    expect(noteWith(groups(room, "me")[0] as never, TODAY, NOW)).toBe("with asha");
    // One person alone has their own run for that.
    expect(said([h("a"), m("a", "me", [0, 1, 2, 3])])).toBe(""); expect(settle([h("a")], l, done(0, 1, 2)).some((e) => e.id === "r:a")).toBe(false);
    expect(settle([h("a"), m("a", "me", [0]), row(3, 0)], links(), [])).toEqual([]);
  });
  it("takes its own word of being away back after that week, or when nothing is kept here any more", () => {
    const l = links(link("h1", "a")), habits = [view("h1", ["done"])], room = settle([h("a")], l, habits);
    for (const e of [off("me", 0, -4), off("me", 2, 1), off("asha", 30, 20)]) expect(ops([...room, e], l, habits)).toEqual([]);
    expect(ops([...room, off("me", 9, 3)], l, habits)).toEqual([{ op: "del", id: "a:me" }]);
    expect(ops([...room, off("me", 0, -4)], links(), habits).map((o) => o.id)).toContain("a:me");
    expect(ops([h("a"), m("a", "me", [], { tag: "t2" }), off("me", 0, -4)], links(), habits)).toEqual([]);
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

describe("a time to do it together", () => {
  const base = [h("a"), m("a", "me"), m("a", "ben"), m("a", "cy")], at = NOW + 8 * HOUR;
  const see = (...more: RoomEntry[]) => { const [g] = groups([...base, ...more], "me"); if (!g) throw new Error("no habit"); return g; };
  const words = (...more: RoomEntry[]) => meetsNow(see(...more), NOW).map(meetWords);

  it("says whose idea it was and who is in, and counts nobody for another time than the one that stands", () => {
    expect(words(t("a", "ben", at))).toEqual(["ben suggested it."]);
    expect(words(t("a", "ben", at), i("a", "ben", "cy", at))).toEqual(["ben suggested it, and cy is in."]);
    expect(words(t("a", "ben", at), i("a", "ben", "cy", at), i("a", "ben", "me", at))).toEqual(["ben suggested it, and cy and you are in."]);
    expect(words(t("a", "ben", at + HOUR), i("a", "ben", "cy", at))).toEqual(["ben suggested it."]);
    expect(words(t("a", "me", at), i("a", "me", "ben", at), i("a", "me", "cy", at))).toEqual(["You suggested it, and ben and cy are in."]);
  });
  it("trusts who the Portal says wrote it, and shows only people who keep it", () => {
    expect(words(t("a", "mallory", at, undefined, "ben"), t("a", "zoe", at))).toEqual([]);
    expect(words(t("a", "ben", at), i("a", "ben", "mallory", at, "cy"), i("a", "ben", "zoe", at), i("a", "ben", "ben", at))).toEqual(["ben suggested it."]);
    expect(see(t("a", "ben", at, "The \u202Egate\n")).meets[0]?.place).toBe("The gate");
  });
  it("comes soonest first, is gone an hour after it starts, and never shows one from far off", () => {
    const all = see(t("a", "ben", at), t("a", "cy", NOW + HOUR), t("a", "me", NOW + 30 * 24 * HOUR));
    expect(meetsNow(all, NOW).map((x) => x.name)).toEqual(["cy", "ben"]);
    expect(meetsNow(all, NOW + 2 * HOUR - 1).map((x) => x.name)).toEqual(["cy", "ben"]);
    expect(meetsNow(all, NOW + 2 * HOUR).map((x) => x.name)).toEqual(["ben"]);
    expect(nextChange([at, NOW + HOUR], NOW)).toBe(NOW + HOUR); expect(nextChange([NOW + HOUR], NOW + HOUR)).toBe(NOW + 2 * HOUR); expect(nextChange([NOW + HOUR], NOW + 2 * HOUR)).toBeUndefined();
  });
  it("is said in words, on the person's own clock", () => {
    const on = (d: number, hour: number) => whenWords(new Date(2026, 11, d, hour, 30).getTime(), NOW).replace(/\s?[AP]M/, "");
    expect([on(24, 10), on(25, 7), on(28, 7), on(31, 7), on(24, 8)]).toEqual(["today at 10:30", "tomorrow at 7:30", "on Monday at 7:30", "on Thursday 31 December at 7:30", "since 8:30"]);
  });
  it("starts the dialog at a full hour that leaves time to get ready, and not at night", () => {
    const first = (hour: number, minute: number) => { const d = new Date(firstTime(new Date(2026, 11, 24, hour, minute).getTime())); return [d.getDate(), d.getHours(), d.getMinutes()]; };
    expect([first(9, 0), first(9, 40), first(20, 10), first(21, 0), first(23, 45), first(2, 0)]).toEqual([[24, 10, 0], [24, 11, 0], [24, 21, 0], [25, 9, 0], [25, 9, 0], [24, 9, 0]]);
  });
  it("starts the dialog the next morning when the next full hour is midnight, also over a year's end", () => {
    const first = (month: number, date: number, hour: number, minute: number) => { const d = new Date(firstTime(new Date(2026, month, date, hour, minute).getTime())); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]; };
    expect([first(11, 24, 22, 29), first(11, 24, 22, 30), first(11, 24, 23, 29), first(11, 31, 23, 0)]).toEqual([[2026, 12, 25, 9], [2026, 12, 25, 9], [2026, 12, 25, 9], [2027, 1, 1, 9]]);
  });
  it("stands in the list while it needs an answer or is near, before a cheer", () => {
    const note = (...more: RoomEntry[]) => noteWith(see(m("a", "me", [0]), c("a", "me", "cy"), ...more), TODAY, NOW).replace(/\s?[AP]M/, "");
    expect(note(t("a", "ben", at))).toBe("ben suggests doing it together today at 5:00");
    expect(note(t("a", "ben", at), i("a", "ben", "me", at))).toBe("together today at 5:00 with ben");
    expect(note(t("a", "me", at))).toBe("you suggested doing it together today at 5:00");
    expect(note(t("a", "me", at), i("a", "me", "ben", at))).toBe("together today at 5:00 with ben");
    expect(note(t("a", "ben", at + 72 * HOUR), i("a", "ben", "me", at + 72 * HOUR))).toBe("cy cheered you on");
  });
  it("leaves the room a day after it is over, with a time that is no more, or with the person who stops keeping it", () => {
    const ops = (now: number, l = links(link("one", "a")), bens = at) => wanted({ entries: [...base, t("a", "me", at), t("a", "ben", bens), i("a", "ben", "me", at)], me: "me", name: "me", place: "p", links: l, habits: [view("one", [])], today: TODAY, now }).filter((o) => /^[ti]:/.test(o.id)).map((o) => [o.op, o.id]);
    expect(ops(NOW)).toEqual([]);
    expect(ops(at + 25 * HOUR)).toEqual([["del", "t:a:me"], ["del", "i:a:ben:me"]]);
    expect(ops(NOW, undefined, at + HOUR)).toEqual([["del", "i:a:ben:me"]]);
    expect(ops(NOW, links())).toEqual([["del", "t:a:me"], ["del", "i:a:ben:me"]]);
  });
});
