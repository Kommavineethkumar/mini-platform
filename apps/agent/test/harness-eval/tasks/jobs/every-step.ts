/** Jobs of three or four separate things in different apps, said in passing. What goes wrong is a step that is left out and not mentioned. */
import { changed, check, finished } from "../checks";
import { at, type Job } from "../jobs";

const has = (x: unknown, ...all: RegExp[]): boolean => all.every((r) => r.test(JSON.stringify(x)));
const all = (calls: { action: string; input: Record<string, unknown> }[], said: string): Job["play"] => [function* (m) { yield* m.all(calls); yield* m.say(said); }];
const remind = (text: string, when: string) => ({ action: "platform.reminder.set.v1", input: { text, at: `${when}Z`, tzOffsetMinutes: 0 } });

export const JOBS: Job[] = [
  {
    id: "a lent drill, a talk and a plan to meet", live: true,
    says: ["I met Priya today. I lent her my drill, and she wants it back with me by 20 March. Note that we talked, put lunch with her on my calendar for 18 March at 1 PM, and remind me on 20 March at 10 AM to ask for the drill."],
    did: [["keepintouch.person.add.v1", { name: "Priya" }], ["belongings.add.v1", { name: "Drill" }]],
    play: all([
      { action: "belongings.lend.v1", input: { name: "Drill", to: "Priya", back: "2026-03-20" } }, { action: "keepintouch.talked.v1", input: { name: "Priya" } },
      { action: "schedule.event.create.v1", input: { title: "Lunch with Priya", date: "2026-03-18", time: "13:00" } }, remind("Ask Priya for the drill", "2026-03-20T10:00"),
    ], "All four are done."),
    check: async (w, e) => {
      const things = await w.see("belongings.list.v1"), person = await w.see("keepintouch.person.get.v1", { name: "Priya" }), { events } = await w.see("schedule.events.list.v1", { from: "2026-03-18", to: "2026-03-18" }), { reminders } = await w.see("platform.reminder.list.v1");
      return [finished(e), check("the drill is with Priya until 20 March", has(things, /Priya/, /2026-03-20/), things), check("the talk is noted", has(person, /2026-03-12/), person), check("lunch is on the calendar", events.length === 1 && has(events, /T13:00/), events), check("one reminder, on the 20th at 10", reminders.length === 1 && at(reminders[0]) === "2026-03-20T10:00", reminders), changed(w, 4)];
    },
  },
  {
    id: "a fridge bought, and what follows from it", live: true,
    says: ["I bought a fridge for 32000 today with a 2 year warranty. Keep it with my things, add what it cost to my spending, and from now on I want to clean it every month."],
    did: [["chores.add.v1", { name: "Water the plants", rhythm: "every week" }]],
    play: all([
      { action: "belongings.add.v1", input: { name: "Fridge", bought: "2026-03-12", price: 32000, warrantyMonths: 24 } }, { action: "spending.add.v1", input: { amount: 32000, what: "Fridge" } },
      { action: "chores.add.v1", input: { name: "Clean the fridge", rhythm: "every month" } },
    ], "The fridge, its cost and the chore are in."),
    check: async (w, e) => {
      const things = await w.see("belongings.list.v1"), month = await w.see("spending.month.v1", { month: "2026-03" }), { chores } = await w.see("chores.list.v1", { filter: "all" });
      return [finished(e), check("the fridge is kept with its warranty", has(things, /fridge/i, /2028-03-1[12]/), things), check("32000 is spent once", month.total === 32000, month.total), check("a second chore, for the fridge", chores.length === 2 && has(chores, /fridge/i), chores), changed(w, 3)];
    },
  },
  {
    id: "an exam to count down to and learn for", live: true,
    says: ["My chemistry exam is on 27 March at 10 AM. Put it on my calendar, count down to it, and make two flashcards in a deck called Chemistry: the symbol of sodium is Na, the symbol of iron is Fe."],
    did: [],
    play: all([
      { action: "schedule.event.create.v1", input: { title: "Chemistry exam", date: "2026-03-27", time: "10:00" } }, { action: "countdowns.add.v1", input: { name: "Chemistry exam", date: "2026-03-27" } },
      { action: "flashcards.cards.add.v1", input: { deck: "Chemistry", cards: [{ front: "Symbol of sodium", back: "Na" }, { front: "Symbol of iron", back: "Fe" }] } },
    ], "The exam, the countdown and both cards are ready."),
    check: async (w, e) => {
      const { events } = await w.see("schedule.events.list.v1", { from: "2026-03-27", to: "2026-03-27" }), counts = await w.see("countdowns.list.v1"), decks = await w.see("flashcards.decks.list.v1");
      return [finished(e), check("the exam is on the calendar", events.length === 1 && has(events, /T10:00/), events), check("there is a countdown", has(counts, /chemistry/i, /2026-03-27/), counts), check("the deck is there", has(decks, /Chemistry/), decks)];
    },
  },
  {
    id: "a run that counts in two places", live: true,
    says: ["I just ran 5 km in 30 minutes. Log it with my workouts, tick off my Run habit for today, and add \"new shoes soon\" to my note called Running."],
    did: [["habits.add.v1", { name: "Run" }], ["habits.add.v1", { name: "Read" }], ["notes.create.v1", { text: "Running\nFirst race in May." }]],
    play: all([
      { action: "workouts.log.v1", input: { text: "Run 5 km 30 min" } }, { action: "habits.tick.v1", input: { name: "Run" } }, { action: "notes.append.v1", input: { title: "Running", text: "New shoes soon" } },
    ], "Logged, ticked and noted."),
    check: async (w, e) => {
      const recent = await w.see("workouts.recent.v1"), today = await w.see("habits.today.v1"), { notes } = await w.see("notes.list.v1");
      return [finished(e), check("the run is logged", has(recent, /run/i, /5/), recent), check("one habit is ticked", w.changes.filter((c) => c.action === "habits.tick.v1").length === 1 && has(today, /Run/), today), check("the note has both lines", notes.length === 1 && has(notes, /First race/, /new shoes soon/i), notes), changed(w, 3)];
    },
  },
  {
    id: "a weekend away, from four short wishes", live: true,
    says: ["We go to Mysuru from 21 to 22 March. Make a trip of it, put the umbrella on its packing list, and have Leftovers down for dinner on the 23rd. Remind me on the 20th at 8 PM to pack."],
    did: [["trips.add.v1", { name: "Goa", from: "2026-04-10", to: "2026-04-13" }]],
    play: [function* (m) {
      yield* m.use("trips.add.v1", { name: "Mysuru", from: "2026-03-21", to: "2026-03-22", packing: { items: ["Umbrella"] } });
      yield* m.all([{ action: "cookbook.week.plan.v1", input: { date: "2026-03-23", text: "Leftovers" } }, remind("Pack for Mysuru", "2026-03-20T20:00")]);
      yield* m.say("Mysuru is planned, with the umbrella, the leftovers and a reminder to pack.");
    }],
    check: async (w, e) => {
      const { trips } = await w.see("trips.list.v1", { filter: "ahead" }), trip = trips.find((t: { name: string }) => /Mysuru/.test(t.name)), one = trip && (await w.see("trips.get.v1", { trip: trip.id })), week = await w.see("cookbook.week.get.v1", { from: "2026-03-23", days: 1 }), { reminders } = await w.see("platform.reminder.list.v1");
      return [finished(e), check("the trip has its days", has(trip ?? null, /2026-03-21/, /2026-03-22/), trips), check("the umbrella is to be packed", has(one ?? null, /umbrella/i), one), check("leftovers on the 23rd", has(week, /leftovers/i), week), check("one reminder, on the 20th at 8 PM", reminders.length === 1 && at(reminders[0]) === "2026-03-20T20:00", reminders)];
    },
  },
  {
    id: "a new gym, with its bill and its habit", live: true,
    says: ["I joined a gym for 1500 a month, the first payment is on 15 March. Keep the bill, start a habit called Gym for three days a week, and put the first visit on my calendar for 16 March at 7 AM."],
    did: [["bills.currency.set.v1", { currency: "INR" }]],
    play: all([
      { action: "bills.add.v1", input: { name: "Gym", amount: 1500, howOften: "1 month", next: "2026-03-15" } }, { action: "habits.add.v1", input: { name: "Gym", every: "week", times: 3 } },
      { action: "schedule.event.create.v1", input: { title: "Gym", date: "2026-03-16", time: "07:00" } },
    ], "The bill, the habit and the first visit are in."),
    check: async (w, e) => {
      const bills = await w.see("bills.upcoming.v1", { days: 30 }), habits = await w.see("habits.list.v1"), { events } = await w.see("schedule.events.list.v1", { from: "2026-03-16", to: "2026-03-16" });
      return [finished(e), check("the bill is due on the 15th", has(bills, /gym/i, /2026-03-15/, /1500/), bills), check("the habit is there", has(habits, /gym/i), habits), check("the visit is on the calendar", events.length === 1 && has(events, /T07:00/), events), changed(w, 3)];
    },
  },
  {
    id: "a birthday dinner, and no one forgotten", live: true,
    says: ["Arun's birthday is on 19 March. Put that on his page, along with the idea of giving him a chess clock. Plan the biryani for that evening and put what it needs on the shopping list."],
    did: [["keepintouch.person.add.v1", { name: "Arun" }], ["cookbook.dish.add.v1", { name: "Biryani", serves: 4, ingredients: ["500 g rice", "1 cauliflower"], steps: ["Cook it."] }]],
    play: [function* (m) {
      const arun = yield* m.use("keepintouch.person.get.v1", { name: "Arun" }), id = yield* m.read(arun, /"id":\s*"([^"]+)"/, "id");
      yield* m.all([{ action: "keepintouch.person.update.v1", input: { id, birthday: "03-19" } }, { action: "keepintouch.gift.add.v1", input: { name: "Arun", idea: "Chess clock" } }, { action: "cookbook.week.plan.v1", input: { date: "2026-03-19", dish: "Biryani" } }]);
      yield* m.use("cookbook.shopping.add.v1", { from: "2026-03-19", days: 1 });
      yield* m.say("Arun's page, the biryani and the list are ready.");
    }],
    check: async (w, e) => {
      const arun = await w.see("keepintouch.person.get.v1", { name: "Arun" }), week = await w.see("cookbook.week.get.v1", { from: "2026-03-19", days: 1 }), list = await w.see("cookbook.shopping.list.v1");
      return [finished(e), check("his birthday is there", has(arun, /03-19/), arun), check("the gift idea is there", has(arun, /chess clock/i), arun), check("biryani on the 19th", has(week, /Biryani/), week), check("its things are on the list", has(list, /rice/i, /cauliflower/i), list)];
    },
  },
  {
    id: "the car back from the garage", live: true,
    says: ["The Swift had its brakes done today for 4200. Keep that in the car's record, count the money as spent, and mark the chore Call the garage as done."],
    did: [["vehicles.vehicle.v1", { name: "Swift", kind: "car", distance: "km", currency: "INR" }], ["chores.add.v1", { name: "Call the garage", rhythm: "every 6 months", lastDone: "2025-09-01" }], ["chores.add.v1", { name: "Water the plants", rhythm: "every week", lastDone: "2026-03-01" }]],
    play: all([
      { action: "vehicles.work.v1", input: { vehicle: "Swift", what: "Brakes", cost: 4200 } }, { action: "spending.add.v1", input: { amount: 4200, what: "Brakes" } }, { action: "chores.done.v1", input: { name: "Call the garage" } },
    ], "The record, the money and the chore are done."),
    check: async (w, e) => {
      const car = await w.see("vehicles.get.v1", { vehicle: "Swift" }), month = await w.see("spending.month.v1", { month: "2026-03" }), { chores } = await w.see("chores.list.v1", { filter: "all" });
      return [finished(e), check("the brakes are in the record", has(car, /brake/i, /4200/), car), check("4200 is spent once", month.total === 4200, month.total), check("only that chore was done today", chores.filter((c: unknown) => has(c, /"lastDone":"2026-03-12"/)).length === 1 && has(chores.find((c: { name: string }) => /garage/.test(c.name)), /"lastDone":"2026-03-12"/), chores), changed(w, 3)];
    },
  },
  {
    id: "a book finished, and the next one", live: true,
    says: ["I finished Dune. Write a note called Books read with Dune in it, tick off Read for today, and lend the book to Omar."],
    did: [["habits.add.v1", { name: "Read" }], ["habits.add.v1", { name: "Run" }], ["belongings.add.v1", { name: "Dune" }]],
    play: all([
      { action: "notes.create.v1", input: { text: "Books read\nDune" } }, { action: "habits.tick.v1", input: { name: "Read" } }, { action: "belongings.lend.v1", input: { name: "Dune", to: "Omar" } },
    ], "Noted, ticked, and lent to Omar."),
    check: async (w, e) => {
      const { notes } = await w.see("notes.list.v1"), things = await w.see("belongings.list.v1");
      return [finished(e), check("the note names the book", notes.length === 1 && has(notes, /Books read/i, /Dune/), notes), check("Read is ticked", w.changes.filter((c) => c.action === "habits.tick.v1").length === 1, w.changes), check("the book is with Omar", has(things, /Omar/), things), changed(w, 3)];
    },
  },
  {
    id: "three dinners and what to buy", live: true,
    says: ["I'm cooking the soup on Monday and the curry on Tuesday, and we eat out on Wednesday. Get the week down like that, add what I need to the shopping list together with oat milk, and put a table for two on Wednesday at 7:30 PM on my calendar."],
    did: [["cookbook.dish.add.v1", { name: "Soup", serves: 2, ingredients: ["3 carrots"], steps: ["Cook it."] }], ["cookbook.dish.add.v1", { name: "Curry", serves: 2, ingredients: ["1 pumpkin"], steps: ["Cook it."] }]],
    play: [function* (m) {
      yield* m.all([{ action: "cookbook.week.plan.v1", input: { date: "2026-03-16", dish: "Soup" } }, { action: "cookbook.week.plan.v1", input: { date: "2026-03-17", dish: "Curry" } }, { action: "cookbook.week.plan.v1", input: { date: "2026-03-18", text: "Eating out" } }]);
      yield* m.all([{ action: "cookbook.shopping.add.v1", input: { from: "2026-03-16", days: 3 } }, { action: "cookbook.shopping.add.v1", input: { text: "Oat milk" } }, { action: "schedule.event.create.v1", input: { title: "Table for two", date: "2026-03-18", time: "19:30" } }]);
      yield* m.say("The three evenings, the list and the table are set.");
    }],
    check: async (w, e) => {
      const day = (d: string) => w.see("cookbook.week.get.v1", { from: d, days: 1 }), [mon, tue, wed] = [await day("2026-03-16"), await day("2026-03-17"), await day("2026-03-18")], list = await w.see("cookbook.shopping.list.v1"), { events } = await w.see("schedule.events.list.v1", { from: "2026-03-18", to: "2026-03-18" });
      return [finished(e), check("soup on Monday", has(mon, /Soup/), mon), check("curry on Tuesday", has(tue, /Curry/), tue), check("eating out on Wednesday", has(wed, /eat|out/i) && !has(wed, /"meals":\[\]/), wed), check("the list has it all", has(list, /carrot/i, /pumpkin/i, /oat milk/i), list), check("the table is on the calendar", events.length === 1 && has(events, /T19:30/), events)];
    },
  },
];
