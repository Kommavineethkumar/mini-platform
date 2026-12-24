// "What's coming up?" from every app at once (core/coming-up.ts): order, whole days, repeats, other people's things, another time
// zone, and an app that does not answer.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { clockFor, COMING_UP, comingUp, comingUpOf, openOf, rangeOf, SOURCES, type ComingInput } from "../src/core/coming-up";
import { filterActions } from "../src/core/tools";
import type { ActionInfo } from "../src/core/types";
import { mismatch } from "./schema";

// Thursday 24 December 2026, 10:00 on this computer.
const NOW = new Date(2026, 11, 24, 10, 0).getTime(), OFFSET = 0 - new Date(NOW).getTimezoneOffset();
const manifestOf = (app: string) => JSON.parse(readFileSync(join(__dirname, "../../..", "apps", app, "manifest.json"), "utf8")) as { id: string; name: string; actions: ActionInfo[] };
const catalog = (...apps: string[]) => ({ actions: apps.flatMap((a) => { const m = manifestOf(a); return m.actions.map((x) => ({ ...x, appId: m.id, appName: m.name })); }) });

const EMPTY: Record<string, unknown> = {
  "schedule.events.list.v1": { events: [], now: "2026-12-24T10:00", truncated: false },
  "trips.list.v1": { today: "2026-12-24", trips: [] }, "platform.reminder.list.v1": { reminders: [] }, "teamboard.tasks.list.v1": { board: { workspace: null, columns: [] }, tasks: [] },
  "notes.todos.dated.v1": { todos: [] }, "bills.upcoming.v1": { payments: [], decisions: [] }, "keepintouch.coming.v1": { coming: [], hello: [] }, "belongings.coming.v1": { coming: [] },
  "chores.list.v1": { chores: [] }, "cookbook.week.get.v1": { days: [] }, "habits.list.v1": { habits: [] },
  "sharedcosts.coming.v1": { today: "2026-12-24", coming: [] }, "bills.team.v1": { summary: "There is no team in a personal workspace, so there are no team subscriptions here.", subscriptions: [], count: 0 }, "chores.team.v1": { summary: "There is no team in a personal workspace, so there are no shared chores here.", chores: [], count: 0 },
};
const ALL = ["schedule", "trips", "platform", "teamboard", "notes", "bills", "keepintouch", "belongings", "chores", "cookbook", "habits", "sharedcosts"];
type Answer = unknown | ((input: Record<string, unknown>) => unknown);
function ask(answers: Record<string, Answer>, input: ComingInput = {}, apps = ALL, waitMs?: number) {
  const call = vi.fn(async (action: string, given: Record<string, unknown>) => { const a = answers[action] ?? EMPTY[action]; return typeof a === "function" ? (a as (i: unknown) => unknown)(given) : a; });
  return { call, out: comingUp(input, { now: NOW, catalog: catalog(...apps), call, ...(waitMs ? { waitMs } : {}) }) };
}
const event = (title: string, start: string, end: string, more = {}) => ({ id: `e_${title}`, title, start, end, day: start.slice(0, 10), ...more });
const events = (...list: unknown[]) => ({ events: list, now: "2026-12-24T10:00", truncated: false });
const said = (o: Awaited<ReturnType<typeof comingUp>>) => o.days.map((d) => `${d.day}: ${d.items.map((i) => `${i.time ? `${i.time} ` : ""}${i.what}`).join(", ")}`);

describe("the actions it asks", () => {
  it("are there, only read, and take what is sent", async () => {
    const all = catalog(...ALL).actions;
    for (const s of SOURCES) expect(all.find((a) => a.id === s.list && a.appId === s.appId), s.list).toMatchObject({ sideEffect: "none" });
    const { call, out } = ask({ "trips.list.v1": { trips: [{ id: "t", name: "Goa", from: "2026-12-26", to: "2026-12-28" }] }, "teamboard.tasks.list.v1": { board: { workspace: "Home", columns: [] }, tasks: [] } }, { unattended: true });
    await out;
    expect(call.mock.calls.length).toBeGreaterThanOrEqual(ALL.length + 2);
    for (const [id, input] of call.mock.calls) expect(mismatch(input, all.find((a) => a.id === id)?.input as never), id).toBeNull();
    // Never the dates an app keeps for the person and their Schedule.
    expect(call.mock.calls.some(([id]) => id.includes(".dates."))).toBe(false);
  });
  it("answer as the manifest says", async () => {
    const def = manifestOf("agent").actions.find((a) => a.id === COMING_UP);
    const { out } = ask({ "schedule.events.list.v1": { ...events(event("Dentist", "2026-12-24T15:00", "2026-12-24T16:00", { people: ["Mei"] })), untrusted: { source: "x" } }, "bills.upcoming.v1": () => { throw new Error("no"); }, "chores.list.v1": { chores: [{ id: "c", name: "Water plants", due: "2026-12-20", rhythm: "every week", status: "due" }] } });
    expect(mismatch(await out, def?.output as never)).toBeNull();
    expect((await out).untrusted).toBeTruthy();
  });
});

describe("one list, in date order", () => {
  it("joins every app: whole days first, then by the clock, each with its app and what opens it", async () => {
    const { out } = ask({
      "schedule.events.list.v1": events(event("Lunch with Mum", "2026-12-26T13:00", "2026-12-26T14:30"), event("Stand-up", "2026-12-24T11:00", "2026-12-24T11:15", { repeats: "daily", people: ["Tom", "Mei"] })),
      "trips.list.v1": { trips: [{ id: "goa", name: "Goa", from: "2026-12-26", to: "2026-12-29", places: "Panaji" }] },
      "trips.get.v1": { people: [], days: [{ day: "2026-12-26", entries: [{ kind: "booking", id: "b1", text: "Flight to Goa", day: "2026-12-26", time: "07:10", what: "Leaves" }, { kind: "item", id: "i1", text: "Walk", day: "2026-12-26" }] }], todo: [{ id: "x", text: "Print tickets", day: "2026-12-25", done: false }] },
      "platform.reminder.list.v1": { reminders: [{ id: "r1", text: "Call the bank", nextAt: new Date(2026, 11, 24, 17, 30).getTime() }] },
      "teamboard.tasks.list.v1": { board: { workspace: null, columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: [{ id: "t1", title: "Tax papers", column: "To do", columnId: "a", due: "2026-12-30", assignee: null }, { id: "t2", title: "Finished", column: "Done", columnId: "z", due: "2026-12-30", assignee: null }] },
      "notes.todos.dated.v1": { todos: [{ id: "n:1", noteId: "n", note: "House", text: "Order oil", due: "2026-12-25", open: "0:abc" }] },
      "bills.upcoming.v1": { currency: "INR", payments: [{ id: "rent", name: "Rent", date: "2026-12-28", amount: 24000, estimated: false, waiting: false }], decisions: [{ id: "tv", name: "Streaming", by: "2026-12-27", why: "Next payment 1 Jan, every month", freeTrial: false }] },
      "keepintouch.coming.v1": { coming: [{ id: "ravi", name: "Ravi", title: "Ravi's birthday", kind: "birthday", date: "2026-12-25", days: 1, years: "turns 40", text: "" }], hello: [] },
      "belongings.coming.v1": { coming: [{ id: "w", name: "Kettle", kind: "return", date: "2026-12-30", text: "" }, { id: "v", name: "Camera", kind: "warranty", date: "2027-02-10", text: "" }] },
      "chores.list.v1": { chores: [{ id: "f", name: "Change the filter", due: "2026-12-24", rhythm: "every 3 months", status: "due" }] },
      "cookbook.week.get.v1": { days: [{ meals: [{ id: "m", date: "2026-12-24", name: "Dal", dish: "dal", servings: 4 }] }] },
    });
    const got = await out;
    expect(said(got)).toEqual([
      "2026-12-24: Change the filter, Dal, 11:00 Stand-up, 17:30 Call the bank",
      "2026-12-25: Print tickets, Order oil, Ravi's birthday",
      "2026-12-26: Goa, 07:10 Flight to Goa, 13:00 Lunch with Mum",
      "2026-12-27: Last day to cancel Streaming",
      "2026-12-28: Rent",
      "2026-12-30: Tax papers, Last day to return Kettle",
    ]);
    expect(got).toMatchObject({ today: "2026-12-24", from: "2026-12-24", to: "2026-12-30", read: SOURCES.map((s) => s.app) });
    expect(got.couldNotRead).toBeUndefined();
    const all = got.days.flatMap((d) => d.items), open = (what: string) => { const i = all.find((x) => x.what === what); return i && openOf(i); };
    expect(open("Rent")).toEqual({ app: "dev.mini.bills", view: "main", params: { bill: "rent" } });
    expect(open("Order oil")).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "n", todo: "0:abc" } });
    expect(open("Stand-up")).toEqual({ app: "dev.mini.schedule", view: "main", params: { eventId: "e_Stand-up", day: "2026-12-24" } });
    expect(open("Call the bank")).toBeUndefined();
    expect(all.find((i) => i.what === "Flight to Goa")).toMatchObject({ placeTime: true, detail: "Leaves, Goa" });
    expect(all.find((i) => i.what === "Rent")?.detail).toBe("24,000 INR");
  });
  it("keeps whole days whole, says how long a thing runs, and puts what is on now on the first day", async () => {
    const { out } = ask({
      "schedule.events.list.v1": events(event("Holiday", "2026-12-25T00:00", "2026-12-26T00:00"), event("Offsite", "2026-12-23T00:00", "2026-12-26T00:00"), event("Party", "2026-12-26T22:00", "2026-12-27T01:00"), event("Over", "2026-12-24T08:00", "2026-12-24T09:00")),
      "trips.list.v1": { trips: [{ id: "goa", name: "Goa", from: "2026-12-20", to: "2026-12-27" }, { id: "theirs", name: "Their trip", from: "2026-12-25", to: "2026-12-26", shared: { iGo: false } }] },
      "trips.get.v1": { days: [], people: [] },
    });
    expect((await out).days).toEqual([
      { day: "2026-12-24", weekday: "Thursday", items: [expect.objectContaining({ what: "Goa", since: "2026-12-20", until: "2026-12-27" }), expect.objectContaining({ what: "Offsite", since: "2026-12-23", until: "2026-12-25" })] },
      { day: "2026-12-25", weekday: "Friday", items: [{ app: "Schedule", what: "Holiday", open: { eventId: "e_Holiday", day: "2026-12-25" } }] },
      { day: "2026-12-26", weekday: "Saturday", items: [{ app: "Schedule", what: "Party", time: "22:00", end: "01:00", open: { eventId: "e_Party", day: "2026-12-26" } }] },
    ]);
  });
  it("tells what is late apart, and only when today is asked about", async () => {
    const answers = {
      "bills.upcoming.v1": { currency: "INR", payments: [{ id: "g", name: "Gas", date: "2026-12-21", amount: 900, estimated: true, waiting: true }], decisions: [] },
      "chores.list.v1": { chores: [{ id: "c", name: "Bins", due: "2026-12-22", rhythm: "every week", status: "due" }, { id: "p", name: "Paused", due: "2026-12-25", status: "paused" }] },
    };
    const got = await ask(answers).out;
    expect(got.days).toEqual([]);
    expect(got.late).toEqual([{ app: "Bills", what: "Gas", detail: "about 900 INR, to pay", open: { bill: "g" }, day: "2026-12-21" }, { app: "Chores", what: "Bins", repeats: "every week", open: { chore: "c" }, day: "2026-12-22" }]);
    expect((await ask(answers, { from: "2026-12-26" }).out).late).toBeUndefined();
  });
});

describe("repeats", () => {
  const habit = (name: string, more: object) => ({ id: name, name, every: "day", days: [], howOften: "every day", status: "active", today: { due: true, state: "open" }, week: { done: 0, of: 0 }, ...more });
  it("a habit stands once, on the first day it is due, with how often", async () => {
    const { out } = ask({ "habits.list.v1": { habits: [
      habit("Read", {}), habit("Stretch", { today: { due: true, state: "done" } }),
      habit("Run", { every: "days", days: ["mon", "sat"], howOften: "Mon and Sat", today: { due: false, state: "off" } }),
      habit("Swim", { every: "week", howOften: "3 times a week", week: { done: 1, of: 3 } }), habit("Full", { every: "week", week: { done: 2, of: 2 } }),
      habit("Paused", { status: "paused" }), habit("Back", { status: "paused", pausedUntil: "2026-12-29" }),
    ] } });
    const got = await out;
    expect(said(got)).toEqual(["2026-12-24: Read", "2026-12-25: Stretch", "2026-12-26: Run", "2026-12-29: Back"]);
    expect(got.anyDay).toEqual([{ app: "Habits", what: "Swim", repeats: "3 times a week", detail: "1 of 3 done this week", open: { habit: "Swim" } }]);
  });
  it("an event that repeats stands on each of its days, and more than a week asks Cookbook for each week", async () => {
    const { call, out } = ask({ "schedule.events.list.v1": events(event("Yoga", "2026-12-25T07:00", "2026-12-25T08:00", { repeats: "weekly" }), event("Yoga", "2027-01-01T07:00", "2027-01-01T08:00", { repeats: "weekly" })) }, { to: "2027-01-05" });
    expect(said(await out)).toEqual(["2026-12-25: 07:00 Yoga", "2027-01-01: 07:00 Yoga"]);
    expect(call.mock.calls.filter(([a]) => a === "cookbook.week.get.v1").map(([, i]) => i.from)).toEqual(["2026-12-24", "2026-12-31"]);
  });
});

describe("whose and how private", () => {
  it("leaves out other people's events and tasks but says how many, and asks a shared board whose they are", async () => {
    const task = (id: string, assignee: string | null) => ({ id, title: id, column: "To do", columnId: "a", due: "2026-12-26", assignee });
    const { out } = ask({
      "schedule.events.list.v1": events(event("Theirs", "2026-12-25T10:00", "2026-12-25T11:00", { yours: false }), { title: "A private event", start: "2026-12-25T12:00", end: "2026-12-25T13:00", day: "2026-12-25", busy: true }),
      "teamboard.tasks.list.v1": (i: { assignee?: string }) => ({ board: { workspace: "Home", columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: i.assignee === "me" ? [task("mine", "Vee")] : [task("mine", "Vee"), task("hers", "Mei"), task("free", null)] }),
    });
    const got = await out;
    expect(said(got)).toEqual(["2026-12-25: 12:00 A private event", "2026-12-26: free, mine"]);
    expect(got.forOthers).toBe(2);
    expect(got.days[0]?.items[0]).toEqual({ app: "Schedule", what: "A private event", time: "12:00", end: "13:00", busy: true });
  });
  it("carries on what Schedule says of private events and who is there", async () => {
    const { call, out } = ask({ "schedule.events.list.v1": { ...events(event("Doctor", "2026-12-25T10:00", "2026-12-25T11:00", { private: true })), private: true } }, { unattended: false });
    expect((await out).private).toBe(true);
    expect(call.mock.calls.find(([a]) => a === "schedule.events.list.v1")?.[1]).toMatchObject({ unattended: false });
  });
  it("names an app that gives its dates to Schedule alone", async () => {
    expect((await ask({}, {}, ["schedule", "bills", "portal"]).out).onlyInSchedule).toEqual(["Portal"]);
  });
});

describe("an app that cannot be read", () => {
  it("is named with why, and the others still answer", async () => {
    const no = (code: string, detail?: object) => () => { throw Object.assign(new Error("SQL: secret stack"), { code, ...(detail ? { detail } : {}) }); };
    const { out } = ask({
      "schedule.events.list.v1": { events: [], problem: "Your schedule is locked. Unlock it in Mini." }, "bills.upcoming.v1": no("internal"), "chores.list.v1": no("forbidden"), "habits.list.v1": no("timeout", { request: "req_1" }),
      "keepintouch.coming.v1": () => new Promise(() => {}), "belongings.coming.v1": { coming: [{ id: "w", name: "Kettle", kind: "return", date: "2026-12-30" }] },
      "trips.list.v1": { trips: [{ id: "goa", name: "Goa", from: "2026-12-26", to: "2026-12-27" }] }, "trips.get.v1": no("internal"),
    }, {}, ALL, 30);
    const got = await out;
    expect(got.couldNotRead).toEqual([
      { app: "Schedule", why: "Your schedule is locked. Unlock it in Mini." }, { app: "Trips", why: "The plan of some trips was not read" }, { app: "Bills", why: "It could not be read" },
      { app: "Keep in touch", why: "It did not answer in time" }, { app: "Chores", why: "Reading it is not allowed here" }, { app: "Habits", why: "It needs an OK first" },
    ]);
    expect(JSON.stringify(got)).not.toContain("secret");
    expect(said(got)).toEqual(["2026-12-26: Goa", "2026-12-30: Last day to return Kettle"]);
    expect(got.read).toContain("Trips");
    expect(got.read).not.toContain("Bills");
  });
  it("is not named when it is not installed", async () => {
    expect(await ask({}, {}, ["schedule", "bills"]).out).toMatchObject({ read: ["Schedule", "Bills"], days: [] });
  });
  it("is said to be partly read when Schedule had more events than it gives", async () => {
    const { out } = ask({ "schedule.events.list.v1": { ...events(event("A", "2026-12-25T10:00", "2026-12-25T11:00")), truncated: true } });
    expect((await out).couldNotRead).toEqual([{ app: "Schedule", why: "Only events up to 2026-12-25 were read" }]);
  });
});

describe("the clock", () => {
  // No clock on earth is more than fourteen hours ahead, so in New Zealand there is no such person to test.
  it.skipIf(OFFSET + 180 > 840)("moves events and reminders to the person's clock and never a whole day or a time in a trip", async () => {
    // Three hours ahead of this computer: 22:30 here is 01:30 the next day there.
    const { call, out } = ask({
      "schedule.events.list.v1": events(event("Late call", "2026-12-25T22:30", "2026-12-25T23:00"), event("Holiday", "2026-12-25T00:00", "2026-12-26T00:00")),
      "platform.reminder.list.v1": { reminders: [{ id: "r", text: "Pills", nextAt: new Date(2026, 11, 24, 21, 15).getTime() }] },
      "trips.list.v1": { trips: [{ id: "g", name: "Goa", from: "2026-12-27", to: "2026-12-27" }] }, "trips.get.v1": { days: [{ entries: [{ kind: "booking", id: "b", text: "Train", day: "2026-12-27", time: "09:00" }] }] },
    }, { tzOffsetMinutes: OFFSET + 180 });
    const got = await out;
    expect(said(got)).toEqual(["2026-12-25: Holiday, 00:15 Pills", "2026-12-26: 01:30 Late call", "2026-12-27: Goa, 09:00 Train"]);
    expect(got.timeZone).toMatch(/^UTC[+-]\d\d:\d\d$/);
    expect(call.mock.calls[0]?.[1]).toMatchObject({ from: "2026-12-23", to: "2026-12-31" });
  });
  it("says nothing of time zones on the same clock, and today is the person's own", async () => {
    expect((await ask({}, { tzOffsetMinutes: OFFSET }).out).timeZone).toBeUndefined();
    // Fourteen hours ahead at 10:00 is the next day.
    expect(clockFor(NOW, 840).at(Date.UTC(2026, 11, 24, 10, 0)).day).toBe("2026-12-25");
    expect(clockFor(NOW, OFFSET).zone).toBeUndefined();
  });
});

describe("the clock of a named time zone", () => {
  // As Schedule says it: on this computer's clock.
  const here = (utc: string): string => { const d = new Date(utc), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const near = Date.parse("2027-03-11T15:00:00Z"), zone = ["America/New_York", "Asia/Tokyo"].find((z) => z !== Intl.DateTimeFormat().resolvedOptions().timeZone) as string;
  it("is right on both sides of a change of the clocks there", () => {
    // New York goes from five to four hours behind on 14 March 2027.
    const c = clockFor(near, -300, "America/New_York");
    if (c.zone) expect(c.zone).toBe("America/New_York");
    expect(c.from(here("2027-03-12T15:00:00Z"))).toMatchObject({ day: "2027-03-12", time: "10:00" });
    expect(c.from(here("2027-03-16T14:00:00Z"))).toMatchObject({ day: "2027-03-16", time: "10:00" });
    expect(c.at(Date.parse("2027-03-16T03:30:00Z"))).toEqual({ day: "2027-03-15", time: "23:30" });
  });
  it("needs no word when it is this computer's, under any name, and falls back on the distance when there is no such zone", async () => {
    expect(clockFor(near, undefined, Intl.DateTimeFormat().resolvedOptions().timeZone).zone).toBeUndefined();
    expect(clockFor(near, OFFSET, "Nowhere/At_All").zone).toBeUndefined();
    expect((await ask({}, { timeZone: zone }).out).timeZone).toBe(zone);
  });
  it("is not this computer's when the two only agree today", () => {
    // Phoenix never changes its clocks: with Denver it agrees in winter alone. One of them is not where this test runs.
    const said = ["America/Denver", "America/Phoenix"].map((z) => clockFor(near, undefined, z).zone);
    expect(said.filter(Boolean).length).toBeGreaterThan(0);
  });
});

describe("what a team shares", () => {
  const TEAM = { place: "Studio", readOn: "2026-12-24", count: 1, summary: "", untrusted: { source: "teammates", notice: "x" } };
  it("lists the chores that are mine to do or nobody's, my next turn when it is another's now, and only counts the rest", async () => {
    const c = (name: string, more: object) => ({ key: name, name, status: "due", when: "", howOften: "every week", due: "2026-12-25", ...more });
    const got = await ask({
      "chores.list.v1": { chores: [{ id: "own", name: "Change the filter", due: "2026-12-26", rhythm: "every 3 months", status: "later" }] },
      "chores.team.v1": { ...TEAM, chores: [
        c("Bins", { turn: "You", due: "2026-12-22" }), c("Plants", { turn: "Asha", next: [{ day: "2026-12-25", who: "Asha" }, { day: "2026-12-28", who: "You" }] }), c("Fridge", { turn: "Asha" }),
        c("Kitchen", {}), c("Bell", { turn: "You", onItNow: "Asha" }), c("Far", { turn: "Asha", due: "2027-02-01" }), c("Off", { turn: "You", status: "paused" }),
      ] },
    }).out;
    expect(got.late?.map((i) => [i.day, i.what, i.detail])).toEqual([["2026-12-22", "Bins", "Your turn, Shared in Studio"]]);
    expect(said(got)).toEqual(["2026-12-25: Kitchen", "2026-12-26: Change the filter", "2026-12-28: Plants"]);
    expect(got.forOthers).toBe(2);
    expect(got.untrusted).toBeTruthy();
    expect(openOf(got.late?.[0] as never)).toEqual({ app: "dev.mini.chores", view: "main", params: { shared: "Bins" } });
  });
  it("lists the subscriptions I look after once, says how old the copy is, and one to be cancelled is not also to be paid", async () => {
    const s = (name: string, more: object) => ({ key: `s:${name}`, name, now: "", cost: 1200, currency: "INR", howOften: "every month", costChanges: false, lookedAfterBy: "You", state: "running", renewsOn: "2026-12-28", ...more });
    const got = await ask({
      "bills.upcoming.v1": { currency: "INR", payments: [{ id: "music", name: "Music", date: "2026-12-26", amount: 99 }], decisions: [] },
      "bills.team.v1": { ...TEAM, readOn: "2026-12-20", subscriptions: [s("music", { renewsOn: "2026-12-26" }), s("Figma", {}), s("Zoom", { state: "to cancel", cancelBy: "2026-12-27" }), s("Slack", { state: "to decide", cancelBy: "2026-12-26" }), s("Theirs", { lookedAfterBy: "Asha" }), s("Gone", { state: "cancelled", renewsOn: undefined })] },
    }).out;
    expect(said(got)).toEqual(["2026-12-26: Last day to cancel Slack, Music", "2026-12-27: Cancel Zoom", "2026-12-28: Figma, Slack"]);
    expect(got.days.flatMap((d) => d.items).find((i) => i.what === "Figma")?.detail).toBe("1,200 INR, Shared in Studio, as read on 2026-12-20");
    expect(got.forOthers).toBe(1);
  });
  it("is quiet in a personal workspace, and says apart when a list was not opened here lately or could not be read", async () => {
    const quiet = await ask({}).out;
    expect(quiet.teamListNotOpened ?? quiet.couldNotRead).toBeUndefined();
    const got = await ask({ "chores.team.v1": { summary: "The shared chores were not opened on this computer lately. Open Chores here once, then ask again.", chores: [], count: 0 }, "bills.team.v1": () => { throw Object.assign(new Error("secret"), { code: "forbidden" }); } }).out;
    expect(got.teamListNotOpened).toEqual(["Chores"]);
    expect(got.couldNotRead).toEqual([{ app: "Bills", why: "The team's subscriptions could not be read" }]);
    expect(got.read).toContain("Bills");
  });
});

it("lists shared costs that come every month and the day to settle up", async () => {
  const c = (kind: string, name: string, date: string) => ({ kind, id: name, name, group: "flat", groupName: "Flat 12", date });
  const got = await ask({ "sharedcosts.coming.v1": { today: "2026-12-24", coming: [c("monthly", "Water", "2026-12-20"), c("monthly", "Rent", "2026-12-28"), c("settle", "Settle up", "2026-12-30")] } }).out;
  expect(got.late?.map((i) => [i.what, i.detail])).toEqual([["Water, Flat 12", "To write down"]]);
  expect(said(got)).toEqual(["2026-12-28: Rent, Flat 12", "2026-12-30: Settle up, Flat 12"]);
  expect(openOf(got.days[0]?.items[0] as never)).toEqual({ app: "dev.mini.sharedcosts", view: "main", params: { group: "flat" } });
});

describe("the days asked for", () => {
  it("are a week from today unless named, never begin in the past, and are refused in plain words", () => {
    expect(rangeOf({}, "2026-12-24")).toEqual({ from: "2026-12-24", to: "2026-12-30" });
    expect(rangeOf({ from: "2026-12-21", to: "2026-12-27" }, "2026-12-24")).toEqual({ from: "2026-12-24", to: "2026-12-27" });
    expect(() => rangeOf({ from: "2026-12-01", to: "2026-12-10" }, "2026-12-24")).toThrow("Those days are over");
    expect(() => rangeOf({ from: "2027-01-10", to: "2027-01-01" }, "2026-12-24")).toThrow("before the first");
    expect(() => rangeOf({ to: "2027-03-01" }, "2026-12-24")).toThrow("at most 28 days");
    expect(() => rangeOf({ from: "tomorrow" }, "2026-12-24")).toThrow("YYYY-MM-DD");
  });
  it("cuts a very full stretch from its far end and says how much", async () => {
    const list = Array.from({ length: 100 }, (_, i) => event(`Meeting number ${i} about the plan`, `2026-12-${25 + Math.floor(i / 20)}T10:00`, `2026-12-${25 + Math.floor(i / 20)}T11:00`, { people: ["Somebody Longname", "Another Longname"] }));
    const got = await ask({ "schedule.events.list.v1": events(...list) }).out;
    expect(JSON.stringify(got).length).toBeLessThan(8000);
    expect(got.days[0]?.day).toBe("2026-12-25");
    expect(got.days.flatMap((d) => d.items).length + (got.more ?? 0)).toBe(100);
    expect(comingUpOf(got)?.more).toBe(got.more);
  });
});

describe("where it is offered", () => {
  const info = (id: string, appId: string): ActionInfo => ({ id, appId, title: id, sideEffect: "none" }) as ActionInfo;
  const own = info(COMING_UP, "dev.mini.agent"), two = [own, info("bills.upcoming.v1", "dev.mini.bills"), info("chores.list.v1", "dev.mini.chores")];
  const has = (list: ActionInfo[], f = {}) => filterActions(list, { mode: "read", ...f }).some((a) => a.id === COMING_UP);
  it("needs two apps to join, stays out of a Room, and an allowlist has to name it", () => {
    expect(has(two)).toBe(true);
    expect(has(two.slice(0, 2))).toBe(false);
    expect(has(two, { comingUp: false })).toBe(false);
    expect(has(two, { allowedActions: ["bills.*"] })).toBe(false);
    expect(has(two, { allowedActions: ["agent.coming.*"] })).toBe(true);
  });
});
