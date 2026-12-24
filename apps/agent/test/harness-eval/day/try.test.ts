// @vitest-environment happy-dom
import { afterAll, beforeAll, expect, it } from "vitest";
import { costOf } from "../cost-model";
import { Day, steps } from "./mini";

const d = new Day({
  settings: { schedule: { chatReadsPrivate: true } },
  home: { files: { "Receipts/lamp.txt": "IKEA Pune\n12 March 2026\nDesk lamp FORSA 2499.00\nBatteries AA 199.00\nTotal INR 2698.00\nReturn within 365 days with this receipt" }, board: [{ id: "task_1", title: "Launch page copy", column: "Doing", due: "2026-03-13", assignee: "Me" }, { id: "task_2", title: "Pick pictures", column: "To do", due: "2026-03-16", assignee: "Me" }] },
  did: [
    ["spending.currency.set.v1", { currency: "INR" }], ["bills.currency.set.v1", { currency: "INR" }],
    ["schedule.event.create.v1", { title: "Standup", date: "2026-03-12", time: "10:00", minutes: 30 }], ["schedule.event.create.v1", { title: "Dentist, Dr Rao", date: "2026-03-12", time: "16:00", minutes: 60 }],
    ["schedule.event.create.v1", { title: "Design review", date: "2026-03-12", time: "14:00", minutes: 60 }],
    ["sharedcosts.group.add.v1", { name: "Flat", people: ["Arun"], currency: "INR" }],
    ["bills.add.v1", { name: "Electricity", amount: 1850, howOften: "1 month", next: "2026-03-14", payMyself: true }],
    ["trips.add.v1", { name: "Goa", from: "2026-04-10", to: "2026-04-13", bookings: [{ type: "train", title: "Mandovi Express", from: "2026-04-10", fromTime: "07:10" }], todo: [{ text: "Pay the villa" }] }],
    ["keepintouch.person.add.v1", { name: "Leela", birthday: "1990-03-17" }], ["habits.add.v1", { name: "Walk" }], ["chores.add.v1", { name: "Water the plants", rhythm: "every 3 days", lastDone: "2026-03-09" }],
    ["cookbook.dish.add.v1", { name: "Lemon rice", ingredients: ["1 lemon", "200 g rice"], steps: ["Cook"] }],
  ],
});
beforeAll(async () => { await d.start(); });
afterAll(() => d.stop());
const json = (x: { text: string }): any => JSON.parse(x.text.slice(x.text.indexOf("{"), x.text.lastIndexOf("}") + 1));
const show = (name: string, r: Awaited<ReturnType<Day["says"]>>) => console.log(`## ${name}: ${r.run.status} ${r.run.error ?? ""}\n${r.answer}\nasks: ${JSON.stringify(r.asks.map((a) => a.action ?? a.question))}\nsteps: ${steps(r.run).map((s) => `${s.action ?? s.title}:${s.status}${s.error ? `(${s.error})` : ""}${s.takenBack ? " BACK" : ""}`).join(", ")}\ncalls ${r.requests.length} unresolved ${JSON.stringify(r.run.unresolved)} notices ${JSON.stringify(r.run.segments.filter((s) => s.type === "notice").map((s: any) => s.text))} sent ${costOf(r.requests).sent} read ${costOf(r.requests).read} files ${JSON.stringify(r.run.files?.length)}`);
const events = async (from = "2026-03-12", to = from) => (await d.see("schedule.events.list.v1", { from, to })).events.map((e: any) => `${e.start.slice(5, 16)} ${e.title}`);

it("the day", async () => {
  await d.c.rules.save({ text: "Never book me before 10", check: { kind: "book", then: "stop", when: { from: 0, to: 600 } } });
  let r = await d.says("Plan my day around my meetings", function* (m) {
    const plan = yield* m.use("schedule.day.plan.v1", { date: "2026-03-12" });
    const blocks = json(plan).blocks;
    console.log(plan.text.slice(0, 1500));
    const s = yield* m.use("schedule.day.save.v1", { date: "2026-03-12", blocks });
    yield* m.say(s.text);
  });
  show("plan", r); console.log(await events());
  r = await d.says("Put a call with the bank tomorrow at 9, and at 9:30 write down the phone bill of 499", function* (m) {
    const a = yield* m.all([{ action: "schedule.event.create.v1", input: { title: "Call the bank", date: "2026-03-13", time: "09:00" } }, { action: "bills.add.v1", input: { name: "Phone", amount: 499, howOften: "1 month", next: "2026-03-20" } }]);
    yield* m.say(a.map((x) => x.text).join("\n"));
  });
  show("rule", r); console.log(await events("2026-03-13"));
  r = await d.says("The design review moved to 3 PM. Fix my plan and remind me 10 minutes before", function* (m) {
    const list = yield* m.use("schedule.events.list.v1", { from: "2026-03-12", to: "2026-03-12" });
    const id = json(list).events.find((e: any) => e.title === "Design review").id;
    const c = yield* m.use("schedule.event.change.v1", { id, time: "15:00" });
    const plan = yield* m.use("schedule.day.plan.v1", { date: "2026-03-12" });
    const p = json(plan);
    const s = yield* m.all([{ action: "schedule.day.save.v1", input: { date: "2026-03-12", blocks: p.blocks, remove: p.remove ?? [] } }, { action: "platform.reminder.set.v1", input: { text: "Design review", at: "2026-03-12T14:50Z", tzOffsetMinutes: 0 } }]);
    yield* m.say([c, ...s].map((x) => x.text).join("\n"));
  });
  show("moved", r); console.log(await events());
  d.goTo("2026-03-12T11:30");
  r = await d.says("Here is a receipt, Receipts/lamp.txt. Put it where it belongs", function* (m) {
    const f = yield* m.use("files.read.v1", { path: "Receipts/lamp.txt" });
    const rev = yield* m.use("agent.receipt.review.v1", { shop: "IKEA Pune", date: "2026-03-12", total: "2698", currency: "INR", lines: [{ text: "Desk lamp FORSA", amount: "2499" }, { text: "Batteries AA", amount: "199" }], belongings: [{ name: "Desk lamp FORSA", price: "2499", returnDays: 365 }] });
    yield* m.say(f.text.slice(0, 100) + "\n" + rev.text.slice(0, 1500));
  });
  show("receipt", r);
  r = await d.says("Yes, write it down in spending and my belongings, and split it with Arun", function* (m) {
    const g = yield* m.together("The lamp", [
      { action: "spending.add.v1", input: { amount: 2698, what: "IKEA Pune", category: "Home", date: "2026-03-12" } },
      { action: "belongings.add.v1", input: { name: "Desk lamp FORSA", price: 2499, bought: "2026-03-12", from: "IKEA Pune", returnDays: 365 } },
      { action: "sharedcosts.cost.add.v1", input: { group: "Flat", what: "IKEA Pune", amount: 2698 } },
    ]);
    yield* m.say(g.text);
  });
  show("receipt 2", r);
  d.goTo("2026-03-12T12:10");
  r = await d.says("Goa moves a week later, 17 to 20 April. Change the trip and everything with it: put the train on my calendar, a reminder to pack the evening before, and a note with what to bring", function* (m) {
    const list = yield* m.use("trips.list.v1", {}); const trip = json(list).trips[0].id;
    const got = yield* m.use("trips.get.v1", { trip });
    console.log(got.text.slice(0, 1200));
    const g = yield* m.together("Goa a week later", [
      { action: "trips.update.v1", input: { trip, from: "2026-04-17", to: "2026-04-20", movePlan: true } },
      { action: "schedule.event.create.v1", input: { title: "Mandovi Express to Goa", date: "2026-04-17", time: "10:10", minutes: 60 } },
      { action: "platform.reminder.set.v1", input: { text: "Pack for Goa", at: "2026-04-16T19:00Z", tzOffsetMinutes: 0 } },
      { action: "notes.create.v1", input: { text: "Goa\n\n- Sunscreen\n- Chargers" } },
      { action: "trips.packing.add.v1", input: { trip, items: ["Sunscreen", "Chargers"] } },
      { action: "sharedcosts.group.add.v1", input: { name: "Goa", people: ["Meera"], currency: "INR" } },
    ]);
    yield* m.say(g.text);
  });
  show("trip", r);
  const look = async () => ({ trip: (await d.see("trips.list.v1")).trips.map((t: any) => `${t.name} ${t.from} ${t.to}`), booking: JSON.stringify(await d.see("trips.get.v1", { trip: "Goa" })).slice(0, 1500), ev: await events("2026-04-01", "2026-04-30"), rem: (await d.see("platform.reminder.list.v1")).reminders?.map((x: any) => x.text), notes: (await d.see("notes.list.v1")).notes.map((n: any) => n.title), groups: (await d.see("sharedcosts.groups.list.v1")).groups.map((x: any) => x.name) });
  console.log(await look());
  const step = r.run.steps.find((s) => s.together)!;
  console.log("undo all:", await d.c.undoTogether(r.run.id, step.id), JSON.stringify((await d.c.store.getRun(r.run.id))!.steps.find((s) => s.together)!.together!.changes.map((c) => [c.title, c.state, (c as any).why ?? (c as any).error])));
  console.log(await look());
  r = await d.says("Where are we with Goa?", function* (m) { const t = yield* m.use("trips.list.v1", {}); const seen = yield* m.recall(/[\s\S]*/); yield* m.say(/undid|put back|took back/i.exec(seen)?.[0] + "|" + t.text.slice(0, 200)); });
  show("after undo", r);
  // going back in a chat
  const say = d.conv.items.length;
  r = await d.says("Tick my walk, water the plants, mark the electricity bill paid and plan lemon rice for tonight with its shopping", function* (m) {
    const a = yield* m.all([{ action: "habits.tick.v1", input: { name: "Walk" } }, { action: "chores.done.v1", input: { name: "Water the plants" } }, { action: "bills.paid.v1", input: { name: "Electricity" } }, { action: "cookbook.week.plan.v1", input: { date: "2026-03-12", dish: "Lemon rice" } }]);
    const b = yield* m.use("cookbook.shopping.add.v1", { items: ["1 lemon", "200 g rice"] });
    yield* m.say([...a, b].map((x) => x.text).join("\n"));
  });
  show("house", r);
  const house = async () => ({ walk: (await d.see("habits.today.v1")).done, plants: (await d.see("chores.list.v1")).chores[0].doneToday, bill: (await d.see("bills.list.v1")).bills.map((b: any) => `${b.name} ${b.next}`), week: JSON.stringify((await d.see("cookbook.week.get.v1", {}))).match(/Lemon rice/g)?.length, shop: JSON.stringify(await d.see("cookbook.shopping.list.v1")), spent: (await d.see("spending.month.v1")).entries.map((e: any) => `${e.what} ${e.amount}`) });
  console.log(await house());
  const item = d.conv.items[say]!;
  const prev = await d.c.previewRewind(item.id);
  console.log("ready", prev.apps?.ready.map((a) => a.title), "refused", prev.apps?.refused, "stays", JSON.stringify(prev.stays), prev.error);
  const back = await d.c.goBack(item.id, { apps: prev.apps?.ready.map((a) => a.id) });
  console.log(JSON.stringify(back).slice(0, 600)); console.log(await house());
  const un = await d.c.undoGoBack(); console.log("redo", JSON.stringify(un).slice(0, 900)); console.log(await house());
  // private fact
  d.goTo("2026-03-12T13:00");
  r = await d.says("Tell the team on the Launch page copy task when I'm around this afternoon", function* (m) {
    const e = yield* m.use("schedule.events.list.v1", { from: "2026-03-12", to: "2026-03-12" });
    const t = yield* m.use("teamboard.tasks.list.v1", {});
    const c = yield* m.use("teamboard.task.update.v1", { id: "task_1", notes: "Around until 3, design review, then Dentist, Dr Rao at 4" });
    yield* m.say(e.text.slice(0, 20) + t.text.slice(0, 20) + c.text);
  });
  show("private", r); console.log(JSON.stringify(d.privateAsks));
  // model down
  d.change({ fallbackModel: "openai::gpt-6" });
  let n = 0;
  d.down = (req) => (req.model === "claude-sonnet" && ++n > 2 ? Object.assign(new Error("Rate limit reached"), { code: "upstream_error", detail: { provider: "anthropic", attempts: 1, status: 429, retryAfterMs: 3_600_000 } }) : undefined);
  r = await d.says("Write down 320 for lunch and 90 for the bus, and add buy a gift for Leela to my notes", function* (m) {
    const a = yield* m.use("spending.add.v1", { amount: 320, what: "Lunch" });
    const b = yield* m.use("spending.add.v1", { amount: 90, what: "Bus" });
    const c = yield* m.use("notes.create.v1", { text: "Buy a gift for Leela" });
    yield* m.say([a, b, c].map((x) => x.text.slice(0, 80)).join("\n"));
  });
  d.down = undefined;
  show("model down", r); console.log(r.requests.map((q) => q.model), (await d.see("spending.month.v1")).entries.map((e: any) => `${e.what} ${e.amount}`), d.c.state.model, r.run.cost);

  // closed in the middle of a job
  d.goTo("2026-03-12T16:10");
  let k = 0;
  d.onCall = () => (++k === 3 ? new Promise(() => {}) : undefined);
  const text = "I got the train tickets: book Mandovi Express return on the 13th at 9:15, write 2400 in spending for them, and tick Pay the villa";
  d.asks = [];
  d.player.start(function* (m) {
    const a = yield* m.use("trips.booking.add.v1", { trip: "Goa", type: "train", title: "Mandovi Express back", from: "2026-04-13", fromTime: "10:15" });
    const b = yield* m.use("spending.add.v1", { amount: 2400, what: "Train tickets Goa", category: "Travel" });
    const c = yield* m.use("trips.todo.update.v1", { trip: "Goa", item: "Pay the villa", done: true });
    yield* m.say([a, b, c].map((x) => x.text.slice(0, 160)).join("\n"));
  });
  void d.c.send(text, { typed: true, asked: true } as never);
  while (k < 3) await new Promise((z) => setTimeout(z, 20));
  await new Promise((z) => setTimeout(z, 50));
  d.onCall = undefined;
  const before = d.sent.length, asked = d.asks.length;
  d.goTo("2026-03-12T16:20");
  await d.openView();
  const cut = d.conv.lastRunId!;
  console.log("reopened", d.conv.title, d.conv.items.length, (await d.c.store.getRun(cut))!.status, d.c.state.error);
  await d.c.resumeInterrupted(cut); await d.c.session.idle();
  r = await d.last(before); show("resumed", r); console.log(asked, (await d.see("spending.month.v1")).entries.map((e: any) => `${e.what} ${e.amount}`), JSON.stringify((await d.see("trips.get.v1", { trip: "Goa" })).bookings));
  // a long chat, with a small memory
  d.models = d.models.map((x) => ({ ...x, contextWindow: 60_000 })); d.c.dispose(); await d.openView();
  for (let i = 0; i < 12; i++) {
    r = await d.says(`Thought ${i + 1}: ${["what did I spend this month", "what bills are coming", "what is on my calendar this week", "which chores are due"][i % 4]}?`, function* (m) {
      const a = yield* m.use(["spending.month.v1", "bills.upcoming.v1", "schedule.events.list.v1", "chores.list.v1"][i % 4], {});
      yield* m.say(`Here it is (${a.text.length}).`);
    });
    const c = costOf(r.requests);
    if (i < 2) for (const q of r.requests) console.log("  req", q.model, "tools", q.tools?.length, "msgs", q.messages.length, "tok", Math.round(JSON.stringify([q.system, q.messages, q.tools, q.tail]).length / 3.5), "sys", q.system.length, JSON.stringify(q.messages).slice(0, 300), "...", JSON.stringify(q.messages).slice(-500));
    if (i < 2) console.log(JSON.stringify(r.run.segments).slice(0, 1500));
    console.log(`turn ${i + 1}`, r.run.status, r.run.error ?? "", r.requests.length, "tokens/call", Math.round(c.sent / r.requests.length), "read", (c.read / c.sent).toFixed(2), JSON.stringify(r.run.segments.filter((s) => s.type === "notice").map((s: any) => s.text)), "history", d.conv.history.length, "summaries", d.player.summaries, "messages kb", Math.round(JSON.stringify(r.requests.at(-1)!.messages).length / 1000), "tools", r.requests.at(-1)!.tools?.length, Math.round(JSON.stringify(r.requests.at(-1)!.tools).length / 1000), "later", (r.requests.at(-1) as any).laterTools?.length, "tail", r.requests.at(-1)!.tail?.length);
  }
  console.log([...d.store.data].map(([k, v]) => [k, JSON.stringify(v).length] as const).sort((a, b) => b[1] - a[1]).slice(0, 12));
}, 60000);
