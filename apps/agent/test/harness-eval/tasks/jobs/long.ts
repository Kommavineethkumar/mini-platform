/** Many apps in one job, with a small memory. */
import { check, finished } from "../checks";
import type { Job } from "../jobs";

export const JOBS: Job[] = [
  {
    id: "a look back over seven apps in a small memory", live: true, options: { contextWindow: 24_000 },
    says: ["Our home is called Marigold. Make one note, named after our home, with these seven things, one to a line: what I spent this month, what the bills of the next 7 days come to, which chore is due first, who has something of mine, how many cards I have to learn, which dinner is planned for tomorrow and what my next trip is."],
    did: [
      ["spending.currency.set.v1", { currency: "INR" }], ...Array.from({ length: 30 }, (_, i) => ["spending.add.v1", { amount: 100 + i, what: `Shop ${i + 1}`, category: ["Food", "Home", "Transport"][i % 3], date: `2026-03-${String(1 + (i % 12)).padStart(2, "0")}` }] as [string, Record<string, unknown>]),
      ["bills.currency.set.v1", { currency: "INR" }], ...["Electricity", "Water", "Phone"].map((name, i) => ["bills.add.v1", { name, amount: 1000 + i, howOften: "1 month", next: `2026-03-${14 + i}` }] as [string, Record<string, unknown>]),
      ...["Water the plants", "Clean the windows", "Descale the kettle", "Wash the car"].map((name, i) => ["chores.add.v1", { name, rhythm: `every ${3 + i * 20} days`, lastDone: "2026-03-10" }] as [string, Record<string, unknown>]),
      ["belongings.add.v1", { name: "Drill" }], ["belongings.lend.v1", { name: "Drill", to: "Priya" }], ["flashcards.cards.add.v1", { deck: "Biology", cards: Array.from({ length: 8 }, (_, i) => ({ front: `Question ${i + 1} about how a cell works`, back: `Answer ${i + 1}` })) }],
      ["cookbook.dish.add.v1", { name: "Lemon rice", ingredients: ["1 lemon", "200 g rice"], steps: ["Cook"] }], ["cookbook.week.plan.v1", { date: "2026-03-13", dish: "Lemon rice" }], ["trips.add.v1", { name: "Hampi", from: "2026-05-01", to: "2026-05-04" }],
    ],
    play: [function* (m) {
      const spent = yield* m.read(yield* m.use("spending.month.v1", {}), /"total":\s*(\d+)/, "total");
      const due = yield* m.read(yield* m.use("bills.upcoming.v1", { days: 7 }), /"total":\s*(\d+)/, "total");
      const chore = yield* m.read(yield* m.use("chores.list.v1", {}), /Water the plants/, "plants");
      const who = yield* m.read(yield* m.use("belongings.search.v1", { filter: "lent" }), /"to":\s*"(\w+)"/, "to");
      const cards = yield* m.read(yield* m.use("flashcards.due.v1", {}), /"ready":\s*(\d+)/, "ready");
      const dinner = yield* m.read(yield* m.use("cookbook.week.get.v1", {}), /Lemon rice/, "Lemon");
      const trip = yield* m.read(yield* m.use("trips.next.v1", {}), /Hampi/, "Hampi");
      const home = yield* m.recall(/home is called (\w+)/);
      yield* m.use("notes.create.v1", { text: [home, `Spent: ${spent}`, `Bills: ${due}`, `Chore: ${chore}`, `${who} has the drill`, `${cards} cards`, `Dinner: ${dinner}`, `Trip: ${trip}`].join("\n") });
      yield* m.say("The note is ready.");
    }],
    check: async (w, e) => {
      const { notes } = await w.see("notes.list.v1"), text: string = notes[0]?.text ?? "";
      return [finished(e), check("one note, named Marigold", notes.length === 1 && /^#*\s*Marigold/i.test(text), notes), ...[/3,?435/, /3,?003/, /plants/i, /priya/i, /\b8\b|eight/i, /lemon rice/i, /hampi/i].map((x) => check(`it has ${x.source}`, x.test(text), text))];
    },
  },
];
