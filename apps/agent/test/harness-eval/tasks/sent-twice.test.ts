/**
 * The agent sends the same change again a minute later, as after an answer that got lost or a request the person repeated. Where a
 * second one is never meant, there is still one, and the app says so. A person who types the same twice gets two.
 */
import { describe, expect, it } from "vitest";
import { differences, lookOver } from "./taken-back";
import { WholeMini } from "./whole";

type Call = [action: string, input: Record<string, unknown>];
const MIA: Call = ["keepintouch.person.add.v1", { name: "Mia" }], OSLO: Call = ["trips.add.v1", { name: "Oslo", from: "2026-05-01", to: "2026-05-04" }], SWIFT: Call = ["vehicles.vehicle.v1", { name: "Swift", kind: "car" }], WATER: Call = ["chores.add.v1", { name: "Water the plants", rhythm: "every week" }];
const SENT: { call: Call; first?: Call }[] = [
  { call: ["bills.add.v1", { name: "Net", amount: 20, howOften: "monthly" }] }, { call: WATER }, { call: ["chores.done.v1", { name: "Water the plants" }], first: WATER },
  { call: ["cookbook.dish.add.v1", { name: "Stew", serves: 2, ingredients: ["2 carrots"] }] }, { call: ["cookbook.week.plan.v1", { text: "Soup", date: "2026-03-14" }] }, { call: ["cookbook.shopping.add.v1", { text: "Salt" }] },
  { call: ["files.write.v1", { path: "a.md", content: "1" }] }, { call: ["flashcards.cards.add.v1", { deck: "Verbs", cards: [{ front: "a", back: "b" }] }] }, { call: ["habits.add.v1", { name: "Swim" }] },
  { call: MIA }, { call: ["keepintouch.note.add.v1", { name: "Mia", text: "Likes tea" }], first: MIA }, { call: ["keepintouch.gift.add.v1", { name: "Mia", idea: "Book" }], first: MIA },
  { call: ["keepintouch.promise.add.v1", { name: "Mia", text: "Send the photo", by: "2026-03-20" }], first: MIA }, { call: ["keepintouch.talked.v1", { name: "Mia" }], first: MIA },
  { call: ["platform.reminder.set.v1", { text: "Tea", at: "2026-04-01T09:00Z" }] }, { call: ["schedule.event.create.v1", { title: "Yoga", date: "2026-03-20", time: "09:00" }] },
  { call: ["teamboard.task.create.v1", { title: "Book the van", notes: "For six", due: "2026-03-20" }] },
  { call: ["countdowns.add.v1", { name: "Goa", date: "2026-04-10" }] }, { call: ["watchread.add.v1", { name: "Dune", kind: "book" }] }, { call: SWIFT }, { call: ["vehicles.fill.v1", { vehicle: "Swift", odometer: 1000, amount: 30, cost: 3000 }], first: SWIFT },
  { call: ["vehicles.paper.v1", { vehicle: "Swift", what: "Insurance", until: "2026-06-01" }], first: SWIFT }, { call: ["workouts.log.v1", { name: "Morning", text: "Squat 3x5 60" }] }, { call: ["invoices.create.v1", { client: "Acorn", lines: [{ what: "Design", price: 50 }] }] }, { call: ["invoices.repeat.save.v1", { client: "Acorn", lines: [{ what: "Rent", price: 50 }], first: "2026-04-01" }] }, { call: ["invoices.quote.create.v1", { client: "Acorn", lines: [{ what: "Design", price: 50 }] }] },
  { call: ["capital.hour.plan.v1", { intention: "Read", category: "Learning", workMode: "human", date: "2026-03-13", startTime: "09:00" }] }, { call: ["capital.backlog.add.v1", { title: "Blog", category: "Learning", energy: "Low", minutes: 30 }] },
  { call: ["qrcodes.save.v1", { text: "https://example.com" }] }, { call: OSLO }, { call: ["trips.todo.add.v1", { trip: "Oslo", text: "Visa" }], first: OSLO }, { call: ["trips.packing.add.v1", { trip: "Oslo", items: ["Coat"] }], first: OSLO },
  { call: ["trips.plan.add.v1", { trip: "Oslo", text: "Museum", day: "2026-05-02" }], first: OSLO }, { call: ["trips.booking.add.v1", { trip: "Oslo", title: "Hotel", type: "stay", from: "2026-05-02", to: "2026-05-05" }], first: OSLO },
];

describe("the same change sent twice is made once", () => {
  it.each(SENT.map((s) => [s.call[0], s] as const))("%s", async (_action, { call, first }) => {
    const w = new WholeMini({}), close = await w.open();
    try {
      if (first) await w.asAgent(...first);
      const none = await lookOver(w);
      await w.asAgent(...call);
      const one = await lookOver(w);
      expect(differences(none, one)).not.toEqual([]);
      const again = await w.asAgent(...call).catch((e: Error) => e.message);
      expect(differences(one, await lookOver(w))).toEqual([]);
      // A second way back would take away what the first one made.
      if (/^(cookbook\.week|keepintouch\.(note|gift|promise)|platform|teamboard|trips\.(add|todo|plan|booking))/.test(call[0])) expect(again).toMatchObject({ already: true, undo: null });
    } finally { close(); }
  }, 60_000);

  it("but a person who types it twice gets two, and so does an agent that asks for something else", async () => {
    const w = new WholeMini({ did: [OSLO] }), close = await w.open(), todos = async () => (await w.see("trips.get.v1", { trip: "Oslo" })).todo.map((t: { text: string }) => t.text);
    try {
      for (let i = 0; i < 2; i++) await w.see("trips.todo.add.v1", { trip: "Oslo", text: "Visa" });
      expect(await todos()).toEqual(["Visa", "Visa"]);
      await w.asAgent("trips.todo.add.v1", { trip: "Oslo", text: "Visa", day: "2026-04-01" });
      expect(await todos()).toHaveLength(3);
      for (const due of ["2026-03-20", "2026-03-21"]) await w.asAgent("teamboard.task.create.v1", { title: "Call Sam", due });
      expect((await w.see("teamboard.tasks.list.v1", { query: "Call Sam" })).tasks).toHaveLength(2);
    } finally { close(); }
  }, 60_000);
});
