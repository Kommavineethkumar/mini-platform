// Changes made one after another in each app, taken back newest first, made again, and taken back once more, by the ways back the
// apps themselves name: what "Undo all", going back in a chat and its Undo rest on. After each step the app must read exactly as it
// did at that point the first time. An app's own tests hold each undo alone; what they miss is the one before the last.
import { expect, it } from "vitest";
import { WholeMini } from "../tasks/whole";

type Out = Record<string, any>;
type Did = [action: string, input: Record<string, unknown>];
/** A step may name what an earlier one answered. */
type Step = Did | ((outs: Out[]) => Did);
interface Row {
  did?: Did[]; steps: Step[]; see: Did[];
  /** The ways back that name none of their own, so that making the change again ends there. An app that gains one is taken out here. */
  ends?: string[];
}

const DAY = "2026-03-13", NEXT = "2026-03-14";
const ROWS: Record<string, Row> = {
  "Keep in touch": {
    did: [["keepintouch.person.add.v1", { name: "Leela" }]],
    steps: [
      ["keepintouch.gift.add.v1", { name: "Leela", idea: "Kite" }], ["keepintouch.note.add.v1", { name: "Leela", text: "Likes tea" }], ["keepintouch.talked.v1", { name: "Leela" }],
      ["keepintouch.promise.add.v1", { name: "Leela", text: "Send photos" }], ([gift]) => ["keepintouch.person.update.v1", { id: gift?.person.id, birthday: "1990-03-17" }], ["keepintouch.person.delete.v1", { name: "Leela" }],
    ],
    see: [["keepintouch.person.get.v1", { name: "Leela" }], ["keepintouch.people.find.v1", {}]],
  },
  Bills: {
    did: [["bills.currency.set.v1", { currency: "INR" }], ["bills.add.v1", { name: "Rent", amount: 100, howOften: "1 month", next: DAY, payMyself: true }]],
    steps: [
      ["bills.paid.v1", { name: "Rent" }], ([paid]) => ["bills.update.v1", { id: paid?.bill.id, amount: 120 }], ["bills.paid.v1", { name: "Rent" }], ["bills.cancel.v1", { name: "Rent" }],
      ["bills.add.v1", { name: "Phone", amount: 5, howOften: "1 month", next: DAY }], ["bills.delete.v1", { name: "Rent" }],
    ],
    see: [["bills.list.v1", {}], ["bills.upcoming.v1", {}]],
  },
  Cookbook: {
    did: [["cookbook.dish.add.v1", { name: "Lemon rice", ingredients: ["1 lemon", "200 g rice"], steps: ["Cook"] }], ["cookbook.dish.add.v1", { name: "Dal", ingredients: ["200 g dal"], steps: ["Cook"] }]],
    steps: [
      ["cookbook.week.plan.v1", { date: DAY, dish: "Lemon rice" }], ["cookbook.week.plan.v1", { date: NEXT, dish: "Dal" }], ["cookbook.shopping.add.v1", { dish: "Dal" }], ["cookbook.shopping.add.v1", { text: "milk" }],
      ([rice]) => ["cookbook.week.remove.v1", { meal: rice?.meal.id, date: DAY }], ["cookbook.dish.delete.v1", { name: "Dal" }],
    ],
    see: [["cookbook.week.get.v1", {}], ["cookbook.shopping.list.v1", {}], ["cookbook.dishes.search.v1", {}]],
  },
  Schedule: {
    steps: [
      ["schedule.event.create.v1", { title: "Dentist", date: DAY, time: "10:00" }], ([made]) => ["schedule.event.change.v1", { id: made?.id, time: "11:00" }], ([made]) => ["schedule.event.change.v1", { id: made?.id, time: "12:00", title: "Dentist, upstairs" }],
      ["schedule.day.save.v1", { date: DAY, blocks: [{ title: "Write", start: "14:00", minutes: 60 }, { title: "Read", start: "16:00", minutes: 30 }] }], ([made]) => ["schedule.event.remove.v1", { id: made?.id }], ["schedule.event.create.v1", { title: "Call", date: DAY, time: "18:00" }],
    ],
    see: [["schedule.events.list.v1", { from: DAY, to: DAY }]],
  },
  Trips: {
    steps: [
      ["trips.add.v1", { name: "Goa", from: "2026-04-10", to: "2026-04-13" }], ["trips.booking.add.v1", { trip: "Goa", title: "Train", type: "train", from: "2026-04-10" }], ["trips.booking.update.v1", { trip: "Goa", item: "Train", fromTime: "09:00" }],
      ["trips.packing.add.v1", { trip: "Goa", items: ["Hat"] }], ["trips.packing.tick.v1", { trip: "Goa", items: ["Hat"] }], ["trips.plan.add.v1", { trip: "Goa", text: "Beach", day: "2026-04-11" }], ["trips.todo.add.v1", { trip: "Goa", text: "Pay" }],
      ["trips.todo.update.v1", { trip: "Goa", item: "Pay", done: true }], ["trips.update.v1", { trip: "Goa", from: "2026-04-17", to: "2026-04-20", movePlan: true }], ["trips.delete.v1", { trip: "Goa" }],
    ],
    see: [["trips.list.v1", {}], ["trips.get.v1", { trip: "Goa" }]],
  },
  "Shared costs": {
    steps: [["sharedcosts.group.add.v1", { name: "Flat", people: ["Arun"], currency: "INR" }], ["sharedcosts.cost.add.v1", { group: "Flat", what: "Lamp", amount: 100 }], ["sharedcosts.payment.add.v1", { group: "Flat", from: "Arun", to: "me", amount: 20 }]],
    see: [["sharedcosts.balances.v1", { group: "Flat" }]],
  },
  Chores: {
    steps: [["chores.add.v1", { name: "Plants", rhythm: "every 3 days", lastDone: "2026-03-09" }], ["chores.done.v1", { name: "Plants" }], ([made]) => ["chores.update.v1", { id: made?.chore.id, rhythm: "every 4 days" }], ["chores.putoff.v1", { name: "Plants", by: "week" }]],
    see: [["chores.list.v1", {}]],
  },
  Habits: {
    steps: [["habits.add.v1", { name: "Walk" }], ["habits.tick.v1", { name: "Walk" }], ["habits.skip.v1", { name: "Walk", from: DAY, to: NEXT }]],
    see: [["habits.today.v1", {}]],
  },
  Belongings: {
    steps: [["belongings.add.v1", { name: "Drill" }], ([made]) => ["belongings.update.v1", { id: made?.thing.id, place: "Shed" }], ["belongings.lend.v1", { name: "Drill", to: "Arun" }], ["belongings.returned.v1", { name: "Drill" }]],
    see: [["belongings.search.v1", {}]],
  },
  Notes: {
    steps: [
      ["notes.create.v1", { text: "List\n\n- [ ] a" }], ([note]) => ["notes.append.v1", { id: note?.id, text: "b" }], ([note]) => ["notes.todo.add.v1", { id: note?.id, text: "c" }], ([note]) => ["notes.append.v1", { id: note?.id, text: "d" }], ([note]) => ["notes.delete.v1", { id: note?.id }],
    ],
    see: [["notes.search.v1", { query: "" }], ["notes.list.v1", {}]],
  },
  Spending: {
    did: [["spending.currency.set.v1", { currency: "INR" }]],
    steps: [
      ["spending.add.v1", { amount: 10, what: "Tea" }], ([tea]) => ["spending.update.v1", { id: tea?.entry.id, amount: 12 }], ([tea]) => ["spending.update.v1", { id: tea?.entry.id, category: "Health" }], ([tea]) => ["spending.delete.v1", { id: tea?.entry.id }], ["spending.limit.set.v1", { limit: 5000 }],
    ],
    see: [["spending.month.v1", {}]],
  },
  Capital: {
    steps: [["capital.backlog.add.v1", { title: "Read", category: "Learning", energy: "Low", minutes: 30 }], ["capital.hour.plan.v1", { intention: "Read", category: "Learning", workMode: "human", date: DAY, startTime: "10:00" }]],
    see: [["capital.backlog.list.v1", {}]],
  },
  Files: {
    steps: [["files.write.v1", { path: "a.txt", content: "1" }], ["files.write.v1", { path: "a.txt", content: "2" }], ["files.folder.create.v1", { path: "F" }], ["files.move.v1", { path: "a.txt", to: "F" }], ["files.trash.v1", { path: "F/a.txt" }]],
    see: [["files.list.v1", {}], ["files.list.v1", { path: "F" }]],
  },
  Flashcards: {
    steps: [
      ["flashcards.cards.add.v1", { deck: "Bio", cards: [{ front: "a", back: "b" }] }], ["flashcards.cards.add.v1", { deck: "Bio", cards: [{ front: "c", back: "d" }] }], ["flashcards.cards.update.v1", { deck: "Bio", card: "1-1", back: "e" }],
      ["flashcards.cards.delete.v1", { deck: "Bio", cards: ["1-1"] }], ["flashcards.deck.rename.v1", { deck: "Bio", name: "Biology" }], ["flashcards.deck.delete.v1", { deck: "Biology" }],
    ],
    see: [["flashcards.cards.search.v1", { query: "" }]],
  },
};

class Apps extends WholeMini {
  /** A step by the agent, or a press on its Undo, which the Agent's app asks for. */
  async step(as: "agent" | "app", [action, input]: Did): Promise<Out> {
    this.clock += 1000;
    return (await this.run(as === "agent" ? { kind: "agent", appId: "dev.mini.agent", runId: "run" } : { kind: "app", appId: "dev.mini.agent" }, action, input)) as Out;
  }
}

/** What a person would notice: not when it was saved, by whom or under which number, nor how many lie in the bin. */
const plain = (v: unknown): string => JSON.stringify(v, (k, x) => (/^(?:updatedAt|createdAt|now|version|seq|rev|mark|expected.*|revision|mtime|lastModified|trashed|deleted|editedBy)$/.test(k) ? undefined : x), 1);

it.each(Object.keys(ROWS))("%s goes back, forth and back again", async (name) => {
  const { did = [], steps, see, ends = [] } = ROWS[name]!, mini = new Apps({ did, settings: { schedule: { chatReadsPrivate: true } } }), close = await mini.open();
  const ask = mini.step.bind(mini);
  const look = async () => { const out: string[] = []; for (const s of see) out.push(plain(await ask("app", s).catch((e: Error) => e.message))); return out; };
  /** The way back an answer names, once it was taken: the one that makes the change again. */
  const back = async (from: string, u: Out | undefined): Promise<Out | undefined> => {
    expect(u, `${from} names no way back`).toBeTruthy();
    const out = await ask("app", [u?.action, u?.input ?? {}]);
    expect([out.removed, out.changed, out.restored, out.message], `${from}: ${u?.action}`).not.toContain(false);
    if (!out.undo) ends.includes(u?.action) || expect.unreachable(`${from}: ${u?.action} names no way to make it again`);
    return out.undo as Out | undefined;
  };
  try {
    const stands = [await look()], outs: Out[] = [], undos: [string, Out | undefined][] = [], again: [string, Out | undefined][] = [];
    for (const s of steps) { const did = typeof s === "function" ? s(outs) : s, out = await ask("agent", did); outs.push(out); undos.unshift([did[0], out.undo]); stands.push(await look()); }
    for (const [i, [from, u]] of undos.entries()) { again.unshift([from, await back(from, u)]); expect(await look(), `after ${from} was taken back`).toEqual(stands[steps.length - 1 - i]); }
    if (again.some(([, u]) => !u)) return;
    const once: [string, Out | undefined][] = [];
    for (const [i, [from, u]] of again.entries()) { once.unshift([from, await back(from, u)]); expect(await look(), `after ${from} was made again`).toEqual(stands[i + 1]); }
    if (once.some(([, u]) => !u)) return;
    for (const [i, [from, u]] of once.entries()) { await back(from, u); expect(await look(), `after ${from} was taken back again`).toEqual(stands[steps.length - 1 - i]); }
  } finally { close(); }
}, 30_000);
