// Usual days and repeating hours: what fits where, and the actions over a store in memory.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { addDays } from "../src/planTimes";
import { dayOf } from "../src/todayGlanceModel";
import { copyName, fitOf, hoursFrom, nextOfEach, planChange, type Repeat, repeatDates, usualHours, weekdayOf, weekdaysWords } from "../src/usual/model";
import worker from "../src/worker";

const TZ = process.env.TZ;
afterAll(() => { process.env.TZ = TZ; });
const store = new Map<string, unknown>();
let events: object[] | null = null, kind = "user", room = Infinity;
const ctx = () => ({
  actor: { kind }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({ events }),
  async cap(cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
    if (cap === "actions.invoke") return { actions: events ? [{ id: "schedule.events.list.v1" }] : [] };
    switch (op.replace(/Guarded$/, "")) {
      case "get": return { value: structuredClone(store.get(args.key) ?? null) };
      case "set": if (args.key.startsWith("capital.") && !args.key.startsWith("capital.batch.") && room-- <= 0) { room = Infinity; throw new Error("The disk is full."); } store.set(args.key, structuredClone(args.value)); return {};
      case "delete": store.delete(args.key); return {};
      case "list": return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      case "getPrefix": return { entries: [...store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
      default: throw new Error(op);
    }
  },
});
// biome-ignore lint/suspicious/noExplicitAny: answers of many shapes, checked field by field.
const run = (id: string, input: object = {}): Promise<any> => (worker as any)[`capital.${id}.v1`](input, ctx());
const today = dayOf(new Date()), on = (n: number) => addDays(today, n);
const plan = (date: string, startTime: string, intention: string) => run("hour.plan", { date, startTime, intention, category: "Learning", workMode: "human" });
// biome-ignore lint/suspicious/noExplicitAny: as above.
const hours = async (): Promise<any[]> => (await run("hour.list", { limit: 5000 })).hours.reverse();
const lines = async () => (await hours()).map((h) => `${h.date} ${h.startTime} ${h.intention}`);
const undo = (r: { undo: { action: string; input: object } }) => run(r.undo.action.replace(/^capital\.|\.v1$/g, ""), r.undo.input);
beforeEach(() => { store.clear(); events = null; kind = "user"; room = Infinity; });

const at = (date: string, startTime: string, intention = "A", extra: Partial<Row> = {}): Row => ({ id: `${date}-${startTime}`, date, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", ...extra });
describe("what fits where", () => {
  const now = new Date("2026-12-24T10:13:00"), day = "2026-12-24";
  const fitAt = (startTime: string, date = day, hours: Row[] = [], events: { title: string; start: number; end: number }[] = []) => fitOf({ startTime, intention: "Write" }, date, { hours, events, now });
  it("is free, passed, planned already, or in the way of something it names", () => {
    expect(fitAt("11:00")).toEqual({ kind: "free" });
    expect(fitAt("10:00").kind).toBe("passed");
    expect(fitAt("11:00", day, [at(day, "11:00", "Write")]).kind).toBe("there");
    expect(fitAt("11:00", day, [at(day, "11:30", "Call")])).toMatchObject({ kind: "clash", event: false });
    const e = { title: "Standup", start: new Date("2026-12-24T11:30:00").getTime(), end: new Date("2026-12-24T11:45:00").getTime() };
    expect(fitAt("11:00", day, [], [e])).toMatchObject({ kind: "clash", event: true, words: expect.stringMatching(/^Standup, 11:30/) });
    expect(fitAt("12:00", day, [], [e]).kind).toBe("free");
  });
  it("sees an hour that runs over midnight", () => expect(fitAt("00:00", "2026-12-25", [at(day, "23:30", "Late")]).kind).toBe("clash"));
  it("leaves out a time that a day does not have when the clocks change, and keeps the others where the clock says", () => {
    process.env.TZ = "America/New_York";
    const before = new Date("2026-03-01T08:00:00");
    const f = (date: string, startTime: string) => fitOf({ startTime, intention: "Write" }, date, { hours: [], now: before }).kind;
    expect([f("2026-03-07", "02:30"), f("2026-03-08", "02:30"), f("2026-03-08", "09:00"), f("2026-11-01", "01:30")]).toEqual(["free", "none", "free", "free"]);
    // Across the change a week still has each of its days once.
    expect(repeatDates("2026-03-06", "2026-03-10", [1, 2, 3, 4, 5, 6, 7])).toEqual(["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10"]);
    process.env.TZ = TZ;
  });
  it("names weekdays, copies and days", () => {
    expect(weekdaysWords([1, 2, 3, 4, 5])).toBe("Monday to Friday");
    expect(weekdaysWords([2])).toBe("Every Tuesday");
    expect(weekdaysWords([5, 1], 7)).toBe("Mon and Fri");
    expect(copyName("Workday", [{ name: "workday (copy)" }])).toBe("Workday (copy 2)");
    expect(copyName("Workday (copy)", [])).toBe("Workday (copy)");
    expect(hoursFrom([at(day, "11:00", "B"), at(day, "09:00", "A"), at("2026-12-25", "09:00")], day).map((h) => `${h.startTime} ${h.intention}`)).toEqual(["09:00 A", "11:00 B"]);
    expect(usualHours([{ id: "x", startTime: "9", intention: "no" }, { id: "x", startTime: "09:00", intention: " a\nb " }, { id: "x", startTime: "08:00", intention: "c", category: "??" }]).map((h) => [h.intention, h.category])).toEqual([["c", "Work & Domain Depth"], ["a b", "Work & Domain Depth"]]);
    expect(nextOfEach([at("1", "1", "a", { repeatId: "r" }), at("2", "1", "b"), at("3", "1", "a", { repeatId: "r" })]).map((h) => h.date)).toEqual(["1", "2"]);
  });
  it("changes a repeat but not what was changed by hand or skipped", () => {
    const rep = { id: "r", intention: "A", category: "Learning", workMode: "human", expectedOutput: "", startTime: "09:00", weekdays: [1, 2, 3, 4, 5, 6, 7], from: "2026-12-24", until: "2026-12-28" } as unknown as Repeat;
    const row = (d: number, extra: Partial<Row> = {}) => at(`2026-12-${d}`, "09:00", "A", { repeatId: "r", repeatDate: `2026-12-${d}`, ...extra });
    // The 26th was skipped, the 27th moved by hand.
    const p = planChange(rep, [row(24), row(25), row(27, { startTime: "15:00" }), row(28)], "2026-12-25", { startTime: "10:00", until: "2026-12-29" }, "2026-12-24");
    expect({ add: p.add, change: p.change.map((c) => c.row.date), drop: p.drop.length, before: p.before.map((h) => h.date) }).toEqual({ add: ["2026-12-29"], change: ["2026-12-25", "2026-12-28"], drop: 0, before: ["2026-12-24"] });
  });
});

describe("usual days", () => {
  const save = (name = "Workday") => run("usualday.save", { name, hours: [{ intention: "Write", startTime: "09:00" }, { intention: "Review", startTime: "14:00" }] });
  it("keeps a planned day, renames, copies, orders and deletes it, each with its way back", async () => {
    await plan(on(1), "10:00", "Slides"); await plan(on(1), "09:00", "Mail");
    const a = await run("usualday.save", { name: "Workday", fromDate: on(1) });
    expect(a.day.hours.map((h: Row) => h.intention)).toEqual(["Mail", "Slides"]);
    const b = await save("Friday");
    await expect(save("friday")).rejects.toMatchObject({ code: "conflict" });
    const c = await run("usualday.save", { copyOf: a.day.id });
    const names = async () => (await run("usualday.list")).days.map((d: Row) => d.name);
    expect(await names()).toEqual(["Workday", "Workday (copy)", "Friday"]);
    const order = await run("usualday.order", { ids: [b.day.id, a.day.id, c.day.id] });
    expect(await names()).toEqual(["Friday", "Workday", "Workday (copy)"]);
    await undo(order);
    expect(await names()).toEqual(["Workday", "Workday (copy)", "Friday"]);
    const renamed = await run("usualday.save", { id: a.day.id, name: "Office day" });
    const gone = await run("usualday.delete", { name: "office day" });
    expect(await names()).toEqual(["Workday (copy)", "Friday"]);
    await undo(gone); await undo(renamed);
    expect(await names()).toEqual(["Workday", "Workday (copy)", "Friday"]);
  });
  it("lays it on several days, leaves out what clashes, and takes all of it back at once", async () => {
    const { day } = await save();
    await plan(on(1), "09:30", "Dentist");
    events = [{ title: "Private lunch", start: `${on(2)}T14:15`, end: `${on(2)}T15:00` }];
    const r = await run("usualday.plan", { name: "workday", dates: [on(1), on(2)] });
    expect([r.planned, r.scheduleRead]).toEqual([2, true]);
    expect(r.left.map((l: Row) => `${l.date} ${l.startTime}`)).toEqual([`${on(1)} 09:00`, `${on(2)} 14:00`]);
    expect(JSON.stringify(r.left)).not.toContain("lunch");
    // Again: nothing twice.
    expect((await run("usualday.plan", { id: day.id, dates: [on(1), on(2)] })).planned).toBe(0);
    const changed = (await hours()).find((h) => h.intention === "Review");
    await run("hour.update", { id: changed.id, startTime: "16:00" });
    expect(await undo(r)).toMatchObject({ back: 1, kept: 1, message: "Put back as it was. One hour changed since, so it stays as it is." });
    expect(await lines()).toEqual([`${on(1)} 09:30 Dentist`, `${on(1)} 16:00 Review`]);
    expect((await undo(r)).restored).toBe(false);
  });
  it("plans just what was ticked, clash or not", async () => {
    const { day } = await save();
    await plan(on(1), "09:00", "Dentist");
    const r = await run("usualday.plan", { id: day.id, dates: [on(1)], picks: [{ date: on(1), hours: [day.hours[0].id] }] });
    expect([r.planned, await lines()]).toEqual([1, expect.arrayContaining([`${on(1)} 09:00 Write`])]);
  });
  it("says what is wrong with a wrong request", async () => {
    await save();
    await expect(run("usualday.plan", { name: "Holiday", dates: [today] })).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("“Workday”") });
    await expect(run("usualday.plan", { name: "Workday", dates: [on(-1)] })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run("usualday.plan", { name: "Workday", dates: ["2026-02-30"] })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run("usualday.save", { name: "X", hours: [{ intention: "", startTime: "9" }] })).rejects.toMatchObject({ code: "invalid_input" });
    kind = "agent";
    expect(await save()).toMatchObject({ already: true });
  });
});

describe("repeating hours", () => {
  const every = [1, 2, 3, 4, 5, 6, 7];
  it("repeats a planned hour until a day, and stops with one Undo", async () => {
    const { hour } = await plan(on(1), "09:00", "Write");
    await plan(on(3), "09:00", "Dentist");
    const r = await run("hour.repeat", { id: hour.id, weekdays: every, until: on(5) });
    expect([r.planned, r.left.map((l: Row) => l.date)]).toEqual([3, [on(3)]]);
    expect((await run("repeat.list")).repeats).toMatchObject([{ left: 4, next: on(1) }]);
    await expect(run("hour.repeat", { id: hour.id, weekdays: every, until: on(5) })).rejects.toMatchObject({ code: "conflict" });
    const stop = await run("repeat.stop", { id: r.repeat.id, from: on(4) });
    expect([stop.removed, (await run("repeat.list")).repeats[0].until]).toEqual([2, on(3)]);
    await undo(stop); await undo(r);
    expect(await lines()).toEqual([`${on(1)} 09:00 Write`, `${on(3)} 09:00 Dentist`]);
    expect((await run("repeat.list")).repeats).toEqual([]);
  });
  it("changes this and later ones, keeps the earlier ones, and puts all of it back", async () => {
    const r = await run("hour.repeat", { intention: "Read", startTime: "20:00", from: on(1), weekdays: every, until: on(4) });
    const was = await lines();
    // One skipped, as the row's menu does it.
    await run("hour.delete", { id: (await hours())[2].id });
    const c = await run("repeat.change", { id: r.repeat.id, from: on(2), startTime: "21:00", until: on(5) });
    expect(await lines()).toEqual([`${on(1)} 20:00 Read`, `${on(2)} 21:00 Read`, `${on(4)} 21:00 Read`, `${on(5)} 21:00 Read`]);
    expect((await run("repeat.list")).repeats.map((x: Row) => [x.startTime, x.until, x.left])).toEqual([["20:00", on(1), 1], ["21:00", on(5), 3]]);
    await undo(c);
    expect(await lines()).toEqual(was.filter((l) => !l.startsWith(on(3))));
    expect((await run("repeat.list")).repeats).toHaveLength(1);
  });
  it("takes the weekdays that were dropped off the plan", async () => {
    const r = await run("hour.repeat", { intention: "Read", startTime: "20:00", from: on(1), weekdays: every, until: on(7) });
    const keep = weekdayOf(on(3));
    const c = await run("repeat.change", { id: r.repeat.id, from: on(1), weekdays: [keep] });
    expect([c.removed, (await hours()).map((h) => h.date)]).toEqual([6, [on(3)]]);
  });
  it("refuses what cannot be", async () => {
    for (const bad of [{ weekdays: [], until: on(5) }, { weekdays: [8], until: on(5) }, { weekdays: every, until: on(-1) }, { weekdays: every, until: on(800) }, { weekdays: every, until: on(300) }])
      await expect(run("hour.repeat", { intention: "A", startTime: "09:00", ...bad })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run("repeat.stop", { id: "none" })).rejects.toMatchObject({ code: "not_found" });
  });
});

it("goes with a backup and comes back from one", async () => {
  await run("usualday.save", { name: "Workday", hours: [{ intention: "Write", startTime: "09:00" }] });
  await run("hour.repeat", { intention: "Read", startTime: "20:00", from: on(1), weekdays: [1, 2, 3, 4, 5, 6, 7], until: on(2) });
  const backup = await run("backup.export");
  expect([backup.usualdays.length, backup.repeats.length, backup.hours.length]).toEqual([1, 1, 2]);
  store.clear();
  const back = await run("backup.import", { backup, batch: "b1", name: "a.json" });
  expect(back.imported).toEqual({ hours: 2, backlog: 0, tasks: 0, reviews: 0, usualdays: 1, repeats: 1 });
  expect((await run("usualday.list")).days[0].name).toBe("Workday");
  expect((await run("repeat.list")).repeats[0].left).toBe(2);
  // What a later export says is what is here, not what the file said.
  await run("usualday.delete", { name: "Workday" });
  expect((await run("backup.export")).usualdays).toBeUndefined();
  await undo(back);
  expect((await run("repeat.list")).repeats).toEqual([]);
});

it("keeps the project of an hour in the hours that come after it", async () => {
  await run("project.add", { name: "Site" });
  const first = on(1), { hour } = await run("hour.plan", { date: first, startTime: "09:00", intention: "Write", category: "Learning", workMode: "human", project: "Site" });
  const { repeat } = await run("hour.repeat", { id: hour.id, weekdays: [weekdayOf(first)], until: on(15) });
  await run("repeat.change", { id: repeat.id, from: first, until: on(22) });
  await run("usualday.save", { name: "Workday", fromDate: first });
  await run("usualday.plan", { name: "Workday", dates: [on(3)] });
  expect((await hours()).map((h) => h.projectId)).toEqual(Array(5).fill(hour.projectId));
  expect((await run("project.list")).projects).toMatchObject([{ name: "Site", hoursPlanned: 5 }]);
});

it("a change that cannot be kept to its end leaves the plan as it was", async () => {
  const every = [1, 2, 3, 4, 5, 6, 7], rows = async () => (await hours()).map((h) => `${h.date} ${h.startTime} ${h.intention} ${h.repeatId ?? ""}`).sort();
  room = 3;
  await expect(run("hour.repeat", { intention: "Read", startTime: "20:00", from: on(1), weekdays: every, until: on(6) })).rejects.toThrow("The disk is full.");
  expect([await rows(), (await run("repeat.list")).repeats, [...store.keys()]]).toEqual([[], [], []]);
  // One that also takes hours off the plan: they are not gone either.
  const { repeat } = await run("hour.repeat", { intention: "Read", startTime: "20:00", from: on(1), weekdays: every, until: on(6) }), was = await rows();
  room = 1;
  await expect(run("repeat.change", { id: repeat.id, from: on(2), weekdays: [weekdayOf(on(3)), weekdayOf(on(4))], startTime: "21:00" })).rejects.toThrow("The disk is full.");
  expect(await rows()).toEqual(was);
  expect((await run("repeat.list")).repeats).toMatchObject([{ until: on(6), weekdays: every, left: 6 }]);
});
