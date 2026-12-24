// Looking after a plan that repeats: changing it from its next time on, who plans it, and what each person is told.
import { describe, expect, it } from "vitest";
import { dueRow, inValue, planProblem } from "../src/focusTogether";
import { changedPlan, handedPlan, newsWords, WAS_MAX, type PlanForm } from "../src/planCare";
import { acknowledged, answered, answerId, keeperOf, mayTake, plansProblem, repeatRows, seriesId, type AnswerValue, type PlansEntry, type SeriesValue } from "../src/repeatPlans";
import { addDays, isDate, momentOf, WEEKDAYS } from "../src/repeating";

const MIN = 60_000, DAY = 86_400_000, ms = (s: string) => Date.parse(`${s}Z`), clock = (t: number) => new Date(t).toISOString().slice(11, 16);
// A Wednesday. The plan is 9:30 on weekdays in UTC, for 45 minutes.
const NOW = ms("2026-06-03T12:00"), EARLY = ms("2026-06-03T08:00"), ON = ms("2026-06-03T09:40"), THU = ms("2026-06-04T09:30");
const PLAN: SeriesValue = { at: 570, days: WEEKDAYS, zone: "UTC", first: "2026-06-01", minutes: 45, skip: [], words: "", name: "Asha" };
const FORM: PlanForm = { time: "09:30", days: WEEKDAYS, minutes: 45, words: "" };
const change = (v: SeriesValue, form: Partial<PlanForm>, now = NOW, here = "UTC", keeper = "asha") => {
  const to = changedPlan(v, { ...FORM, ...form }, { keeper, name: v.name, now, here });
  if (!to) throw new Error("No plan");
  expect(plansProblem("every.p1:asha", to.value)).toBeNull();
  return to;
};
const entry = (value: SeriesValue, by = "asha", at = NOW): PlansEntry => ({ id: seriesId("p1", "asha"), by, at, value });
const says = (by: string, v: Partial<AnswerValue> = { since: "2026-06-01" }, at = NOW - DAY): PlansEntry => ({ id: answerId("p1", by), by, at, value: { of: "asha", days: [], name: by, ...v } });
const rows = (e: PlansEntry[], me = "me", now = NOW) => repeatRows(e, me, now);
const told = (e: PlansEntry[], me = "me", now = NOW) => { const r = rows(e, me, now).at(-1); return r?.series?.news && newsWords(r.series.news, { start: r.start, days: r.series.days, minutes: r.minutes }, clock).map((p) => p.text).join(""); };

describe("changing a plan", () => {
  it("is from its next time on, and never a second time on a day that had one", () => {
    // Before today's: today at ten. Once it has begun, and once it is over: tomorrow, also for a time that is still to come today.
    expect(change(PLAN, { time: "10:00" }, EARLY).start).toBe(ms("2026-06-03T10:00"));
    expect(change(PLAN, { time: "10:00" }, ON).start).toBe(ms("2026-06-04T10:00"));
    expect(change(PLAN, { time: "16:00" }, NOW).start).toBe(ms("2026-06-04T16:00"));
    // Not on the day it is moved to when that time has passed there.
    expect(change(PLAN, { time: "07:00" }, EARLY)).toMatchObject({ start: ms("2026-06-04T07:00"), value: { first: "2026-06-04" } });
    // Changed again the same day, to an earlier day than the first change had.
    const weekly = change(PLAN, { days: [1] }).value;
    expect(weekly.first).toBe("2026-06-08");
    expect(change(weekly, { days: [4], time: "16:00" }).start).toBe(ms("2026-06-04T16:00"));
    expect(change(change(PLAN, { days: [1] }, NOW).value, { days: [3], time: "16:00" }, NOW).start).toBe(ms("2026-06-10T16:00"));
  });
  it("leaves the time that is on as it was, for whoever is in it, until it ends", () => {
    const { value } = change(PLAN, { time: "10:00", days: [1, 2, 4], minutes: 25, words: "Reading" }, ON), e = [entry(value), says("ben"), says("me", { days: ["2026-06-03"] }), says("cara")];
    expect(rows(e, "me", ON)).toMatchObject([{ start: ms("2026-06-03T09:30"), end: ms("2026-06-03T10:15"), minutes: 45, words: "", me: true, names: ["ben", "cara"], series: { date: "2026-06-03", my: "once" } }, { start: ms("2026-06-04T10:00"), minutes: 25, words: "Reading", me: false, names: ["ben", "cara"] }]);
    expect(dueRow(rows(e, "me", ON), ON, null)?.words).toBe("");
    // It is over at its own end, and does not become the new time of that day.
    expect(rows(e, "ben", ms("2026-06-03T10:16")).map((r) => r.start)).toEqual([ms("2026-06-04T10:00")]);
    // A second change keeps it too.
    expect(rows([entry(change(value, { time: "11:00", days: [1, 2, 4], minutes: 25, words: "" }, ON + 5 * MIN).value), says("ben")], "ben", ON + 6 * MIN)[0]).toMatchObject({ start: ms("2026-06-03T09:30"), minutes: 45 });
    // "Not this time" still counts for it.
    const out = answered(says("ben").value as AnswerValue, "skip", { of: "asha", date: "2026-06-03", name: "ben", today: "2026-06-03", fits: () => true });
    expect(rows([entry(value), says("ben", out ?? {})], "ben", ON)[0]?.me).toBe(false);
    // One that began yesterday, before midnight, goes on too, and today's comes as well.
    const late = { ...PLAN, at: 23 * 60 + 40 }, past = ms("2026-06-04T00:10");
    expect(rows([entry(change(late, { time: "09:00" }, past).value), says("ben")], "ben", past).map((r) => r.start)).toEqual([ms("2026-06-03T23:40"), ms("2026-06-04T09:00")]);
  });
  it("keeps the days that are left out while it still has them", () => {
    const { value } = change({ ...PLAN, skip: ["2026-06-02", "2026-06-04", "2026-06-05"] }, { days: [1, 4] });
    expect(value.skip).toEqual(["2026-06-04"]);
    expect(rows([entry(value), says("ben")], "ben")[0]).toMatchObject({ start: ms("2026-06-08T09:30"), series: { skipped: [{ date: "2026-06-04" }] } });
  });
  it("stays on the clock of the place it was planned in, whoever changes it from wherever", () => {
    // 9:30 in India is 6:00 in Berlin in summer, and 5:00 in winter.
    const india = { ...PLAN, zone: "Asia/Kolkata" }, berlin = { time: "06:00" };
    expect(change(india, { ...berlin, minutes: 25 }, NOW, "Europe/Berlin").value).toMatchObject({ at: 570, days: WEEKDAYS, zone: "Asia/Kolkata", minutes: 25 });
    expect(change(india, { time: "07:00" }, NOW, "Europe/Berlin")).toMatchObject({ start: ms("2026-06-04T05:00"), value: { at: 630, zone: "Asia/Kolkata" } });
    // Sunday to Thursday evening in New York is Monday to Friday in India.
    const evening = { time: "21:00", days: [1, 2, 3, 4, 7] };
    expect(change(india, evening, NOW, "America/New_York")).toMatchObject({ start: ms("2026-06-04T01:00"), value: { at: 390, days: WEEKDAYS, zone: "Asia/Kolkata" } });
  });
  it("is nothing when the form says what the plan is, and none without a time or a day", () => {
    expect(change(PLAN, {})).toEqual({ value: PLAN, start: THU, same: true });
    const o = { keeper: "asha", name: "Asha", now: NOW, here: "UTC" };
    expect([changedPlan(PLAN, { ...FORM, time: "" }, o), changedPlan(PLAN, { ...FORM, days: [] }, o)]).toEqual([null, null]);
  });
  it("does not grow, however often it is changed or handed on", () => {
    let v = PLAN;
    for (let i = 0; i < 40; i++) v = i % 3 ? change(v, { time: `10:${10 + (i % 40)}`, words: "x".repeat(60) }).value : handedPlan(v, "asha", { id: `p${i}`, name: "n".repeat(200) });
    expect(v.was).toHaveLength(WAS_MAX);
    expect([v.turn, plansProblem("every.p1:asha", v)]).toEqual([40, null]);
  });
});

describe("what people said before a change", () => {
  it("in every time stays in every time, also from an earlier day than the one they said it for", () => {
    const friday = change({ ...PLAN, days: [5] }, { days: WEEKDAYS, time: "10:00" }).value;
    // Said on Wednesday, for Friday on. Thursday is one of "every time" now, and still is when it begins.
    const e = [entry(friday), says("me", { since: "2026-06-05" }, NOW - MIN)];
    expect(rows(e)[0]).toMatchObject({ start: ms("2026-06-04T10:00"), me: true, series: { my: "every" } });
    expect(rows(e, "me", ms("2026-06-04T10:05"))[0]).toMatchObject({ me: true, series: { my: "every" } });
    // Said while a time was on, for the next one on: that one is still not theirs.
    expect(rows([entry(PLAN), says("me", { since: "2026-06-04" }, ON)], "me", ON).map((r) => r.me)).toEqual([false, true]);
  });
  it("a word for a day that is not one of its days goes, and is not turned into another", () => {
    const { value } = change(PLAN, { days: [1, 3] });
    const [row] = rows([entry(value), says("asha"), says("me", { since: "2026-06-01", days: ["2026-06-04"] }), says("ben", { days: ["2026-06-04"] })]);
    // "Not Thursday" was for Thursday alone, and "just Thursday" is not "in".
    expect(row).toMatchObject({ start: ms("2026-06-08T09:30"), me: true, names: ["asha"], series: { my: "every", people: [{ id: "asha" }] } });
    // Their next word does not carry it along.
    const o = { of: "asha", date: "2026-06-08", name: "me", today: "2026-06-03", saw: 1, fits: (d: string) => d !== "2026-06-04" };
    expect(answered({ of: "asha", since: "2026-06-01", days: ["2026-06-04"], name: "me" }, "skip", o)).toEqual({ of: "asha", since: "2026-06-01", days: ["2026-06-08"], name: "me", saw: 1 });
    expect(answered({ of: "asha", days: ["2026-06-04"], name: "me" }, "once", o)?.days).toEqual(["2026-06-08"]);
  });
  it("a word for a day that it keeps counts as before", () => {
    const { value } = change(PLAN, { time: "10:00" });
    expect(rows([entry(value), says("asha"), says("me", { since: "2026-06-01", days: ["2026-06-04"] }), says("ben", { days: ["2026-06-04"] })])[0]).toMatchObject({ me: false, names: ["asha", "ben"], series: { my: "skipped" } });
  });
  it("someone who was in on such a day only still reads why they are not in, until they have", () => {
    const { value } = change(PLAN, { days: [1, 3] }), mine: AnswerValue = { of: "asha", days: ["2026-06-04"], name: "me" };
    // Also when nobody else is in.
    expect(rows([entry(value), says("me", mine)])[0]?.series).toMatchObject({ my: "none", news: { out: true, may: true } });
    expect(acknowledged(mine, value, "2026-06-03")).toBeNull();
    expect(acknowledged({ ...mine, since: "2026-06-01" }, value, "2026-06-03")).toEqual({ of: "asha", since: "2026-06-01", days: [], name: "me", saw: 1 });
    expect(rows([entry(value)])).toEqual([]);
  });
});

describe("what a person is told", () => {
  it("is what is different now from what they last knew", () => {
    const one = change(PLAN, { time: "10:00" }).value, two = change(one, { time: "10:00", days: [1, 3], minutes: 25, words: "Reading" }).value;
    expect(told([entry(one), says("me")])).toBe("Asha moved it from 09:30 to 10:00.");
    expect(told([entry(two), says("me")])).toBe("Asha moved it from 09:30, every weekday to 10:00, every Monday and Wednesday, made it 25 min instead of 45 and changed what it is for.");
    expect(told([entry(two), says("me", { since: "2026-06-01", saw: 1 })])).toBe("Asha moved it from every weekday to every Monday and Wednesday, made it 25 min instead of 45 and changed what it is for.");
    expect(told([entry(two), says("me", { since: "2026-06-01", saw: 2 })])).toBeUndefined();
    // There and back again is no news, and whoever changed it knows.
    expect(told([entry(change(one, {}).value), says("me")])).toBeUndefined();
    expect(told([entry(two), says("asha")], "asha")).toBeUndefined();
    // Somebody who is not in was never told otherwise.
    expect(told([entry(two), says("ben")])).toBeUndefined();
  });
  it("after more changes than the plan remembers, only that it changed", () => {
    let v = PLAN;
    for (let i = 0; i <= WAS_MAX; i++) v = change(v, { time: `1${i}:00` }).value;
    expect(told([entry(v), says("me")])).toBe("This plan has changed since you last looked.");
  });
  it("names who has it now, and says what changed without saying who, when more than one had it", () => {
    const ben = handedPlan(change(PLAN, { time: "10:00" }).value, "asha", { id: "ben", name: "Ben" });
    expect(told([entry(handedPlan(PLAN, "asha", { id: "ben", name: "Ben" })), says("me"), says("ben")])).toBe("Ben has this plan now.");
    expect(told([entry(ben), says("me"), says("ben")])).toBe("Ben has this plan now. It was 09:30 before.");
    expect(told([entry(ben), says("ben")], "ben")).toBe("Asha handed you this plan. It was 09:30 before.");
    // By way of somebody else, whom they have not read about yet: it is from the last one who had it.
    expect(told([entry(handedPlan(handedPlan(PLAN, "asha", { id: "cara", name: "Cara" }), "cara", { id: "ben", name: "Ben" }), "cara"), says("ben")], "ben")).toBe("Cara handed you this plan.");
    const back = handedPlan(ben, "ben", { id: "asha", name: "Asha" });
    expect(told([entry(back, "ben"), says("me")])).toBe("This plan has changed. It was 09:30 before.");
    // Whoever had it reads it also when they are not in, for as long as somebody else has it.
    expect(rows([entry(ben, "ben"), says("ben")], "asha")[0]).toMatchObject({ first: false, series: { news: { name: "Ben", may: false } } });
    expect(told([entry(ben, "ben"), says("ben")], "asha")).toBe("Ben has this plan now.");
  });
  it("puts the time it was on the clock of the person who reads it", () => {
    // The page writes the moment as this computer's clock has it; the moment is the old time on the plan's own next day.
    const v = change({ ...PLAN, zone: "Asia/Kolkata" }, { time: "10:00" }, NOW, "Asia/Kolkata").value;
    expect(rows([entry(v), says("me")])[0]?.series?.news?.was).toEqual({ time: momentOf("2026-06-04", 570, "Asia/Kolkata") });
  });
});

describe("who plans it", () => {
  const ben = handedPlan(PLAN, "asha", { id: "ben", name: "Ben" });
  it("may be somebody who is in, once whoever has it is out or has not been here for weeks", () => {
    const may = (e: PlansEntry[], me = "ben") => mayTake(e, seriesId("p1", "asha"), me, NOW);
    expect(may([entry(PLAN), says("asha"), says("ben")])).toBeUndefined();
    expect(may([entry(PLAN), says("ben")])).toBe("out");
    expect(may([entry(PLAN), says("asha", undefined, NOW - 36 * DAY), says("ben")])).toBe("out");
    // In once is in, and out for a day is in. A day that has passed, or that it does not have, is neither.
    expect(may([entry(PLAN), says("asha", { days: ["2026-06-04"] }), says("ben")])).toBeUndefined();
    expect(may([entry(PLAN), says("asha", { since: "2026-06-01", days: ["2026-06-04"] }), says("ben")])).toBeUndefined();
    expect(may([entry(PLAN), says("asha", { days: ["2026-06-01"] }), says("ben")])).toBe("out");
    expect(may([entry(PLAN), says("asha", { days: ["2026-06-06"] }), says("ben")])).toBe("out");
    // Not somebody who is not in, and not whoever has it.
    expect([may([entry(PLAN), says("cara")]), may([entry(PLAN), says("asha")], "asha"), may([])]).toEqual([undefined, undefined, undefined]);
  });
  it("whoever handed it on may have it back until the other has written it", () => {
    const e = (by: string) => [entry(ben, by), says("asha"), says("ben")];
    expect([mayTake(e("asha"), "every.p1:asha", "asha", NOW), mayTake(e("ben"), "every.p1:asha", "asha", NOW), mayTake(e("asha"), "every.p1:asha", "cara", NOW)]).toEqual(["back", undefined, undefined]);
  });
  it("is one person, whom everyone reads the same, and nobody has to say anything again", () => {
    const e = [entry(ben, "ben"), says("asha"), says("ben"), says("cara")];
    expect(keeperOf(e[0] as PlansEntry)).toBe("ben");
    expect(["asha", "ben", "cara", "vic"].map((me) => rows(e, me)[0]).map((r) => [r?.first, r?.series?.planner, (r?.names.length ?? 0) + Number(r?.me)])).toEqual([[false, "Ben", 3], [true, "Ben", 3], [false, "Ben", 3], [false, "Ben", 3]]);
    expect(rows(e, "cara")[0]?.names).toEqual(["ben", "asha"]);
  });
  it("what is written of it is checked, and a plan in somebody's name without that is none", () => {
    const good = { ...ben, last: { date: "2026-06-03", at: 570, minutes: 45, words: "" } };
    expect(plansProblem("every.p1:asha", good)).toBeNull();
    for (const [bad, why] of [[{ keeper: "" }, "keeper"], [{ turn: 0 }, "turn"], [{ was: [{ ...good.was?.[0], days: [] }] }, "was"], [{ was: Array(6).fill(good.was?.[0]) }, "was"], [{ was: [null] }, "was"], [{ last: { ...good.last, date: "soon" } }, "last"], [{ last: 3 }, "last"]] as const) expect(plansProblem("every.p1:asha", { ...good, ...bad })).toBe(why);
    expect(plansProblem("in.p1:me", { of: "asha", days: [], name: "", saw: -1 })).toBe("saw");
    expect(rows([entry(PLAN, "mallory"), says("ben")])).toEqual([]);
  });
});

// What Focus 0.13.0 does with an entry, as it was released: the plan is its writer's own, or it is not there.
describe("for a Focus 0.13", () => {
  const shown = (e: PlansEntry) => /^every\.([a-z0-9]{1,24}):(.+)$/s.exec(e.id)?.[2] === e.by;
  const plain = (v: SeriesValue) => typeof v.at === "number" && v.days.length > 0 && isDate(v.first) && v.minutes >= 15 && Array.isArray(v.skip) && typeof v.name === "string";
  it("a change or a hand-over by whoever planned it first is shown, and its own write keeps who has it", () => {
    const moved = change(PLAN, { time: "10:00" }).value, handed = handedPlan(PLAN, "asha", { id: "ben", name: "Ben" });
    for (const v of [moved, handed]) expect(shown(entry(v)) && plain(v)).toBe(true);
    // It leaves a day out with everything else as it found it.
    expect(keeperOf(entry({ ...handed, skip: ["2026-06-04"] }))).toBe("ben");
  });
  it("what somebody else wrote is not, so it never shows a time that is not true", () => {
    expect(shown(entry(handedPlan(PLAN, "asha", { id: "ben", name: "Ben" }), "ben"))).toBe(false);
    expect(planProblem(seriesId("p1", "asha"), inValue({ start: THU, minutes: 45, words: "" }, ""))).toBe("id");
  });
});

it("a plan that has moved is reached from every day of the week", () => {
  for (let d = 0; d < 7; d++) for (const days of [[1], [7], [2, 6], [...WEEKDAYS]]) {
    const now = ms(`${addDays("2026-06-01", d)}T12:00`), { value, start } = change(PLAN, { days, time: "13:00" }, now);
    expect(start).toBeGreaterThan(now);
    expect(rows([entry(value), says("me")], "me", now).at(-1)).toMatchObject({ start, me: true });
    expect(value.first > addDays("2026-06-01", d) || d > 4).toBe(true);
  }
});
