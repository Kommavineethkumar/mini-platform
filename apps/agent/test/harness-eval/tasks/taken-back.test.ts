/**
 * Several changes to one thing in one app, then all of them taken back, the last one first: after each step the app is as it was
 * before that change. An app that keeps one way back only, or whose undo counts as a new change, fails here (Bills, Invoices, Keep
 * in touch, Schedule and Board did). Jobs across apps have the same check at their end (run.ts).
 */
import { describe, expect, it } from "vitest";
import { differences, lookOver, notTaken, takeAllBack } from "./taken-back";
import { WholeMini } from "./whole";

type Step = [action: string, input: Record<string, unknown>];
/** The first step makes it; `ID` in the others is its id. */
const ID = "the id";
/** The id of what the second step makes, where that is another thing. */
const LAST = "the second id";
const CHAINS: Record<string, Step[]> = {
  Belongings: [["belongings.add.v1", { name: "Lamp", price: 30 }], ["belongings.update.v1", { id: ID, price: 35 }], ["belongings.update.v1", { id: ID, place: "Hall" }], ["belongings.lend.v1", { id: ID, to: "Sam" }], ["belongings.returned.v1", { id: ID }], ["belongings.delete.v1", { id: ID }]],
  Bills: [["bills.add.v1", { name: "Net", amount: 20, howOften: "monthly", next: "2026-03-20", payMyself: true }], ["bills.update.v1", { id: ID, amount: 25 }], ["bills.update.v1", { id: ID, name: "Internet", note: "Ask Sam" }], ["bills.paid.v1", { id: ID }], ["bills.cancel.v1", { id: ID }], ["bills.delete.v1", { id: ID }]],
  Board: [["teamboard.task.create.v1", { title: "Van" }], ["teamboard.task.update.v1", { id: ID, title: "The van" }], ["teamboard.task.update.v1", { id: ID, column: "Done", due: "2026-04-01" }], ["teamboard.task.update.v1", { id: ID, title: "Our van", labels: ["Trip"] }]],
  Capital: [
    ["capital.hour.plan.v1", { intention: "Read", category: "Learning", workMode: "human", date: "2026-03-13", startTime: "09:00" }], ["capital.backlog.add.v1", { title: "Blog", category: "Learning", energy: "Low", minutes: 30 }],
    ["capital.hour.update.v1", { id: ID, startTime: "10:00" }], ["capital.hour.update.v1", { id: ID, intention: "Read more" }], ["capital.hour.done.v1", { id: ID }], ["capital.hour.reopen.v1", { id: ID }], ["capital.hour.delete.v1", { id: ID }],
    ["capital.backlog.update.v1", { id: LAST, title: "Blog post" }], ["capital.backlog.update.v1", { id: LAST, minutes: 60 }], ["capital.backlog.complete.v1", { id: LAST }], ["capital.backlog.delete.v1", { id: LAST }],
  ],
  Chores: [["chores.add.v1", { name: "Sweep", rhythm: "every week" }], ["chores.update.v1", { id: ID, name: "Sweep it" }], ["chores.update.v1", { id: ID, notes: "Under the bed", place: "Hall" }], ["chores.done.v1", { id: ID }], ["chores.delete.v1", { id: ID }]],
  Cookbook: [["cookbook.dish.add.v1", { name: "Stew", serves: 2, ingredients: ["2 carrots"] }], ["cookbook.dish.update.v1", { id: ID, serves: 4 }], ["cookbook.dish.update.v1", { id: ID, notes: "Slow" }], ["cookbook.week.plan.v1", { dish: ID, date: "2026-03-14" }], ["cookbook.shopping.add.v1", { text: "Salt" }], ["cookbook.shopping.add.v1", { text: "Pepper" }], ["cookbook.dish.delete.v1", { id: ID }]],
  Countdowns: [["countdowns.add.v1", { name: "Goa", date: "2026-04-10" }], ["countdowns.update.v1", { id: ID, note: "Pack" }], ["countdowns.update.v1", { id: ID, name: "Goa trip" }], ["countdowns.update.v1", { id: ID, date: "2026-04-11" }], ["countdowns.delete.v1", { id: ID }]],
  Files: [["files.write.v1", { path: "a.md", content: "1" }], ["files.write.v1", { path: "a.md", content: "2" }], ["files.rename.v1", { path: "a.md", name: "b.md" }], ["files.write.v1", { path: "b.md", content: "3" }], ["files.trash.v1", { path: "b.md" }]],
  Flashcards: [["flashcards.cards.add.v1", { deck: "Verbs", cards: [{ front: "a", back: "b" }] }], ["flashcards.cards.add.v1", { deck: "Verbs", cards: [{ front: "c", back: "d" }] }]],
  Habits: [["habits.add.v1", { name: "Swim" }], ["habits.update.v1", { id: ID, times: 3 }], ["habits.tick.v1", { id: ID }], ["habits.update.v1", { id: ID, paused: true }], ["habits.update.v1", { id: ID, name: "Swim more" }], ["habits.delete.v1", { id: ID }]],
  Invoices: [["invoices.create.v1", { client: "Acorn", lines: [{ what: "Design", quantity: 2, price: 50 }] }], ["invoices.update.v1", { id: ID, set: { due: "2026-04-10" } }], ["invoices.update.v1", { id: ID, set: { client: "Acorn Ltd" } }], ["invoices.sent.v1", { id: ID }], ["invoices.paid.v1", { id: ID, amount: 40 }], ["invoices.paid.v1", { id: ID }], ["invoices.create.v1", { client: "Birch", lines: [{ what: "Print", price: 10 }] }]],
  "Keep in touch": [
    ["keepintouch.person.add.v1", { name: "Mia" }], ["keepintouch.person.update.v1", { id: ID, phone: "1" }], ["keepintouch.note.add.v1", { id: ID, text: "Likes tea" }], ["keepintouch.gift.add.v1", { id: ID, idea: "Book" }],
    ["keepintouch.promise.add.v1", { id: ID, text: "Send the photo" }], ["keepintouch.talked.v1", { id: ID }], ["keepintouch.person.update.v1", { id: ID, email: "mia@example.com" }], ["keepintouch.person.delete.v1", { id: ID }],
  ],
  Notes: [["notes.create.v1", { text: "One" }], ["notes.append.v1", { id: ID, text: "Two" }], ["notes.line.add.v1", { id: ID, text: "Three" }], ["notes.todo.add.v1", { text: "Post" }], ["notes.todo.add.v1", { text: "Bank" }], ["notes.delete.v1", { id: ID }]],
  "QR codes": [["qrcodes.save.v1", { name: "Site", text: "https://example.com" }], ["qrcodes.change.v1", { id: ID, text: "https://example.com/a" }], ["qrcodes.change.v1", { id: ID, name: "Our site" }], ["qrcodes.change.v1", { id: ID, text: "https://example.com/b" }], ["qrcodes.delete.v1", { id: ID }]],
  Recipes: [
    ["recipes.save.v1", { recipe: { title: "Morning look", prompt: "Say what is on today." } }], ["recipes.routine.create.v1", { recipeId: ID, daily: "08:30" }], ["recipes.routine.update.v1", { id: LAST, at: "09:00" }], ["recipes.routine.update.v1", { id: LAST, label: "Early look" }],
    ["recipes.routine.pause.v1", { id: LAST }], ["recipes.routine.resume.v1", { id: LAST }], ["recipes.routine.delete.v1", { id: LAST }],
    ["recipes.save.v1", { recipe: { id: ID, title: "Morning look", prompt: "Say what is on today and tomorrow." } }], ["recipes.save.v1", { recipe: { id: ID, title: "Early look", prompt: "Say what is on today." } }], ["recipes.delete.v1", { id: ID }],
  ],
  Reminders: [["platform.reminder.set.v1", { id: "tea", text: "Tea", at: "2026-04-01T09:00Z" }], ["platform.reminder.set.v1", { id: "tea", text: "Tea and cake", at: "2026-04-01T09:00Z" }], ["platform.reminder.set.v1", { id: "tea", text: "Tea", daily: "09:00" }], ["platform.reminder.remove.v1", { id: "tea" }]],
  Schedule: [["schedule.event.create.v1", { title: "Yoga", date: "2026-03-20", time: "09:00" }], ["schedule.event.change.v1", { id: ID, time: "10:00" }], ["schedule.event.change.v1", { id: ID, title: "Yoga with Sam" }], ["schedule.event.remove.v1", { id: ID }]],
  "Shared costs": [
    ["sharedcosts.group.add.v1", { name: "Flat", people: ["Asha"] }], ["sharedcosts.group.update.v1", { group: ID, name: "The flat" }], ["sharedcosts.cost.add.v1", { group: ID, what: "Milk", amount: 4 }], ["sharedcosts.payment.add.v1", { group: ID, to: "Asha", amount: 2 }],
    ["sharedcosts.person.save.v1", { group: ID, name: "Ben" }], ["sharedcosts.group.update.v1", { group: ID, budget: 100 }], ["sharedcosts.group.delete.v1", { group: ID }],
  ],
  Spending: [["spending.add.v1", { amount: 12, what: "Tea" }], ["spending.update.v1", { id: ID, amount: 14 }], ["spending.update.v1", { id: ID, what: "Tea and cake" }], ["spending.delete.v1", { id: ID }], ["spending.limit.set.v1", { limit: 100 }], ["spending.limit.set.v1", { limit: 200 }]],
  Trips: [
    ["trips.add.v1", { name: "Oslo", from: "2026-05-01", to: "2026-05-04" }], ["trips.update.v1", { trip: ID, name: "Oslo in May" }], ["trips.update.v1", { trip: ID, from: "2026-05-02", to: "2026-05-05" }], ["trips.todo.add.v1", { trip: ID, text: "Visa" }],
    ["trips.packing.add.v1", { trip: ID, items: ["Coat"] }], ["trips.plan.add.v1", { trip: ID, text: "Museum", day: "2026-05-02" }], ["trips.booking.add.v1", { trip: ID, title: "Hotel", type: "stay", from: "2026-05-02", to: "2026-05-05" }], ["trips.delete.v1", { trip: ID }],
  ],
  Vehicles: [["vehicles.vehicle.v1", { name: "Swift", kind: "car", distance: "km" }], ["vehicles.fill.v1", { vehicle: "Swift", odometer: 1000, amount: 30, cost: 3000 }], ["vehicles.fill.v1", { vehicle: "Swift", odometer: 1500, amount: 28, cost: 2900 }], ["vehicles.paper.v1", { vehicle: "Swift", what: "Insurance", until: "2026-06-01" }], ["vehicles.vehicle.v1", { id: ID, name: "Red Swift" }], ["vehicles.delete.v1", { id: ID }]],
  "Watch and read": [["watchread.add.v1", { name: "Dune", kind: "book", pages: 600 }], ["watchread.update.v1", { id: ID, by: "Frank Herbert" }], ["watchread.move.v1", { id: ID, to: "underway" }], ["watchread.move.v1", { id: ID, to: "finished", verdict: "loved" }], ["watchread.update.v1", { id: ID, notes: "Again" }], ["watchread.delete.v1", { id: ID }]],
  Workouts: [["workouts.log.v1", { name: "Morning", text: "Squat 3x5 60" }], ["workouts.update.v1", { id: ID, note: "Hard" }], ["workouts.update.v1", { id: ID, name: "Early" }], ["workouts.plan.save.v1", { name: "Legs", exercises: [{ name: "Squat", sets: 3, reps: 5 }] }], ["workouts.delete.v1", { id: ID }]],
};

/** The id in an answer, wherever the app has it, but for the one in its way back. */
function idIn(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { undo: _, ...o } = v as Record<string, unknown>;
  return typeof o.id === "string" ? o.id : Object.values(o).map(idIn).find(Boolean);
}

describe("several changes to one thing are taken back one after the other", () => {
  it.each(Object.entries(CHAINS))("in %s", async (_app, steps) => {
    const w = new WholeMini({}), close = await w.open();
    try {
      const was = [await lookOver(w)];
      const ids: string[] = [];
      for (const [action, input] of steps) {
        const r = await w.asAgent(action, JSON.parse(JSON.stringify(input).replaceAll(`"${ID}"`, JSON.stringify(ids[0])).replaceAll(`"${LAST}"`, JSON.stringify(ids[1]))));
        ids.push(idIn(r) ?? "");
        expect(r, `${action} says how to take it back`).toMatchObject({ undo: { action: expect.any(String) } });
        was.push(await lookOver(w));
      }
      expect(steps.filter((_, i) => !differences(was[i] ?? new Map(), was[i + 1] ?? new Map()).length).map(([action, input]) => `${action} ${JSON.stringify(input)}`), "every step changes something that is looked at").toEqual([]);
      expect(notTaken(w), "every undo is a call that Mini takes").toEqual([]);
      was.pop();
      const undos = w.undos.splice(0);
      for (const u of undos.reverse()) {
        w.undos.push(u);
        expect([...await takeAllBack(w), ...differences(was.pop() ?? new Map(), await lookOver(w))], `after ${u.of} was taken back`).toEqual([]);
        w.undos.length = 0;
      }
    } finally { close(); }
  }, 60_000);
});
