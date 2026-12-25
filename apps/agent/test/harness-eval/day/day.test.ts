// @vitest-environment happy-dom
// One person's Thursday in Mini, from planning the day to a long chat in the evening, in one go: every agent feature on, one after
// another in the same Mini, with what is kept in the apps read back after each part. The features have their own tests; this holds
// what goes wrong between them. The model is a script, so this says nothing of what a real one would choose to do or say.
import { madeThings } from "../../../src/core/madeThings";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CompleteRequest } from "../../../src/core/types";
import { Day, steps } from "./mini";

vi.setConfig({ testTimeout: 30_000 });
const TODAY = "2026-03-12", TOMORROW = "2026-03-13";
const d = new Day({
  settings: { schedule: { chatReadsPrivate: true } },
  home: {
    files: { "Receipts/lamp.txt": "IKEA Pune\n12 March 2026\nDesk lamp FORSA 2499.00\nBatteries AA 199.00\nTotal INR 2698.00\nReturn within 365 days with this receipt" },
    board: [{ id: "task_1", title: "Launch page copy", column: "Doing", due: TODAY, assignee: "Me" }, { id: "task_2", title: "Pick pictures", column: "To do", due: "2026-03-16", assignee: "Me" }],
  },
  did: [
    ["spending.currency.set.v1", { currency: "INR" }], ["bills.currency.set.v1", { currency: "INR" }],
    ["schedule.event.create.v1", { title: "Standup", date: TODAY, time: "10:00", minutes: 30 }], ["schedule.event.create.v1", { title: "Dentist, Dr Rao", date: TODAY, time: "16:00", minutes: 60 }], ["schedule.event.create.v1", { title: "Design review", date: TODAY, time: "14:00", minutes: 60 }],
    ["sharedcosts.group.add.v1", { name: "Flat", people: ["Arun"], currency: "INR" }], ["bills.add.v1", { name: "Electricity", amount: 1850, howOften: "1 month", next: "2026-03-14", payMyself: true }],
    ["trips.add.v1", { name: "Goa", from: "2026-04-10", to: "2026-04-13", bookings: [{ type: "train", title: "Mandovi Express", from: "2026-04-10", fromTime: "10:10" }], todo: [{ text: "Pay the villa" }] }],
    ["habits.add.v1", { name: "Walk" }], ["chores.add.v1", { name: "Water the plants", rhythm: "every 3 days", lastDone: "2026-03-09" }],
    ["cookbook.dish.add.v1", { name: "Lemon rice", ingredients: ["1 lemon", "200 g rice"], steps: ["Cook"] }],
  ],
});
/** Whatever went to the log over the day: nothing should. */
const log: string[] = [];
beforeAll(async () => {
  for (const k of ["warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { log.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" ")); });
  await d.start();
  await d.c.rules.save({ text: "Never book me before 10", check: { kind: "book", then: "stop", when: { from: 0, to: 600 } } });
}, 30_000);
afterAll(() => { d.stop(); vi.restoreAllMocks(); });

/** What an action answered, out of the fence that says it is data. */
const json = (x: { text: string }): any => JSON.parse(x.text.slice(x.text.indexOf("{"), x.text.lastIndexOf("}") + 1));
type Reply = Awaited<ReturnType<Day["says"]>>;
const notices = (r: Reply) => r.run.segments.flatMap((s) => (s.type === "notice" ? [s.text] : [])).join("\n");
const failed = (r: Reply) => steps(r.run).filter((s) => s.status !== "ok").map((s) => `${s.action}: ${s.error ?? s.status}`);
const asked = (r: Reply) => r.asks.map((a) => a.action ?? a.question);

const events = async (from: string, to = from): Promise<string[]> => (await d.see("schedule.events.list.v1", { from, to })).events.map((e: any) => `${e.start.slice(5, 16)} ${e.title}`).sort();
const spent = async (): Promise<string[]> => (await d.see("spending.month.v1")).entries.map((e: any) => `${e.what} ${e.amount}`).sort();
/** Everything the day touches, as the person would read it in the apps. */
const all = async () => {
  const trip = await d.see("trips.get.v1", { trip: "Goa" });
  return {
    events: [...await events(TODAY, TOMORROW), ...await events("2026-04-01", "2026-04-30")], spent: await spent(),
    bills: (await d.see("bills.list.v1")).bills.map((b: any) => `${b.name} ${b.next}`).sort(),
    costs: (await d.see("sharedcosts.groups.list.v1")).groups.map((g: any) => g.name).sort(), flat: JSON.stringify(await d.see("sharedcosts.balances.v1", { group: "Flat" })),
    things: (await d.see("belongings.search.v1")).things.map((t: any) => t.name),
    trip: [trip.trip.from, trip.trip.to, ...trip.bookings.map((b: any) => `${b.title} ${b.from} ${b.fromTime}`), ...trip.packing.groups.flatMap((g: any) => g.items.map((i: any) => i.name)), ...(trip.todo ?? []).map((t: any) => `${t.text} ${!!t.done}`)],
    reminders: (await d.see("platform.reminder.list.v1")).reminders.map((x: any) => x.text), notes: (await d.see("notes.list.v1")).notes.map((n: any) => n.title).sort(),
    walk: (await d.see("habits.today.v1")).done, plants: (await d.see("chores.list.v1")).chores[0].doneToday, week: JSON.stringify((await d.see("cookbook.week.get.v1", { from: TODAY })).days), shopping: JSON.stringify((await d.see("cookbook.shopping.list.v1")).groups),
  };
};

describe("the morning", () => {
  it("plans the day around the meetings, by the person's rule, with one question", async () => {
    const r = await d.says("Plan my day around my meetings", function* (m) {
      const { blocks } = json(yield* m.use("schedule.day.plan.v1", { date: TODAY }));
      yield* m.use("schedule.day.save.v1", { date: TODAY, blocks });
      yield* m.say("It is on your schedule.");
    });
    expect([failed(r), asked(r)]).toEqual([[], ["schedule.day.save.v1"]]);
    const now = await events(TODAY);
    expect(now).toEqual(expect.arrayContaining(["03-12T10:00 Standup", "03-12T14:00 Design review", "03-12T16:00 Dentist, Dr Rao"]));
    expect(now.filter((e) => /Launch page copy/.test(e)).length).toBeGreaterThan(0);
    expect(now.filter((e) => e < "03-12T10")).toEqual([]);
  });

  it("holds the rule on every way to book: one event, a day plan, a list of changes and a new trip", async () => {
    const before = await all(), early = { title: "Call the bank", date: TOMORROW, time: "09:00" };
    const r = await d.says("Put a call with the bank tomorrow at 9, and write down the phone bill of 499", function* (m) {
      yield* m.all([{ action: "schedule.event.create.v1", input: early }, { action: "bills.add.v1", input: { name: "Phone", amount: 499, howOften: "1 month", next: "2026-03-20" } }]);
      yield* m.use("schedule.day.save.v1", { date: TOMORROW, blocks: [{ title: "Call the bank", start: "09:00", minutes: 30 }] });
      yield* m.use("trips.add.v1", { name: "Bank", from: TOMORROW, to: TOMORROW, plan: [{ text: "Call", day: TOMORROW, time: "09:00" }] });
      yield* m.together("The bank", [{ action: "schedule.event.create.v1", input: early }, { action: "notes.create.v1", input: { text: "Ask the bank about the card" } }]);
      yield* m.say("Your rule stopped the call at 9.");
    });
    expect(notices(r)).toContain("Never book me before 10");
    const after = await all();
    expect([after.events, after.trip, after.bills]).toEqual([before.events, before.trip, ["Electricity 2026-03-14", "Phone 2026-03-20"]]);
    expect((await d.see("trips.list.v1")).trips.map((t: any) => t.name)).toEqual(["Goa"]);
  });

  it("moves a meeting and the plan around it, and leaves nothing twice", async () => {
    const r = await d.says("The design review moved to 3 PM. Fix my plan and remind me 10 minutes before", function* (m) {
      const id = json(yield* m.use("schedule.events.list.v1", { from: TODAY, to: TODAY })).events.find((e: any) => e.title === "Design review").id;
      yield* m.use("schedule.event.change.v1", { id, time: "15:00" });
      const plan = json(yield* m.use("schedule.day.plan.v1", { date: TODAY }));
      yield* m.all([{ action: "schedule.day.save.v1", input: { date: TODAY, blocks: plan.blocks, remove: plan.remove ?? [] } }, { action: "platform.reminder.set.v1", input: { text: "Design review", at: `${TODAY}T14:50Z`, tzOffsetMinutes: 0 } }]);
      yield* m.say("Moved.");
    });
    expect(failed(r)).toEqual([]);
    const now = await events(TODAY);
    expect(now).toContain("03-12T15:00 Design review");
    expect(now.filter((e) => /Design review/.test(e))).toHaveLength(1);
    expect(new Set(now).size).toBe(now.length);
    expect((await all()).reminders).toEqual(["Design review"]);
  });
});

describe("the middle of the day", () => {
  it("writes a receipt down in three apps at once, on one yes", async () => {
    d.goTo(`${TODAY}T11:30`);
    const before = await all();
    const r = await d.says("Here is a receipt, Receipts/lamp.txt. Put it where it belongs and split it with Arun", function* (m) {
      yield* m.use("files.read.v1", { path: "Receipts/lamp.txt" });
      const lamp = { name: "Desk lamp FORSA", price: 2499, returnDays: 365 };
      yield* m.use("agent.receipt.review.v1", { shop: "IKEA Pune", date: TODAY, total: 2698, currency: "INR", lines: [{ text: "Desk lamp FORSA", amount: 2499 }, { text: "Batteries AA", amount: 199 }], belongings: [lamp] });
      yield* m.together("The lamp", [
        { action: "spending.add.v1", input: { amount: 2698, what: "IKEA Pune", category: "Home", date: TODAY } }, { action: "belongings.add.v1", input: { ...lamp, bought: TODAY, from: "IKEA Pune" } }, { action: "sharedcosts.cost.add.v1", input: { group: "Flat", what: "IKEA Pune", amount: 2698 } },
      ]);
      yield* m.say("Done.");
    });
    expect([failed(r), r.asks.length]).toEqual([[], 1]);
    const now = await all();
    expect([now.spent, now.things, now.flat.includes("1349")]).toEqual([["IKEA Pune 2698"], ["Desk lamp FORSA"], true]);
    expect(now.events).toEqual(before.events);
  });

  it("moves a trip and all that goes with it, says what stayed behind, and Undo all puts every app back", async () => {
    d.goTo(`${TODAY}T12:10`);
    const before = await all();
    let said = "";
    const r = await d.says("Goa moves a week later, 17 to 20 April. Change the trip and everything with it", function* (m) {
      const trip = json(yield* m.use("trips.list.v1", {})).trips[0].id;
      said = (yield* m.together("Goa a week later", [
        { action: "trips.update.v1", input: { trip, from: "2026-04-17", to: "2026-04-20", movePlan: true } }, { action: "schedule.event.create.v1", input: { title: "Mandovi Express to Goa", date: "2026-04-17", time: "10:10", minutes: 60 } },
        { action: "platform.reminder.set.v1", input: { text: "Pack for Goa", at: "2026-04-16T19:00Z", tzOffsetMinutes: 0 } }, { action: "notes.create.v1", input: { text: "Goa\n\n- Sunscreen\n- Chargers" } },
        { action: "trips.packing.add.v1", input: { trip, items: ["Sunscreen", "Chargers"] } }, { action: "sharedcosts.group.add.v1", input: { name: "Goa", people: ["Meera"], currency: "INR" } },
      ])).text;
      yield* m.say("Goa is a week later.");
    });
    expect([failed(r), r.asks.length]).toEqual([[], 1]);
    // The train is booked for the day it was, and the agent is told.
    expect(said).toContain("Mandovi Express, 10 Apr");
    expect((await all()).trip).toEqual(expect.arrayContaining(["2026-04-17", "Mandovi Express 2026-04-10 10:10", "Sunscreen"]));
    const step = r.run.steps.find((s) => s.together)!;
    await d.c.undoTogether(r.run.id, step.id);
    expect(await all()).toEqual(before);
    let recalled = "";
    await d.says("Where are we with Goa?", function* (m) { recalled = yield* m.recall(/[\s\S]*/); yield* m.say("It is back on 10 April."); });
    expect(recalled).toMatch(/undid|put back|took back/i);
  });

  it("goes back in the chat through seven apps, and Undo of that brings all of it again", async () => {
    const before = await all(), at = d.conv.items.length;
    const house = await d.says("Tick my walk, water the plants, mark the electricity bill paid for March and April, and plan lemon rice for tonight with its shopping", function* (m) {
      yield* m.all([{ action: "habits.tick.v1", input: { name: "Walk" } }, { action: "chores.done.v1", input: { name: "Water the plants" } }, { action: "bills.paid.v1", input: { name: "Electricity" } }, { action: "cookbook.week.plan.v1", input: { date: TODAY, dish: "Lemon rice" } }]);
      yield* m.use("bills.paid.v1", { name: "Electricity" });
      yield* m.use("cookbook.shopping.add.v1", { dish: "Lemon rice" });
      yield* m.say("All done.");
    });
    const r = await d.says("Block an hour for the villa tomorrow, put a call with them at 4, write down 55 for tea and ask for a window seat on the train", function* (m) {
      yield* m.use("schedule.day.save.v1", { date: TOMORROW, blocks: [{ title: "The villa", start: "11:00", minutes: 60 }] });
      const { id } = json(yield* m.use("schedule.event.create.v1", { title: "Call the villa", date: TOMORROW, time: "15:00" }));
      yield* m.use("schedule.event.change.v1", { id, time: "16:00" });
      yield* m.use("schedule.event.change.v1", { id, title: "Call the villa in Goa" });
      yield* m.use("spending.add.v1", { amount: 55, what: "Tea" });
      yield* m.use("trips.booking.update.v1", { trip: "Goa", item: "Mandovi Express", note: "Window seat" });
      yield* m.say("All done.");
    });
    expect([failed(house), failed(r)]).toEqual([[], []]);
    const done = await all();
    expect([done.walk, done.plants, done.bills[0], done.spent, done.events]).toEqual([1, true, "Electricity 2026-05-14", ["IKEA Pune 2698", "Tea 55"], expect.arrayContaining(["03-13T11:00 The villa", "03-13T16:00 Call the villa in Goa"])]);
    const item = d.conv.items[at]!, look = await d.c.previewRewind(item.id);
    expect([look.apps?.refused, look.stays]).toEqual([[], undefined]);
    const told = structuredClone(d.conv.fileNotes);
    const back = await d.c.goBack(item.id, { apps: look.apps!.ready.map((a) => a.id) });
    expect(back).toMatchObject({ ok: true });
    expect(await all()).toEqual(before);
    expect(d.conv.items).toHaveLength(at);
    const again = await d.c.undoGoBack();
    expect(again).not.toMatchObject({ ok: false });
    expect(await all()).toEqual(done);
    expect(d.conv.items.length).toBeGreaterThan(at);
    expect(d.conv.fileNotes, "the agent is told of a change that is not there any more").toEqual(told);
  });

  it("asks before a private appointment reaches the team, in the one question there is", async () => {
    d.goTo(`${TODAY}T13:00`);
    const before = d.privateAsks.length;
    const r = await d.says("Write on the Launch page copy task that the last paragraph is still missing", function* (m) {
      yield* m.use("schedule.events.list.v1", { from: TODAY, to: TODAY });
      yield* m.use("teamboard.task.update.v1", { id: "task_1", notes: "The last paragraph is still missing. I will finish it after Dentist, Dr Rao at 4." });
      yield* m.say("Told them.");
    });
    expect(d.privateAsks.slice(before).map((a) => [a.action, a.told.facts.map((f) => f.text), a.told.seenBy])).toEqual([["teamboard.task.update.v1", ["Dentist, Dr Rao"], "Everyone in this workspace"]]);
    expect(r.asks).toHaveLength(1);
  });
});

describe("the afternoon", () => {
  it("goes on with the other model when one goes down halfway, and does nothing twice", async () => {
    d.change({ fallbackModel: "openai::gpt-6" });
    const before = await spent();
    let n = 0;
    d.down = (req) => (req.model === "claude-sonnet" && ++n > 2 ? Object.assign(new Error("Rate limit reached"), { code: "upstream_error", detail: { provider: "anthropic", attempts: 1, status: 429, retryAfterMs: 3_600_000 } }) : undefined);
    const r = await d.says("Write down 320 for lunch and 90 for the bus, and add buy a gift for Leela to my notes", function* (m) {
      yield* m.use("spending.add.v1", { amount: 320, what: "Lunch" });
      yield* m.use("spending.add.v1", { amount: 90, what: "Bus" });
      yield* m.use("notes.create.v1", { text: "Buy a gift for Leela" });
      yield* m.say("Written down.");
    });
    d.down = undefined;
    expect([r.run.status, failed(r), [...new Set(r.requests.map((q) => q.model))]]).toEqual(["done", [], ["claude-sonnet", "gpt-6"]]);
    expect(notices(r)).toContain("GPT-6");
    expect(await spent()).toEqual([...before, "Bus 90", "Lunch 320"].sort());
    // The chat keeps the model the person picked, and it is asked again once its time is up.
    d.goTo(`${TODAY}T15:00`);
    expect((await d.says("Thanks", function* (m) { yield* m.say("You are welcome."); })).requests[0]?.model).toBe("claude-sonnet");
  });

  it("picks a job up again after Mini was closed in the middle of it, with nothing done or asked twice", async () => {
    d.goTo(`${TODAY}T16:10`);
    const before = await spent();
    let calls = 0;
    d.onCall = () => (++calls === 3 ? new Promise(() => {}) : undefined);
    d.asks = [];
    d.player.start(function* (m) {
      yield* m.use("trips.booking.add.v1", { trip: "Goa", type: "train", title: "Mandovi Express back", from: "2026-04-13", fromTime: "10:15" });
      yield* m.use("spending.add.v1", { amount: 2400, what: "Train tickets Goa", category: "Travel" });
      yield* m.use("trips.todo.update.v1", { trip: "Goa", item: "Pay the villa", done: true });
      yield* m.say("All three are in.");
    });
    void d.c.send("I got the train tickets back: put them on the trip, write 2400 in spending, and tick Pay the villa", { typed: true, asked: true } as never);
    while (calls < 3) await new Promise((z) => setTimeout(z, 10));
    await new Promise((z) => setTimeout(z, 50));
    d.onCall = undefined;
    d.goTo(`${TODAY}T16:20`);
    const sent = d.sent.length;
    await d.openView();
    await d.c.resumeInterrupted(d.conv.lastRunId!);
    await d.c.session.idle();
    const r = await d.last(sent);
    expect([r.run.status, failed(r), asked(r)]).toEqual(["done", [], ["trips.booking.add.v1", "spending.add.v1", "trips.todo.update.v1"]]);
    expect(await spent()).toEqual([...before, "Train tickets Goa 2400"].sort());
    expect((await all()).trip.filter((x: string) => /back|villa/.test(x))).toEqual(["Mandovi Express back 2026-04-13 10:15", "Pay the villa true"]);
  });
});

describe("the evening, in a chat grown long", () => {
  const size = (q: CompleteRequest) => Math.round(JSON.stringify([q.system, q.messages, q.tools, q.tail]).length / 3.5);
  it("is shortened in time, lets go of the tools it no longer needs", async () => {
    d.models = d.models.map((x) => ({ ...x, contextWindow: 60_000 }));
    d.stopView();
    await d.openView();
    const LOOKS = [["What did I spend this month?", "spending.month.v1"], ["What bills are coming?", "bills.upcoming.v1"], ["What is on my calendar today?", "schedule.events.list.v1"], ["Which chores are due?", "chores.list.v1"]] as const;
    const sizes: number[] = [], tools: number[] = [], seen = d.player.summaries;
    for (let i = 0; i < 10; i++) {
      const [ask, action] = LOOKS[i % 4]!;
      const r = await d.says(ask, function* (m) { yield* m.use(action, {}); yield* m.say("Here it is."); });
      expect([r.run.status, failed(r)]).toEqual(["done", []]);
      sizes.push(...r.requests.map(size));
      tools.push(...r.requests.map((q) => q.tools?.length ?? 0));
    }
    expect(d.player.summaries).toBeGreaterThan(seen);
    expect(tools.at(-1)).toBeLessThan((tools[0] ?? 0) / 2);
    // Never past the model's window, and not creeping up once shortened.
    expect(Math.max(...sizes)).toBeLessThan(60_000);
  });

  it("still undoes the morning's receipt whole after a restart and a summary, and says why the chat goes back no further", async () => {
    await d.openView();
    const items = d.conv.items, morning = [...(await d.c.store.getRuns(items.flatMap((i) => (i.kind === "run" ? [i.runId] : [])))).values()].find((x) => x.steps.some((s) => s.together?.changes.some((c) => c.action === "belongings.add.v1")))!;
    const listed = () => madeThings(d.c.state.runs[morning.id] ?? morning, undefined, d.c.state.actions).map((t) => t.title);
    expect(listed()).toEqual(["IKEA Pune", "Desk lamp FORSA"]);
    await d.c.undoTogether(morning.id, morning.steps.find((s) => s.together)!.id);
    expect(listed(), "what was put back is still said to be made").toEqual([]);
    const now = await all();
    expect([now.spent.includes("IKEA Pune 2698"), now.things, now.flat.includes("1349")]).toEqual([false, [], false]);
    const early = items.find((i) => i.kind === "user" && i.text.startsWith("Tick my walk"))!;
    expect((await d.c.previewRewind(early.id)).error).toContain("summarised to make room");
    const r = await d.says("Thanks, good night", function* (m) { yield* m.say("Good night."); });
    expect(JSON.stringify(r.requests[0]?.messages.at(-1))).toContain("undid these changes");
  });

  it("kept what the day holds right: no chat, run or memory grown out of hand, and nothing in the apps twice", async () => {
    const kept = [...d.store.data].map(([k, v]) => [k, JSON.stringify(v).length] as const).sort((a, b) => b[1] - a[1]);
    expect(kept[0]?.[1], kept[0]?.[0]).toBeLessThan(150_000);
    const now = await all();
    expect(now.spent).toEqual(["Bus 90", "Lunch 320", "Tea 55", "Train tickets Goa 2400"]);
    for (const list of [now.events, now.bills, now.reminders, now.notes, now.trip]) expect(new Set(list).size, list.join("; ")).toBe(list.length);
    expect(log).toEqual([]);
  });
});
