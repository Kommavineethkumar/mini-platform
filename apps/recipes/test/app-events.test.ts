// What Recipes looks for in the everyday apps (appLooks.ts, lookHost.ts), and what keeps a routine that something starts within
// bounds: once for each thing, so many times a day, each in its turn, no circles by way of an app, and a yes where one is needed.
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dayAt, lookFor, newTo } from "../src/appLooks";
import { type Recipe, type Routine, type RunRecord, BUILTIN } from "../src/core";
import { addNext, MAX_NEXT, PER_DAY, perDayOf, startToday } from "../src/eventRest";
import { APP_LOOKED, EVENTS, FINISHED, answersFromEvent } from "../src/events";
import { LOOK } from "../src/lookHost";
import { HAPPENED, happenedFor } from "../src/ready/happened";
import worker from "../src/worker";
import { fakeCtx, type FakeOpts } from "./fake-ctx";

const apps = new URL("../../", import.meta.url);
type Listed = { id: string; appId: string; sideEffect: string };
const ALL: Listed[] = readdirSync(apps).flatMap((dir) => {
  try { const m = JSON.parse(readFileSync(new URL(`${dir}/manifest.json`, apps), "utf8")); return (m.actions ?? []).map((a: Listed) => ({ ...a, appId: m.id })); } catch { return []; }
});
const BILLS = { kind: "app", appId: "dev.mini.bills" } as never;
const at = (day: number, hour: number) => vi.setSystemTime(new Date(2026, 11, day, hour, 5));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); at(24, 10); });
afterEach(() => { vi.useRealTimers(); });

const note = [{ action: "notes.append.v1", input: { title: "Log", text: "{{event.title}}" } }];
const rec = (id: string, o: object = {}) => {
  const r = { id, title: id, description: "", icon: "note", category: "notes", mode: "ask", apps: [], prompt: "", inputs: [], steps: note, ...o } as { steps: { action: string }[] };
  return { actions: r.steps.map((s) => s.action), ...r };
};

/** Recipes and routines, with a host that runs what it is told to when `settle` is called. `said`: what each app answers. */
async function rig(recipes: object[], said: Record<string, unknown> = {}, o: FakeOpts = {}) {
  const due: string[] = [];
  const f = fakeCtx({ actions: ALL, schedule: { onRun: ({ id }) => { due.push(id); return { started: true }; } }, ...o, invoke: async (action, input) => { const v = said[action]; if (v instanceof Error) throw v; return v ?? (await o.invoke?.(action, input)) ?? { id: "n_1" }; } });
  for (const r of recipes) await worker["recipes.save.v1"]({ recipe: r as never }, f.ctx);
  const on = async (recipeId: string, triggerOnEvent: string, more: object = {}) => (await worker["recipes.routine.create.v1"]({ recipeId, triggerOnEvent, ...more } as never, f.ctx)).routine as Routine;
  const settle = async () => { for (let id = due.shift(); id; id = due.shift()) await worker["recipes.routine.fire.v1"]({ routineId: id }, f.ctx); };
  const look = async () => { await worker["recipes.routine.arm.v1"]({}, f.ctx); await settle(); };
  const send = (event: string, payload: object, actor = BILLS) => worker["recipes.trigger.event.v1"]({ event, payload } as never, { ...f.ctx, actor });
  const history = (id: string) => (f.store.get(`history:${id}`) ?? []) as RunRecord[];
  const wrote = () => f.invoked.filter((i) => i.action === "notes.append.v1").map((i) => i.input.text);
  return { ...f, said, due, on, settle, look, send, history, wrote };
}

const TRIPS = { trips: [
  { id: "t1", name: "Goa", from: "2026-12-18", to: "2026-12-23", status: "past" }, { id: "t2", name: "Pisa", from: "2026-12-29", to: "2027-01-02", status: "ahead" },
  { id: "t3", name: "Old", from: "2026-10-01", to: "2026-10-03", status: "past" }, { id: "t4", name: "Some day", status: "open" },
  { id: "t5", name: "Their trip", from: "2026-12-28", to: "2026-12-30", status: "ahead", shared: { iGo: false, going: ["Ben"] } }, { id: "t6", name: "Far", from: "2027-05-01", to: "2027-05-03", status: "ahead" },
] };

describe("what counts", () => {
  const found = (event: string, answer: unknown, day = "2026-12-24") => lookFor(event)?.find(answer, day).map((f) => f.payload.title);
  it("reads each app's own list, and asks only for actions that app has and that only read", () => {
    expect([...APP_LOOKED].sort()).toEqual(["bills.bill.due", "keepintouch.birthday.soon", "spending.limit.passed", "trips.trip.ended", "trips.trip.soon"]);
    for (const event of APP_LOOKED) {
      const look = lookFor(event), a = ALL.find((x) => x.id === look?.action);
      expect(a, event).toMatchObject({ appId: EVENTS[event]?.appId, sideEffect: "none" });
      for (const junk of [null, {}, [], { payments: 3, trips: [null, 4], coming: {}, month: "x" }]) expect(look?.find(junk, "2026-12-24"), event).toEqual([]);
    }
  });
  it("names only causes that are actions somebody has", () => {
    for (const [event, e] of Object.entries(EVENTS)) for (const c of e.causes ?? []) expect(ALL.some((a) => a.id === c), `${event} ${c}`).toBe(true);
  });
  it("a trip that ended within a week, one that starts within a week, and none the person is not going on", () => {
    expect(found("trips.trip.ended", TRIPS)).toEqual(["Goa"]);
    expect(found("trips.trip.ended", TRIPS, "2026-12-23")).toEqual([]); // its last day is still a day of it
    expect(found("trips.trip.ended", TRIPS, "2026-12-31")).toEqual([]);
    expect(found("trips.trip.soon", TRIPS)).toEqual(["Pisa"]);
  });
  it("a bill due today or tomorrow, a birthday and not another date, and a month over its limit without its sum", () => {
    const pay = (id: string, name: string, date: string) => ({ id, name, date });
    expect(found("bills.bill.due", { payments: [pay("a", "Late", "2026-12-20"), pay("b", "Rent", "2026-12-25"), pay("c", "Gas", "2026-12-24"), pay("d", "Later", "2026-12-26")] })).toEqual(["Rent", "Gas"]);
    expect(found("keepintouch.birthday.soon", { coming: [{ id: "p", name: "Ravi", title: "Ravi's birthday", kind: "birthday", date: "2026-12-30" }, { id: "q", name: "Lee", title: "Wedding", kind: "date", date: "2026-12-30" }] })).toEqual(["Ravi's birthday"]);
    const month = (total: number, limit: number | null) => lookFor("spending.limit.passed")?.find({ month: "2026-12", total, limit }, "2026-12-24");
    expect([month(400, 400), month(500, null)]).toEqual([[], []]);
    expect(month(401.5, 400)).toEqual([{ key: "2026-12:400", payload: { month: "2026-12", title: "December 2026" } }]);
  });
  it("counts days on the calendar, over months and years", () => {
    expect([addDays("2026-12-31", 1), addDays("2026-03-01", -1), dayAt(new Date(2026, 11, 31, 23, 59).getTime(), 1)]).toEqual(["2027-01-01", "2026-02-28", "2027-01-01"]);
  });
  it("starts once for each, and again when its day moved; what was over before is no news", () => {
    const look = { over: true as const }, one = [{ key: "t1:a", payload: {} }], two = [...one, { key: "t1:b", payload: {} }];
    const first = newTo("e", look, one, null, 1);
    expect([first.fresh, first.changed]).toEqual([[], true]);
    expect(newTo("e", look, two, first.told, 2).fresh.map((f) => f.key)).toEqual(["t1:b"]);
    expect(newTo("e", {}, one, null, 1).fresh).toHaveLength(1);
    expect(newTo("other", {}, one, first.told, 2).fresh).toHaveLength(1); // kept for what it waited for before
    expect(newTo("e", look, one, first.told, 2).changed).toBe(false);
  });
});

describe("the hourly look", () => {
  it("is there only while a routine waits for such a thing", async () => {
    const t = await rig([rec("a")], { "trips.list.v1": { trips: [] } });
    const plain = await t.on("a", "bills.bill.added");
    expect(t.sched.has(LOOK)).toBe(false);
    const r = await t.on("a", "trips.trip.ended");
    expect(t.sched.get(LOOK)).toMatchObject({ every: 60, catchUp: true, action: "recipes.routine.arm.v1", input: {} });
    await worker["recipes.routine.pause.v1"]({ id: r.id }, t.ctx);
    expect(t.sched.has(LOOK)).toBe(false);
    await worker["recipes.routine.resume.v1"]({ id: r.id }, t.ctx);
    expect(t.sched.has(LOOK)).toBe(true);
    await worker["recipes.routine.delete.v1"]({ id: r.id }, t.ctx);
    expect(t.sched.has(LOOK)).toBe(false);
    expect([...t.store.keys()].filter((k) => k.startsWith("event-") && k.includes(r.id))).toEqual([]);
    await worker["recipes.routine.delete.v1"]({ id: plain.id }, t.ctx);
  });

  it("runs once when a trip is over, in the morning, and not for one that was over before the routine was made", async () => {
    const t = await rig([rec("a")], { "trips.list.v1": TRIPS });
    const r = await t.on("a", "trips.trip.ended");
    await t.look();
    expect(t.wrote()).toEqual([]);
    at(24, 11);
    t.said["trips.list.v1"] = { trips: [...TRIPS.trips, { id: "t9", name: "Weekend", from: "2026-12-24", to: "2026-12-24", status: "now" }] };
    await t.look();
    at(25, 6);
    await t.look();
    expect(t.wrote()).toEqual([]); // nobody wants it at six
    at(25, 8);
    await t.look(); await t.look();
    at(26, 9);
    await t.look();
    expect(t.wrote()).toEqual(["Weekend"]);
    expect(t.history(r.id)).toHaveLength(1);
    expect(t.history(r.id)[0]).toMatchObject({ status: "ok", event: "trips.trip.ended" });
  });

  it("asks each app once a look however many wait, and takes two of the same day one after the other", async () => {
    const t = await rig([rec("a"), rec("b", { title: "b" })], { "trips.list.v1": { trips: [] } });
    await t.on("a", "trips.trip.soon"); await t.on("b", "trips.trip.ended");
    t.said["trips.list.v1"] = { trips: [{ id: "x", name: "One", from: "2026-12-26", to: "2026-12-27" }, { id: "y", name: "Two", from: "2026-12-27", to: "2026-12-28" }] };
    t.invoked.length = 0;
    await t.look();
    expect(t.invoked.filter((i) => i.action === "trips.list.v1")).toHaveLength(1);
    expect(t.wrote()).toEqual(["One", "Two"]);
  });

  it("pauses with a reason when the app can't be asked three times in a row, and not for a slip", async () => {
    const t = await rig([rec("a")], { "trips.list.v1": { trips: [] } });
    const r = await t.on("a", "trips.trip.ended"), gone = Object.assign(new Error("No installed app provides trips.list.v1"), { code: "not_found" });
    const state = () => t.store.get(`routine:${r.id}`) as Routine;
    t.said["trips.list.v1"] = Object.assign(new Error("slow"), { code: "timeout" });
    for (let i = 0; i < 4; i++) await t.look();
    t.said["trips.list.v1"] = gone;
    await t.look(); await t.look();
    expect(state().enabled).toBe(true);
    await t.look();
    expect(state()).toMatchObject({ enabled: false, pausedReason: "Trips can’t be asked here, so nothing can tell when a trip is over." });
  });
});

describe("within bounds", () => {
  it("starts so many times a day, says that the rest was left out, and goes on the day after", async () => {
    const t = await rig([rec("a")]);
    const r = await t.on("a", "bills.bill.added", { perDay: 2 });
    expect(r).toMatchObject({ perDay: 2, cooldownSec: 0 });
    for (const title of ["One", "Two", "Three", "Four"]) { await t.send("bills.bill.added", { title }); await t.settle(); }
    expect(t.wrote()).toEqual(["One", "Two"]);
    expect(t.history(r.id)[0]).toMatchObject({ status: "skipped", missed: { why: "many", count: 2 }, summary: "Not started 2 times: it had started 2 times in 24 hours, the most it may. You can change that in the routine, under More options." });
    expect((t.store.get(`routine:${r.id}`) as Routine).enabled).toBe(true);
    at(25, 11);
    await t.send("bills.bill.added", { title: "Five" }); await t.settle();
    expect(t.wrote()).toEqual(["One", "Two", "Five"]);
  });
  it("has a limit without being asked for one, but one after another recipe goes by that one's times", () => {
    expect([perDayOf({ triggerOnEvent: "teamboard.task.done" }), perDayOf({ triggerOnEvent: FINISHED }), perDayOf({}), perDayOf({ perDay: 3, triggerOnEvent: FINISHED }), perDayOf({ perDay: 0 }), perDayOf({ perDay: 9e9 })]).toEqual([PER_DAY, undefined, undefined, 3, 1, 500]);
    expect(startToday([1, 2], 2, 5)).toBeNull();
    expect(startToday("x", 1, 5)).toEqual([5]);
  });

  it("gives each bill its turn when several come at once, and keeps no more than fit", async () => {
    const t = await rig([rec("a")]);
    const r = await t.on("a", "bills.bill.added");
    expect(await t.send("bills.bill.added", { title: "One" })).toMatchObject({ started: 1 });
    expect(await t.send("bills.bill.added", { title: "Two" })).toEqual({ records: [], started: 0, later: 1 });
    await t.send("bills.bill.added", { title: "Three" });
    expect(t.sched.has(LOOK)).toBe(true); // it goes on with them, should nothing else
    await t.settle();
    expect(t.wrote()).toEqual(["One", "Two", "Three"]);
    expect(t.store.has(`event-turn:${r.id}`)).toBe(false);
    await t.look();
    expect(t.sched.has(LOOK)).toBe(false);
    const full = Array.from({ length: MAX_NEXT }, () => ({ event: "e", payload: {}, from: "", by: "you" as const, at: 1 }));
    expect(addNext(full, { ...full[0], at: 2 } as never, 2)).toBeNull();
    expect(addNext(full, { ...full[0], at: 9e9 } as never, 9e9)).toHaveLength(1); // the others are old news by then
  });

  it("keeps one that background work held back, and starts it at the next look", async () => {
    let held = true;
    const t = await rig([rec("a")], {}, { schedule: { onRun: ({ id }) => { if (held) throw Object.assign(new Error("Paused"), { code: "conflict" }); t.due.push(id); return { started: true }; } } });
    await t.on("a", "bills.bill.added");
    expect(await t.send("bills.bill.added", { title: "One" })).toMatchObject({ later: 1 });
    held = false;
    await t.look();
    expect(t.wrote()).toEqual(["One"]);
  });
});

describe("while all routines are paused", () => {
  it("starts nothing the look finds, and does not make up for it", async () => {
    const t = await rig([rec("a")], { "trips.list.v1": { trips: [] } });
    const r = await t.on("a", "trips.trip.soon");
    await worker["recipes.routines.pause.v1"]({}, t.ctx);
    t.said["trips.list.v1"] = TRIPS;
    await t.look();
    expect([t.wrote(), t.history(r.id)[0]?.status]).toEqual([[], "skipped"]);
    await worker["recipes.routines.resume.v1"]({}, t.ctx);
    await t.look();
    expect(t.wrote()).toEqual([]);
  });
  it("keeps what already waited its turn, for after the pause", async () => {
    const t = await rig([rec("a")]);
    await t.on("a", "bills.bill.added");
    await t.send("bills.bill.added", { title: "Rent" });
    const id = t.due[0] as string;
    t.store.set(`event-turn:${id}`, [{ event: "bills.bill.added", payload: { title: "Gas" }, from: "app:dev.mini.bills", by: "app:dev.mini.bills", at: Date.now() }]);
    await worker["recipes.routines.pause.v1"]({}, t.ctx);
    await t.look();
    expect(t.wrote()).toEqual([]);
    await worker["recipes.routines.resume.v1"]({}, t.ctx);
    await t.look();
    expect(t.wrote()).toEqual(["Gas"]);
  });
});

describe("no circles by way of an app", () => {
  const adds = (id: string, action: string) => rec(id, { steps: [{ action, input: {} }] });
  it("refuses a recipe that may make its own event happen, and two that may make each other's", async () => {
    const t = await rig([adds("add-trip", "trips.add.v1"), adds("add-bill", "bills.add.v1")], { "trips.list.v1": { trips: [] }, "bills.upcoming.v1": { payments: [] } });
    await expect(t.on("add-trip", "trips.trip.ended")).rejects.toThrow("keep starting itself again");
    await t.on("add-trip", "bills.bill.due");
    await expect(t.on("add-bill", "trips.trip.ended")).rejects.toThrow("“add-bill” can make that a bill is due tomorrow, which starts “add-trip”, so they would keep starting each other. Pick something else to wait for.");
    await t.on("add-bill", "spending.limit.passed"); // nothing here leads back to it
  });
  it("finds one that goes round by way of a third, and of a recipe that runs after another", async () => {
    const t = await rig([adds("add-trip", "trips.add.v1"), adds("add-bill", "bills.add.v1"), rec("log"), adds("spend", "spending.add.v1")], { "trips.list.v1": { trips: [] }, "bills.upcoming.v1": { payments: [] } });
    await t.on("log", "trips.trip.soon");
    await worker["recipes.routine.create.v1"]({ recipeId: "spend", triggerOnEvent: FINISHED, after: { recipeId: "log" } } as never, t.ctx);
    await t.on("add-bill", "spending.limit.passed");
    await expect(t.on("add-trip", "bills.bill.due")).rejects.toThrow("“add-trip” can make that a trip is a week away, which starts “log”, so they would keep starting each other.");
  });
  it("stops one that a changed recipe closed later, when it would run", async () => {
    const t = await rig([rec("a"), adds("add-bill", "bills.add.v1")], { "trips.list.v1": { trips: [] }, "bills.upcoming.v1": { payments: [] } });
    const a = await t.on("a", "bills.bill.due");
    await t.on("add-bill", "trips.trip.ended");
    t.store.set("recipe:a", { ...(t.store.get("recipe:a") as Recipe), ...adds("a", "trips.add.v1") });
    t.said["bills.upcoming.v1"] = { payments: [{ id: "b", name: "Rent", date: "2026-12-25" }] };
    await t.look();
    expect(t.invoked.map((i) => i.action)).not.toContain("trips.add.v1");
    expect(t.history(a.id)[0]).toMatchObject({ status: "error", summary: expect.stringContaining("keep starting each other") });
  });
});

describe("what needs a yes", () => {
  const MAIL = { action: "mail.send.v1", label: "Send the summary", input: { to: "me@example.org", text: "{{event.title}}" } };
  const EXTRA = [...ALL, { id: "mail.send.v1", appId: "dev.acme.mail", sideEffect: "external" }];
  const waits = async (o: object = {}) => {
    const t = await rig([rec("a", { steps: [...note, MAIL, { action: "notes.append.v1", input: { title: "Log", text: "after" } }], ...o })], {}, { actions: EXTRA });
    const r = await t.on("a", "bills.bill.added");
    await t.send("bills.bill.added", { title: "Rent" }); await t.settle();
    return { ...t, r, run: t.history(r.id)[0] as RunRecord, sent: () => t.invoked.filter((i) => i.action === "mail.send.v1").map((i) => i.input) };
  };
  const answer = (t: { ctx: never }, run: RunRecord, yes: boolean, actor?: object) => worker["recipes.run.answer.v1"]({ runId: run.id, step: run.waiting?.step, yes } as never, { ...(t.ctx as object), ...(actor ? { actor } : {}) } as never);

  it("does what is allowed, waits at the rest with what it would send, and goes on with a yes", async () => {
    const t = await waits();
    expect(t.wrote()).toEqual(["Rent"]);
    expect(t.run).toMatchObject({ status: "waiting", event: "bills.bill.added", summary: "Waiting for your answer: Go ahead with “Send the summary”?", waiting: { step: 1, kind: "yesno", goAhead: true, given: { to: "me@example.org", text: "Rent" } } });
    await expect(answer(t as never, t.run, true, { kind: "agent", appId: "dev.mini.agent" })).rejects.toThrow("Only you can answer");
    expect(t.sent()).toEqual([]);
    expect(await answer(t as never, t.run, true)).toMatchObject({ status: "ok", event: "bills.bill.added" });
    expect(t.sent()).toEqual([{ to: "me@example.org", text: "Rent" }]);
    expect(t.wrote()).toEqual(["Rent", "after"]); // the first step was not done again
    await expect(answer(t as never, t.run, true)).rejects.toThrow("not waiting");
  });
  it("leaves out only that step with a no", async () => {
    const t = await waits();
    const out = await answer(t as never, t.run, false);
    expect(out).toMatchObject({ status: "partial" });
    expect(out.steps[1]).toMatchObject({ action: "mail.send.v1", label: "Send the summary", status: "skipped", error: "you said no to it" });
    expect([t.sent(), t.wrote()]).toEqual([[], ["Rent", "after"]]);
  });
  it("asks for each such step of its own, and a yes to one is no yes to the next", async () => {
    const t = await waits({ steps: [MAIL, { ...MAIL, label: "Send it again" }] });
    const second = await answer(t as never, t.run, true);
    expect(second).toMatchObject({ status: "waiting", waiting: { step: 1, question: "Go ahead with “Send it again”?" } });
    expect(t.sent()).toHaveLength(1);
  });
  it("keeps the next bill for after the answer", async () => {
    const t = await waits();
    expect(await t.send("bills.bill.added", { title: "Gas" })).toMatchObject({ later: 1 });
    await t.settle();
    expect(t.wrote()).toEqual(["Rent"]);
    await answer(t as never, t.run, true); await t.settle();
    expect(t.wrote()).toEqual(["Rent", "after", "Gas"]);
    expect(t.history(t.r.id).map((h) => h.status)).toEqual(["waiting", "ok"]);
  });
  it("never does more than read for one that may only read, and never what the person took off the routine's list", async () => {
    const read = await waits({ mode: "read", steps: [MAIL] });
    expect(read.run).toMatchObject({ steps: [{ status: "skipped" }] });
    const t = await rig([rec("a", { mode: "full", steps: [{ ...MAIL, ask: true }] })], {}, { actions: EXTRA });
    const r = await t.on("a", "bills.bill.added");
    t.store.set(`routine:${r.id}`, { ...r, allow: ["notes.append.v1"] });
    await t.send("bills.bill.added", { title: "Rent" }); await t.settle();
    expect(t.history(r.id)[0]).toMatchObject({ steps: [{ status: "skipped", error: "it is not on this routine's list of allowed actions" }] });
  });
  it("still leaves such a step out on a schedule, as before", async () => {
    const t = await rig([rec("a", { steps: [MAIL] })], {}, { actions: EXTRA });
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "a", daily: "09:00" } as never, t.ctx);
    await worker["recipes.routine.fire.v1"]({ routineId: routine.id, scheduledFor: Date.now() }, t.ctx);
    expect(t.history(routine.id)[0]?.steps[0]).toMatchObject({ status: "skipped" });
  });
  it("shows no password the person typed into the recipe", async () => {
    const t = await rig([rec("a", { inputs: [{ name: "password", label: "Password", type: "text" }], steps: [{ ...MAIL, input: { to: "x", text: "it is {{password}}" } }] })], {}, { actions: EXTRA });
    const r = await t.on("a", "bills.bill.added", { inputs: { password: "plum-tree" } });
    await t.send("bills.bill.added", { title: "Rent" }); await t.settle();
    expect(JSON.stringify(t.history(r.id))).not.toContain("plum-tree");
    await answer(t as never, t.history(r.id)[0] as RunRecord, true);
    expect(t.invoked.at(-1)?.input).toMatchObject({ text: "it is plum-tree" });
  });
});

describe("the ready-made ones", () => {
  it.each(HAPPENED.map((h) => [h.id, h] as const))("%s runs a built-in recipe on its own event, needs no yes, and can't start itself", async (_id, h) => {
    expect(BUILTIN).toContain(h.recipe);
    expect(EVENTS[h.event]).toMatchObject({ appId: h.app });
    const t = await rig([], { "sharedcosts.owed.v1": { count: 1, text: "- Ben pays you ₹40" }, "trips.next.v1": { count: 1, trip: { name: "Pisa" }, text: "Pisa, in 5 days", plan: "", packing: "", toPack: 0 } });
    const r = await t.on(h.recipe.id, h.event, { eventInputs: h.eventInputs });
    const payload = Object.fromEntries((EVENTS[h.event]?.things ?? []).map((x) => [x.key, `the ${x.key}`]));
    await t.send(h.event, payload, { kind: "app", appId: h.app } as never); await t.settle();
    expect(t.history(r.id)[0], JSON.stringify(t.history(r.id)[0]?.steps)).toMatchObject({ status: "ok", event: h.event });
    expect(Object.keys(answersFromEvent(h.event, payload, h.recipe.inputs, {}, h.eventInputs))).toEqual(Object.keys(h.eventInputs));
    for (const s of h.recipe.steps) if (!s.action.startsWith("recipes.")) expect(["none", "local"], s.action).toContain(ALL.find((a) => a.id === s.action)?.sideEffect);
  });
  it("are offered where their app is, once", () => {
    const here = new Set(["dev.mini.trips", "dev.mini.notes"]);
    expect(happenedFor(here, ALL).map((h) => h.id)).toEqual(["trip-over", "trip-near"]);
    expect(happenedFor(here, ALL, [{ recipeId: "after-my-trip", triggerOnEvent: "trips.trip.ended" }]).map((h) => h.id)).toEqual(["trip-near"]);
    expect(happenedFor(here, [])).toEqual([]);
  });
});
