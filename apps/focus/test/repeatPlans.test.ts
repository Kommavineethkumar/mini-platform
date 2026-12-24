// Plans that repeat: what an entry may say, who is in which time, and what a person's own Focus keeps in order.
import { describe, expect, it } from "vitest";
import { comingRows, dueRow, inValue, nextPlanChange, noMorePlans, planProblem, planRows, dayInLine, whenWords } from "../src/focusTogether";
import { answered, answerId, orphansOf, plansProblem, renewOf, repeatRows, seriesId, sorted, spentOf, type AnswerValue, type PlansEntry, type SeriesValue } from "../src/repeatPlans";
import { addDays, repeatFrom, WEEKDAYS } from "../src/repeating";

const MIN = 60_000, DAY = 86_400_000, ms = (s: string) => Date.parse(`${s}Z`);
// A Wednesday. The plan is 9:30 on weekdays in UTC.
const NOW = ms("2026-06-03T12:00"), THU = ms("2026-06-04T09:30"), FRI = THU + DAY;
const plan = (o: Partial<SeriesValue> & { by?: string; tag?: string } = {}): PlansEntry => {
  const { by = "asha", tag = "p1", ...v } = o;
  return { id: seriesId(tag, by), by, at: NOW - DAY, value: { at: 570, days: WEEKDAYS, zone: "UTC", first: "2026-06-01", minutes: 45, skip: [], words: "", name: "Asha", ...v } };
};
const says = (by: string, v: Partial<AnswerValue> = {}, o: { tag?: string; at?: number; id?: string; pending?: true } = {}): PlansEntry =>
  ({ id: o.id ?? answerId(o.tag ?? "p1", by), by, at: o.at ?? NOW - 1000, value: { of: "asha", days: [], name: by, ...v }, ...(o.pending ? { pending: o.pending } : {}) });
const every = (by: string, o: Parameters<typeof says>[2] = {}, days: string[] = []) => says(by, { since: "2026-06-01", days }, o);
const rows = (e: PlansEntry[], me = "me", now = NOW) => repeatRows(e, me, now);

describe("what is in the room", () => {
  it("takes a plan and an answer as they are written, and nothing else", () => {
    const { value } = plan(), answer = every("ben").value;
    expect([plansProblem("every.p1:asha", value), plansProblem("in.p1:ben", answer), plansProblem("in.p1:ben", says("ben", { days: ["2026-06-04"] }).value)]).toEqual([null, null, null]);
    for (const [bad, why] of [[null, "not a plan"], [{ ...value, at: 1440 }, "at"], [{ ...value, days: [] }, "days"], [{ ...value, days: [2, 1] }, "days"], [{ ...value, zone: "Mars/Base" }, "zone"], [{ ...value, first: "2026-02-30" }, "first"], [{ ...value, minutes: 5 }, "minutes"],
      [{ ...value, skip: ["soon"] }, "skip"], [{ ...value, skip: Array.from({ length: 21 }, (_, i) => addDays("2026-06-01", i)) }, "skip"], [{ ...value, words: " x " }, "words"], [{ ...value, name: "n".repeat(201) }, "name"]] as const) expect(plansProblem("every.p1:asha", bad)).toBe(why);
    for (const [bad, why] of [[7, "not an answer"], [{ ...answer, of: "" }, "of"], [{ ...answer, since: "today" }, "since"], [{ ...answer, days: Array(9).fill("2026-06-04") }, "days"], [{ ...answer, days: {} }, "days"], [{ ...answer, name: 1 }, "name"]] as const) expect(plansProblem("in.p1:ben", bad)).toBe(why);
    // Plans for one time are read as before.
    expect(plansProblem("p1:asha", inValue({ start: THU, minutes: 45, words: "" }, "Asha"))).toBeNull();
    expect(plansProblem("later.p1:asha", value)).toBe("id");
  });
  it("is nothing to an older Focus, which refuses the ids", () => {
    // `planProblem` is the check Focus 0.10 has for the whole room.
    for (const e of [plan(), every("ben")]) expect(planProblem(e.id, e.value)).toBe("id");
    const both = [plan(), every("ben"), { id: "p2:ben", by: "ben", at: NOW, value: inValue({ start: THU, minutes: 45, words: "" }, "Ben") }];
    expect(planRows(sorted(both).once, "me", NOW).map((r) => r.tag)).toEqual(["p2"]);
    expect(rows(both).map((r) => r.tag)).toEqual(["p1"]);
  });
});

describe("the lines", () => {
  it("are the next time, with whoever is in it: the planner first, then by name", () => {
    const [row, ...more] = rows([plan({ words: "Writing hour" }), every("zoe"), every("cara", {}, ["2026-06-04"]), says("ben", { days: ["2026-06-04"] }), says("dov", { days: ["2026-06-02"] }), every("asha"), every("me", { pending: true })]);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ start: THU, end: THU + 45 * MIN, minutes: 45, words: "Writing hour", names: ["asha", "ben", "zoe"], me: true, first: false, waiting: true, series: { my: "every", days: WEEKDAYS, date: "2026-06-04", alone: false, skipped: [] } });
  });
  it("know what the person said of this time", () => {
    const my = (...e: PlansEntry[]) => { const r = rows([plan(), every("ben"), ...e])[0]; return [r?.me, r?.series?.my]; };
    expect([my(), my(every("me")), my(every("me", {}, ["2026-06-04"])), my(says("me", { days: ["2026-06-04"] })), my(says("me", { days: ["2026-06-03"] }))]).toEqual([[false, "none"], [true, "every"], [false, "skipped"], [true, "once"], [false, "none"]]);
    // In from the day they said it on, so nothing is due that was on already.
    expect(rows([plan(), says("me", { since: "2026-06-04" })], "me", ms("2026-06-03T09:40")).map((r) => [r.series?.date, r.me])).toEqual([["2026-06-03", false], ["2026-06-04", true]]);
  });
  it("one that nobody is in shows to its planner alone", () => {
    expect(rows([plan()])).toEqual([]);
    expect(rows([plan()], "asha")).toMatchObject([{ first: true, me: false, series: { my: "none", alone: true } }]);
    expect(rows([plan(), says("ben", { days: ["2026-06-01"] })])).toEqual([]);
  });
  it("nobody can speak for someone else, or plan in their name", () => {
    expect(rows([plan(), every("ben"), every("mallory", { id: answerId("p1", "cara") })])[0]?.names).toEqual(["ben"]);
    expect(rows([{ ...plan(), by: "mallory" }, every("ben")])).toEqual([]);
    // The same tag with another planner is another plan.
    expect(rows([plan(), plan({ by: "mallory", at: 600 }), every("ben")]).map((r) => r.series?.of)).toEqual(["asha"]);
  });
  it("leave out a person whose Focus has not been open for weeks, and what is absurdly far off", () => {
    expect(rows([plan(), every("ben"), every("gone", { at: NOW - 36 * DAY })])[0]?.names).toEqual(["ben"]);
    expect(rows([plan({ first: "2099-01-01" }), every("ben")])).toEqual([]);
  });
  it("a day left out for everyone is no line, and the next one says so", () => {
    expect(rows([plan({ skip: ["2026-06-04"] }), every("ben")])).toMatchObject([{ start: FRI, series: { skipped: [{ date: "2026-06-04", start: THU }] } }]);
  });
  it("while it is on there is a line for that time and one for the next, and it is due as any other plan is", () => {
    const now = THU + 5 * MIN, both = rows([plan(), every("ben"), every("me")], "me", now);
    expect(both.map((r) => r.start)).toEqual([THU, FRI]);
    expect(comingRows(both, now).map((r) => r.start)).toEqual([FRI]);
    expect(dueRow(both, now, null)?.start).toBe(THU);
    expect(dueRow(both, now, THU + MIN)).toBeUndefined();
    expect(dueRow(both, THU + 36 * MIN, null)).toBeUndefined();
    expect(dueRow(rows([plan(), every("ben"), every("me", {}, ["2026-06-04"])], "me", now), now, null)).toBeUndefined();
    expect(dueRow(rows([plan({ skip: ["2026-06-04"] }), every("me")], "me", now), now, null)).toBeUndefined();
  });
  it("change by themselves when a time begins, ends, or is one that was left out", () => {
    const r = rows([plan({ skip: ["2026-06-04"] }), every("ben")], "me", THU - MIN);
    expect(nextPlanChange(r, THU - MIN)).toBeLessThanOrEqual(THU);
  });
  it("count as one plan each, whoever is in", () => {
    const three = ["a", "b", "c"].map((tag) => plan({ tag }));
    expect(noMorePlans(rows([...three.slice(1)], "asha"))).toBeNull();
    expect(noMorePlans(rows(three, "asha"))).toBe("mine");
    expect(noMorePlans(rows(three, "me"))).toBeNull();
  });
});

describe("what a person says", () => {
  const o = { of: "asha", date: "2026-06-04", name: "Me", today: "2026-06-03" };
  it("is one short entry, whatever was said before", () => {
    const all = answered(undefined, "every", o), out = answered(all ?? undefined, "skip", o);
    expect(all).toEqual({ of: "asha", since: "2026-06-04", days: [], name: "Me" });
    expect(out).toEqual({ ...all, days: ["2026-06-04"] });
    expect(answered(out ?? undefined, "every", o)).toEqual(all);
    expect(answered(all ?? undefined, "out", o)).toBeNull();
    const once = answered(undefined, "once", o);
    expect(once).toEqual({ of: "asha", days: ["2026-06-04"], name: "Me" });
    expect(answered(once ?? undefined, "every", o)).toEqual(all);
    expect(answered(once ?? undefined, "skip", o)).toBeNull();
  });
  it("keeps the time that is on now when the next one is changed", () => {
    const today = { of: "asha", days: ["2026-06-03"], name: "Me" };
    expect(answered(today, "once", o)?.days).toEqual(["2026-06-03", "2026-06-04"]);
    expect(answered(today, "every", o)).toMatchObject({ since: "2026-06-03", days: [] });
  });
  it("does not grow", () => {
    let a: AnswerValue | undefined;
    for (let d = "2026-06-04", i = 0; i < 60; i++, d = addDays(d, 1)) {
      a = answered(a, i === 0 ? "every" : "skip", { ...o, date: d, today: addDays(d, -1) }) ?? undefined;
      expect(plansProblem("in.p1:me", a)).toBeNull();
      expect(a?.days.length).toBeLessThanOrEqual(3);
    }
    expect(a?.since).toBe("2026-06-04");
  });
});

describe("what is kept in order, only one's own", () => {
  it("answers whose days have passed", () => {
    const e = [plan(), says("me", { days: ["2026-06-01"] }), says("ben", { days: ["2026-06-01"] }), says("me", { days: ["2026-06-04"] }, { tag: "p2" }), plan({ tag: "p2" })];
    expect(spentOf(e, "me", NOW)).toEqual(["in.p1:me"]);
    expect(spentOf([plan(), every("me")], "me", NOW + 300 * DAY)).toEqual([]);
  });
  it("answers to a plan that has stopped", () => {
    expect(orphansOf([plan(), every("me"), every("me", { tag: "p9" }), every("ben", { tag: "p9" })], "me")).toEqual(["in.p9:me"]);
  });
  it("being in is said again after a week, with the name of now", () => {
    expect(renewOf([plan(), every("me", { at: NOW - 6 * DAY }), every("ben", { at: NOW - 8 * DAY })], "me", "Me", NOW)).toEqual([]);
    expect(renewOf([plan(), every("me", { at: NOW - 8 * DAY }, ["2026-05-29", "2026-06-04"])], "me", "New name", NOW)).toEqual([{ id: "in.p1:me", value: { of: "asha", since: "2026-06-01", days: ["2026-06-04"], name: "New name" } }]);
  });
});

it("a form's days and time make a plan from its next time on", () => {
  const form = { time: "09:30", days: [5, 3], minutes: 45, zone: "UTC" };
  // Today's has passed.
  expect(repeatFrom(form, NOW)).toEqual({ repeat: { at: 570, days: [3, 5], zone: "UTC", first: "2026-06-05", minutes: 45, skip: [] }, start: FRI });
  expect(repeatFrom({ ...form, time: "12:30" }, NOW)?.repeat.first).toBe("2026-06-03");
  expect([repeatFrom({ ...form, days: [] }, NOW), repeatFrom({ ...form, time: "" }, NOW)]).toEqual([null, null]);
});

it("a day a week off or more is said with its date", () => {
  const at = (d: number) => new Date(2026, 5, d, 9).getTime(), now = new Date(2026, 5, 3, 12).getTime();
  expect([dayInLine(at(3), now), dayInLine(at(4), now), dayInLine(at(9), now), dayInLine(at(10), now)].map((w) => /\d/.test(w))).toEqual([false, false, false, true]);
  expect(whenWords(at(4), now, () => "9:00")).toBe("Tomorrow at 9:00");
  expect(whenWords(at(10), now, () => "9:00")).toMatch(/\d.* at 9:00$/);
});
