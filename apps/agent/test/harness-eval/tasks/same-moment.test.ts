/**
 * Two runs, or two helpers of one run, ask the same app for something in the same moment. Each thing has to be there afterwards, as
 * one of its own (two reminders set in the same millisecond had one id, so the second took the place of the first).
 */
import { expect, it } from "vitest";
import { WholeMini } from "./whole";

type Step = [action: string, input: Record<string, unknown>];
/** What is there before, what each asks for, and where all of them show. `$id`: the id of what was there. */
const APPS: [app: string, before: Step[], ask: (n: number) => Step, see: Step][] = [
  ["Belongings", [], (n) => ["belongings.add.v1", { name: `Thing${n}` }], ["belongings.list.v1", {}]],
  ["Bills", [], (n) => ["bills.add.v1", { name: `Thing${n}`, amount: 20, howOften: "monthly", next: "2026-03-20" }], ["bills.list.v1", {}]],
  ["Board", [], (n) => ["teamboard.task.create.v1", { title: `Thing${n}` }], ["teamboard.tasks.list.v1", {}]],
  ["Capital hour", [], (n) => ["capital.hour.plan.v1", { intention: `Thing${n}`, category: "Learning", workMode: "human", date: "2026-03-13", startTime: `1${n}:00` }], ["capital.hour.list.v1", {}]],
  ["Capital backlog", [], (n) => ["capital.backlog.add.v1", { title: `Thing${n}`, category: "Learning", energy: "Low", minutes: 30 }], ["capital.backlog.list.v1", {}]],
  ["Chores", [], (n) => ["chores.add.v1", { name: `Thing${n}`, rhythm: "every week" }], ["chores.list.v1", {}]],
  ["Cookbook dish", [], (n) => ["cookbook.dish.add.v1", { name: `Thing${n}`, serves: 2, ingredients: ["2 carrots"] }], ["cookbook.dishes.search.v1", {}]],
  ["Cookbook shopping", [], (n) => ["cookbook.shopping.add.v1", { text: `Thing${n}` }], ["cookbook.shopping.list.v1", {}]],
  ["Countdowns", [], (n) => ["countdowns.add.v1", { name: `Thing${n}`, date: "2026-04-10" }], ["countdowns.list.v1", {}]],
  ["Files", [], (n) => ["files.write.v1", { path: `Thing${n}.md`, content: "1" }], ["files.search.v1", { query: "Thing" }]],
  ["Flashcards", [], (n) => ["flashcards.cards.add.v1", { deck: "Verbs", cards: [{ front: `Thing${n}`, back: "b" }] }], ["flashcards.cards.search.v1", {}]],
  ["Habits", [], (n) => ["habits.add.v1", { name: `Thing${n}` }], ["habits.list.v1", {}]],
  ["Invoices", [], (n) => ["invoices.create.v1", { client: `Thing${n}`, lines: [{ what: "Design", price: 50 }] }], ["invoices.list.v1", {}]],
  ["Keep in touch", [], (n) => ["keepintouch.person.add.v1", { name: `Thing${n}` }], ["keepintouch.people.export.v1", {}]],
  ["Keep in touch notes", [["keepintouch.person.add.v1", { name: "Mia" }]], (n) => ["keepintouch.note.add.v1", { name: "Mia", text: `Thing${n}` }], ["keepintouch.people.export.v1", {}]],
  ["Notes", [], (n) => ["notes.create.v1", { text: `Thing${n}` }], ["notes.list.v1", {}]],
  ["Notes append", [["notes.create.v1", { text: "One" }]], (n) => ["notes.append.v1", { id: "$id", text: `Thing${n}` }], ["notes.list.v1", {}]],
  ["Notes todo", [], (n) => ["notes.todo.add.v1", { text: `Thing${n}` }], ["notes.list.v1", {}]],
  ["QR codes", [], (n) => ["qrcodes.save.v1", { name: `Thing${n}`, text: "https://example.com" }], ["qrcodes.list.v1", {}]],
  ["Recipes", [], (n) => ["recipes.save.v1", { recipe: { title: `Thing${n}`, prompt: "Say what is on today." } }], ["recipes.list.v1", { category: "mine" }]],
  ["Reminders", [], (n) => ["platform.reminder.set.v1", { text: `Thing${n}`, at: "2026-04-01T09:00Z" }], ["platform.reminder.list.v1", {}]],
  ["Schedule", [], (n) => ["schedule.event.create.v1", { title: `Thing${n}`, date: "2026-03-20", time: "09:00" }], ["schedule.events.list.v1", { from: "2026-03-01", to: "2026-03-31" }]],
  ["Shared costs groups", [], (n) => ["sharedcosts.group.add.v1", { name: `Thing${n}`, people: ["Asha"] }], ["sharedcosts.groups.list.v1", {}]],
  ["Shared costs", [["sharedcosts.group.add.v1", { name: "Flat", people: ["Asha"] }]], (n) => ["sharedcosts.cost.add.v1", { group: "Flat", what: `Thing${n}`, amount: 4 }], ["sharedcosts.costs.list.v1", { group: "Flat" }]],
  ["Spending", [], (n) => ["spending.add.v1", { amount: 12, what: `Thing${n}` }], ["spending.month.v1", {}]],
  ["Trips", [], (n) => ["trips.add.v1", { name: `Thing${n}`, from: "2026-05-01", to: "2026-05-04" }], ["trips.list.v1", {}]],
  ["Trips plan", [["trips.add.v1", { name: "Oslo", from: "2026-05-01", to: "2026-05-04" }]], (n) => ["trips.plan.add.v1", { trip: "Oslo", text: `Thing${n}`, day: "2026-05-02" }], ["trips.get.v1", { trip: "Oslo" }]],
  ["Trips todo", [["trips.add.v1", { name: "Oslo", from: "2026-05-01", to: "2026-05-04" }]], (n) => ["trips.todo.add.v1", { trip: "Oslo", text: `Thing${n}` }], ["trips.get.v1", { trip: "Oslo" }]],
  ["Vehicles", [], (n) => ["vehicles.vehicle.v1", { name: `Thing${n}`, kind: "car" }], ["vehicles.list.v1", {}]],
  ["Vehicles work", [["vehicles.vehicle.v1", { name: "Swift", kind: "car" }]], (n) => ["vehicles.work.v1", { what: `Thing${n}`, cost: 100 }], ["vehicles.export.v1", {}]],
  ["Watch and read", [], (n) => ["watchread.add.v1", { name: `Thing${n}`, kind: "book" }], ["watchread.list.v1", {}]],
  ["Workouts", [], (n) => ["workouts.log.v1", { name: `Thing${n}`, text: "Squat 3x5 60" }], ["workouts.export.v1", {}]],
  ["Workouts plan", [], (n) => ["workouts.plan.save.v1", { name: `Thing${n}`, exercises: [{ name: "Squat" }] }], ["workouts.plan.list.v1", {}]],
];

/** The id in an answer, wherever the app has it, but for the one in its way back. */
function idIn(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { undo: _, ...o } = v as Record<string, unknown>;
  return typeof o.id === "string" ? o.id : Object.values(o).map(idIn).find(Boolean);
}

it.each(APPS)("three things asked for in the same moment are all there: %s", async (_app, before, ask, see) => {
  const w = new WholeMini({}), close = await w.open();
  try {
    let id = "";
    for (const s of before) id = idIn(await w.asAgent(...s)) ?? "";
    await Promise.all([1, 2, 3].map((n) => { const [action, input] = ask(n); return w.asAgent(action, JSON.parse(JSON.stringify(input).replaceAll("$id", id))); }));
    const shown = JSON.stringify(await w.see(...see));
    expect([1, 2, 3].filter((n) => shown.includes(`Thing${n}`))).toEqual([1, 2, 3]);
  } finally { close(); }
}, 30_000);
