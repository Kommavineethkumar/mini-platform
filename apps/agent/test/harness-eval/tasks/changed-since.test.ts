/**
 * The agent changes something, the person changes the same thing after it, and then the agent's change is taken back. What the
 * person wrote has to stay: either the undo puts back other fields only, or the app says that it was changed since and leaves it.
 * Ten apps wrote the old values over it. An undo that puts values back gives `expected` with it (sdk/js/src/undo.ts).
 */
import { describe, expect, it } from "vitest";
import { lookOver } from "./taken-back";
import { WholeMini } from "./whole";

type Obj = Record<string, unknown>;
type Step = [action: string, input: Obj];
interface Case { made: Step[]; agent: Step; person: Step; /** Where the person sees it, when the usual look over the apps does not show it. */ see?: Step }

/** Creative and Canvas let the Agent in only once the person allows it (`agentSessions`, `agentBoards`). */
const ALLOWED = { settings: { creative: { agentSessions: true }, canvas: { agentBoards: true } } };
/** What the person writes, looked for at the end. */
const MINE = "Mine to keep";
/** The id of the first thing made. */
const ID = "the id";
const id = { id: ID };

/** The agent's change of a thing with `act`, and after it the person's: one of another field, one of the same. */
const both = (app: string, made: Step[], act: string, which: Obj, agent: Obj, other: Obj, same: Obj, see?: Step): [string, Case][] =>
  [["another field", other], ["the same field", same]].map(([kind, person]) => [`${app}, ${kind as string}`, { made, agent: [act, { ...which, ...agent }], person: [act, { ...which, ...(person as Obj) }], ...(see ? { see } : {}) }]);
const FLAT: Step = ["sharedcosts.group.add.v1", { name: "Flat", people: ["Asha"] }], OSLO: Step = ["trips.add.v1", { name: "Oslo", from: "2026-05-01", to: "2026-05-04" }];
const LAMP: Step = ["belongings.add.v1", { name: "Lamp", price: 30 }], CARDS: Step = ["flashcards.cards.add.v1", { deck: "Verbs", cards: [{ front: "a", back: "b" }] }];
const HOUR: Step = ["capital.hour.plan.v1", { intention: "Read", category: "Learning", workMode: "human", date: "2026-03-13", startTime: "09:00" }];
const TEA = { id: "tea", text: "Tea", at: "2026-04-01T09:00Z" };

const CASES: Record<string, Case> = Object.fromEntries<Case>([
  ...both("Belongings", [LAMP], "belongings.update.v1", id, { place: "Hall" }, { notes: MINE }, { place: MINE }),
  ["Belongings, a loan", { made: [LAMP, ["belongings.lend.v1", { ...id, to: "Sam" }]], agent: ["belongings.lend.v1", { ...id, to: "Ben", change: true }], person: ["belongings.lend.v1", { ...id, to: MINE, change: true }] }],
  ["Belongings, a new loan", { made: [LAMP], agent: ["belongings.lend.v1", { ...id, to: "Ben" }], person: ["belongings.lend.v1", { ...id, to: MINE, change: true }] }],
  ...both("Bills", [["bills.add.v1", { name: "Net", amount: 20, howOften: "monthly", next: "2026-03-20" }]], "bills.update.v1", id, { name: "Internet" }, { note: MINE }, { name: MINE }),
  ...both("Board", [["teamboard.task.create.v1", { title: "Van" }]], "teamboard.task.update.v1", id, { title: "The van" }, { notes: MINE }, { title: MINE }),
  ["Builder, board kit", { made: [["builder.kit.create.v1", { name: "Studio Kit", palette: "Harbor" }]], agent: ["builder.kit.create.v1", { id: ID, name: "Agent Kit", palette: "Orchard" }], person: ["builder.kit.create.v1", { id: ID, name: MINE, palette: "Harbor" }] }],
  ["Canvas", { made: [], agent: ["canvas.notes.add.v1", { frame: "Plan", notes: ["One"] }], person: ["canvas.notes.add.v1", { notes: [MINE] }] }],
  ...both("Capital, an hour", [HOUR], "capital.hour.update.v1", id, { startTime: "10:00" }, { intention: MINE }, { startTime: "11:00", intention: MINE }),
  ...both("Capital, the backlog", [["capital.backlog.add.v1", { title: "Blog", category: "Learning", energy: "Low", minutes: 30 }]], "capital.backlog.update.v1", id, { minutes: 60 }, { title: MINE }, { minutes: 90, title: MINE }),
  ...both("Capital, a project", [["capital.project.add.v1", { name: "Book" }]], "capital.project.update.v1", { project: "Book" }, { goal: "Printed" }, { name: MINE }, { goal: MINE }),
  ...both("Chores", [["chores.add.v1", { name: "Sweep", rhythm: "every week" }]], "chores.update.v1", id, { name: "Sweep it" }, { notes: MINE }, { name: MINE }),
  ["Chores, done", { made: [["chores.add.v1", { name: "Sweep", rhythm: "every week" }]], agent: ["chores.done.v1", id], person: ["chores.update.v1", { ...id, notes: MINE }] }],
  ...both("Cookbook", [["cookbook.dish.add.v1", { name: "Stew", serves: 2, ingredients: ["2 carrots"] }]], "cookbook.dish.update.v1", id, { name: "Big stew" }, { notes: MINE }, { name: MINE }),
  ...both("Countdowns", [["countdowns.add.v1", { name: "Goa", date: "2026-04-10" }]], "countdowns.update.v1", id, { name: "Goa trip" }, { note: MINE }, { name: MINE }),
  ["Creative", { made: [["creative.session.start.v1", { title: "Trip ideas" }]], agent: ["creative.cards.add.v1", { session: ID, cards: [{ text: "Oslo", lane: "Decided" }] }], person: ["creative.cards.add.v1", { session: ID, cards: [{ text: MINE, lane: "Decided" }] }] }],
  ["Creative, a session it started", { made: [], agent: ["creative.session.start.v1", { title: "Trip ideas" }], person: ["creative.cards.add.v1", { session: "Trip ideas", cards: [{ text: MINE, lane: "Decided" }] }] }],
  ["Creative, reworded card", { made: [["creative.session.start.v1", { title: "Trip ideas", cards: [{ text: "Draft idea", lane: "Decided" }] }]], agent: ["creative.card.edit.v1", { session: ID, card: "$0.cards.0.id", text: "Agent wording" }], person: ["creative.card.edit.v1", { session: ID, card: "$0.cards.0.id", text: MINE }], see: ["creative.session.read.v1", { session: ID }] }],
  ["Files", { made: [["files.write.v1", { path: "a.md", content: "1" }]], agent: ["files.write.v1", { path: "a.md", content: "2" }], person: ["files.write.v1", { path: "a.md", content: MINE }] }],
  ["Files, a new file", { made: [], agent: ["files.write.v1", { path: "a.md", content: "2" }], person: ["files.write.v1", { path: "a.md", content: MINE }] }],
  ...both("Flashcards", [CARDS, ["flashcards.cards.search.v1", { deck: "Verbs" }]], "flashcards.cards.update.v1", { deck: "Verbs", card: "$1.cards.0.id" }, { front: "A" }, { back: MINE }, { front: MINE }, ["flashcards.cards.search.v1", { deck: "Verbs" }]),
  ["Flashcards, the deck's name", { made: [CARDS], agent: ["flashcards.deck.rename.v1", { deck: "Verbs", name: "Words" }], person: ["flashcards.deck.rename.v1", { deck: "Words", name: MINE }] }],
  ...both("Habits", [["habits.add.v1", { name: "Swim" }]], "habits.update.v1", id, { times: 3, every: "week" }, { name: MINE }, { every: "day", name: MINE }),
  ["Habits, the name", { made: [["habits.add.v1", { name: "Swim" }]], agent: ["habits.update.v1", { ...id, name: "Swim more" }], person: ["habits.update.v1", { ...id, name: MINE }] }],
  ["Habits, a tick", { made: [["habits.add.v1", { name: "Swim" }]], agent: ["habits.tick.v1", id], person: ["habits.update.v1", { ...id, name: MINE }] }],
  ["Invoices", { made: [["invoices.create.v1", { client: "Acorn", lines: [{ what: "Design", quantity: 2, price: 50 }] }]], agent: ["invoices.update.v1", { ...id, set: { due: "2026-04-10" } }], person: ["invoices.update.v1", { ...id, set: { client: MINE } }] }],
  ...both("Keep in touch", [["keepintouch.person.add.v1", { name: "Mia" }]], "keepintouch.person.update.v1", id, { how: "Friend" }, { address: MINE }, { how: MINE }),
  ["Notes", { made: [["notes.create.v1", { text: "One" }]], agent: ["notes.update.v1", { ...id, text: "One and two" }], person: ["notes.append.v1", { ...id, text: MINE }] }],
  ["Notes, a line added", { made: [["notes.create.v1", { text: "One" }]], agent: ["notes.append.v1", { ...id, text: "Two" }], person: ["notes.append.v1", { ...id, text: MINE }] }],
  ...both("QR codes", [["qrcodes.save.v1", { name: "Site", text: "https://example.com" }]], "qrcodes.change.v1", id, { text: "https://example.com/a" }, { name: MINE }, { text: MINE }),
  ["Recipes", { made: [["recipes.save.v1", { recipe: { title: "Morning look", prompt: "Say what is on today." } }]], agent: ["recipes.save.v1", { recipe: { id: ID, title: "Early look", prompt: "Say what is on today." } }], person: ["recipes.save.v1", { recipe: { id: ID, title: "Early look", prompt: MINE } }] }],
  ["Reminders", { made: [["platform.reminder.set.v1", TEA]], agent: ["platform.reminder.set.v1", { ...TEA, text: "Tea and cake" }], person: ["platform.reminder.set.v1", { ...TEA, text: MINE }] }],
  ["Reminders, put off", { made: [["platform.reminder.set.v1", TEA]], agent: ["platform.reminder.move.v1", { id: "tea", to: "evening" }], person: ["platform.reminder.set.v1", { ...TEA, text: MINE }] }],
  ...both("Schedule", [["schedule.event.create.v1", { title: "Yoga", date: "2026-03-20", time: "09:00" }]], "schedule.event.change.v1", id, { title: "Yoga 2" }, { notes: MINE }, { title: MINE }),
  ["Shared costs", { made: [FLAT], agent: ["sharedcosts.group.update.v1", { group: ID, budget: 100 }], person: ["sharedcosts.group.update.v1", { group: ID, name: MINE }] }],
  ["Shared costs, the group's name", { made: [FLAT], agent: ["sharedcosts.group.update.v1", { group: ID, name: "The flat" }], person: ["sharedcosts.group.update.v1", { group: ID, name: MINE }] }],
  ["Shared costs, somebody's name", { made: [FLAT], agent: ["sharedcosts.person.save.v1", { group: ID, person: "Asha", name: "Ash" }], person: ["sharedcosts.person.save.v1", { group: ID, person: "Ash", name: MINE }] }],
  ["Shared costs, a cost", { made: [FLAT, ["sharedcosts.cost.add.v1", { group: ID, what: "Milk", amount: 4 }]], agent: ["sharedcosts.cost.update.v1", { id: "$1.entry.id", amount: 5 }], person: ["sharedcosts.cost.update.v1", { id: "$1.entry.id", what: MINE }], see: ["sharedcosts.costs.list.v1", { group: ID }] }],
  ["Shared costs, a payment", { made: [FLAT, ["sharedcosts.payment.add.v1", { group: ID, from: "Asha", to: "Me", amount: 4 }]], agent: ["sharedcosts.payment.update.v1", { id: "$1.entry.id", amount: 5 }], person: ["sharedcosts.payment.update.v1", { id: "$1.entry.id", note: MINE }], see: ["sharedcosts.costs.list.v1", { group: ID }] }],
  ...both("Spending", [["spending.add.v1", { amount: 12, what: "Tea" }]], "spending.update.v1", id, { what: "Teas" }, { note: MINE }, { what: MINE }),
  ...both("Trips", [OSLO], "trips.update.v1", { trip: ID }, { name: "Oslo in May" }, { note: MINE }, { name: MINE }),
  ...both("Trips, the plan", [OSLO, ["trips.plan.add.v1", { trip: ID, text: "Museum", day: "2026-05-02" }]], "trips.plan.update.v1", { trip: ID, item: "$1.item.id" }, { text: "The museum" }, { note: MINE }, { text: MINE }, ["trips.get.v1", { trip: ID }]),
  ["Trips, to do", { made: [OSLO, ["trips.todo.add.v1", { trip: ID, text: "Visa" }]], agent: ["trips.todo.update.v1", { trip: ID, item: "$1.item.id", text: "The visa" }], person: ["trips.todo.update.v1", { trip: ID, item: "$1.item.id", text: MINE }], see: ["trips.get.v1", { trip: ID }] }],
  ["Trips, to pack", { made: [OSLO, ["trips.packing.add.v1", { trip: ID, items: ["Coat"] }]], agent: ["trips.packing.add.v1", { trip: ID, items: ["Hat"] }], person: ["trips.packing.add.v1", { trip: ID, items: [MINE] }], see: ["trips.get.v1", { trip: ID }] }],
  ["Vehicles", { made: [["vehicles.vehicle.v1", { name: "Swift", kind: "car" }], ["vehicles.work.v1", { what: "Tyres", cost: 100 }]], agent: ["vehicles.work.v1", { id: "$1.id", cost: 120 }], person: ["vehicles.work.v1", { id: "$1.id", note: MINE }] }],
  ...both("Watch and read", [["watchread.add.v1", { name: "Dune", kind: "book", pages: 600 }]], "watchread.update.v1", id, { by: "Frank" }, { notes: MINE }, { by: MINE }),
  ["Watch and read, moved", { made: [["watchread.add.v1", { name: "Dune", kind: "book", pages: 600 }]], agent: ["watchread.move.v1", { ...id, to: "underway" }], person: ["watchread.update.v1", { ...id, by: MINE }] }],
  ...both("Workouts", [["workouts.log.v1", { name: "Morning", text: "Squat 3x5 60" }]], "workouts.update.v1", id, { name: "Early" }, { note: MINE }, { name: MINE }),
  ["Workouts, a plan", { made: [["workouts.plan.save.v1", { name: "Legs", exercises: [{ name: "Squat" }] }]], agent: ["workouts.plan.save.v1", { id: "$0.plan.id", name: "Legs day" }], person: ["workouts.plan.save.v1", { id: "$0.plan.id", name: MINE }] }],
]);

/** An input with each `$1.item.id` put in from the answers so far, and the first thing's id. */
function filled(v: unknown, answers: readonly unknown[]): unknown {
  if (v === ID) return idIn(answers[0]);
  if (typeof v === "string") return /^\$\d+\./.test(v) ? v.slice(1).split(".").reduce<unknown>((o, k) => (o as Obj | undefined)?.[k], answers) : v;
  if (Array.isArray(v)) return v.map((x) => filled(x, answers));
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x, answers)])) : v;
}
/** The id in an answer, wherever the app has it, but for the one in its way back. */
function idIn(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { undo: _, ...o } = v as Obj;
  return typeof o.id === "string" ? o.id : Object.values(o).map(idIn).find(Boolean);
}

describe("what the person changed after the agent stays when the agent's change is taken back", () => {
  it.each(Object.entries(CASES))("in %s", async (_name, c) => {
    const w = new WholeMini(ALLOWED), close = await w.open();
    try {
      const answers: unknown[] = [], put = ([action, input]: Step): Step => [action, filled(input, answers) as Obj];
      const shows = async () => (c.see ? JSON.stringify(await w.see(...put(c.see))) : [...(await lookOver(w)).values()].join("\n")).includes(MINE);
      for (const s of c.made) answers.push(await w.asAgent(...put(s)));
      const before = w.undos.length;
      await w.asAgent(...put(c.agent));
      const [undo] = w.undos.slice(before);
      if (!undo) throw new Error("the agent's change has no way back");
      await w.asPerson(...put(c.person));
      expect(await shows(), "the person's change shows").toBe(true);
      const said = await w.asAgent(undo.action, undo.input).then(() => "taken back", (e: Error) => e.message);
      expect(await shows(), said).toBe(true);
      if (said !== "taken back") expect(said).toMatch(/since/);
    } finally { close(); }
  }, 60_000);
});
