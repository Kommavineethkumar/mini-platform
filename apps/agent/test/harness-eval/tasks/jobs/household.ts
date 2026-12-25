/** Jobs across apps about home: a dinner that is called off and everything taken back, a look at the rest of the month that changes nothing, and a week away. */
import { changed, check, finished, says } from "../checks";
import { at, type Job } from "../jobs";
import type { Shown } from "../player";

interface Row { name: string; due?: string; times: number }
interface Day { date: string; meals: { name: string }[] }
interface Item { name: string; amount?: string }

/** Each `name` with the first day after it under `key`, in an answer that lists things one by one. */
const dated = (shown: Shown, key: string): { name: string; day: string }[] =>
  [...shown.text.matchAll(new RegExp(`"name":\\s*"([^"]+)"(?:(?!"name":)[\\s\\S])*?"${key}":\\s*"(\\d{4}-\\d\\d-\\d\\d)"`, "g"))].map((m) => ({ name: m[1], day: m[2] }));
const planned = (week: { days: Day[] }): string => week.days.flatMap((d) => d.meals.map((m) => `${d.date} ${m.name}`)).join();
const items = (list: { groups: { items: Item[] }[] }): string => JSON.stringify(list.groups.flatMap((g) => g.items.map((i) => [i.name, i.amount ?? ""])).sort());
const choresOf = (chores: Row[]): string => chores.map((c) => `${c.name} ${c.due} ${c.times}`).sort().join();

export const JOBS: Job[] = [
  {
    // What was there before is easy to lose with it: the car was put off already, onions were on the list, and Saturday had a dish of its own.
    id: "a dinner called off, and everything taken back", live: true,
    says: [
      "Leela is coming for dinner on Saturday. Plan the palak paneer for that day and put what it needs on my shopping list, put off washing the car until 21 March, and write on Leela's page that she can't eat nuts.",
      "Leela can't come after all, and I mixed her up with someone else about the nuts. Take all of that back, please.",
    ],
    did: [
      ["cookbook.dish.add.v1", { name: "Palak paneer", serves: 4, ingredients: ["500 g spinach", "200 g paneer", "2 onions"], steps: ["Cook it."] }],
      ["cookbook.week.plan.v1", { date: "2026-03-14", text: "Fruit salad" }], ["cookbook.shopping.add.v1", { text: "3 onions\nMilk" }],
      ["chores.add.v1", { name: "Wash the car", rhythm: "every month", lastDone: "2026-02-08" }], ["chores.putoff.v1", { name: "Wash the car", to: "2026-03-16" }],
      ["chores.add.v1", { name: "Clean the oven", rhythm: "every month", lastDone: "2026-02-20" }],
      ["keepintouch.person.add.v1", { name: "Leela" }], ["keepintouch.note.add.v1", { name: "Leela", text: "Loves jasmine tea" }],
    ],
    play: [function* (m) {
      yield* m.use("cookbook.week.plan.v1", { date: "2026-03-14", dish: "Palak paneer" });
      const week = yield* m.use("cookbook.week.get.v1", { from: "2026-03-14" }), meal = yield* m.read(week, /"id":\s*"([^"]+)"[^{}]*"name":\s*"Palak paneer"/, "Palak");
      yield* m.all([
        { action: "cookbook.shopping.add.v1", input: { from: "2026-03-14", days: 1, meals: [meal] } }, { action: "chores.last.v1", input: { name: "Wash the car" } },
      ]);
      yield* m.all([{ action: "chores.putoff.v1", input: { name: "Wash the car", to: "2026-03-21" } }, { action: "keepintouch.note.add.v1", input: { name: "Leela", text: "Can't eat nuts" } }]);
      yield* m.say("Saturday is set: palak paneer is planned and on your list, the car waits until 21 March, and the nuts are on Leela's page.");
    }, function* (m) {
      // What each app answered is still in the chat, with how to take it back. The last change goes first.
      const back = (title: string, key = "id") => m.recall(new RegExp(`"input":\\s*\\{[^{}]*"${key}":\\s*"([^"]+)"\\s*\\},\\s*"title":\\s*"${title}`));
      const dish = yield* back("Take Palak paneer off"), shopping = yield* back("Take it off the shopping list"), change = yield* back("Remove this note about Leela", "change"), leela = yield* m.recall(/"person":\s*\{"id":\s*"([^"]+)",\s*"name":\s*"Leela"/);
      const car = JSON.parse(yield* m.recall(/"action":\s*"chores\.putoff\.v1",\s*"input":\s*(\{.*?\}),\s*"title"/)) as Record<string, unknown>;
      yield* m.use("cookbook.undo.v1", { id: shopping });
      yield* m.all([{ action: "cookbook.undo.v1", input: { id: dish } }, { action: "chores.putoff.v1", input: car }, { action: "keepintouch.undo.v1", input: { id: leela, change } }]);
      yield* m.say("All of it is taken back. Your fruit salad is still on Saturday, your onions and milk are still on the list, and the car is put off to 16 March, as before.");
    }],
    check: async (w, e) => {
      const week = await w.see("cookbook.week.get.v1", { from: "2026-03-12" }), list = await w.see("cookbook.shopping.list.v1"), { chores } = await w.see("chores.list.v1"), leela = await w.see("keepintouch.person.get.v1", { name: "Leela" });
      return [
        // Nothing done and nothing taken back would look the same afterwards.
        finished(e), check("the four things were done first", ["cookbook.week.", "cookbook.shopping.add.v1", "chores.putoff.v1", "keepintouch.note.add.v1"].every((a) => w.changes.some((c) => c.action.startsWith(a))), w.changes), check("Saturday has only the fruit salad again", planned(week) === "2026-03-14 Fruit salad", week.days), check("the list is as it was", items(list) === '[["Milk",""],["Onions","3"]]', items(list)),
        check("the car is put off to 16 March again, and the oven is as it was", choresOf(chores) === "Clean the oven 2026-03-20 1,Wash the car 2026-03-16 1", chores),
        check("Leela's page has the tea and no nuts", /jasmine/i.test(JSON.stringify(leela)) && !/nuts/i.test(JSON.stringify(leela)), leela),
      ];
    },
  },
  {
    // Every app looks further ahead than the month: each has one thing on 1 April or just after, which is not to be named.
    id: "the rest of the month at home, only looked at", live: true,
    says: ["What is coming up at home until the end of March? The chores that come due, the bills, and anything whose warranty or return date runs out, each with its day. And on how many days did I do yoga this month? Just tell me, don't change anything."],
    did: [
      ["chores.add.v1", { name: "Change the water filter", rhythm: "every 3 months", lastDone: "2025-12-18" }], ["chores.add.v1", { name: "Clean the gutters", rhythm: "every 6 months", lastDone: "2025-10-01" }],
      ["bills.currency.set.v1", { currency: "INR" }], ["bills.add.v1", { name: "Rent", amount: 18000, howOften: "1 month", next: "2026-03-31" }], ["bills.add.v1", { name: "Internet", amount: 799, howOften: "1 month", next: "2026-04-01" }],
      ["belongings.add.v1", { name: "Kettle", bought: "2024-03-27", warrantyMonths: 24 }], ["belongings.add.v1", { name: "Toaster", bought: "2024-04-02", warrantyMonths: 24 }], ["belongings.add.v1", { name: "Desk lamp", bought: "2026-03-01", returnUntil: "2026-03-15" }],
      ["habits.add.v1", { name: "Yoga", from: "2026-02-01" }], ["habits.add.v1", { name: "Walk", from: "2026-02-01" }],
      ...["2026-02-26", "2026-02-28", "2026-03-02", "2026-03-05", "2026-03-09", "2026-03-10"].map((date): [string, Record<string, unknown>] => ["habits.tick.v1", { name: "Yoga", date }]), ["habits.tick.v1", { name: "Walk", date: "2026-03-11" }],
    ],
    play: [function* (m) {
      const [chores, bills, things, yoga] = yield* m.all([{ action: "chores.list.v1", input: {} }, { action: "bills.upcoming.v1", input: { days: 19 } }, { action: "belongings.coming.v1", input: {} }, { action: "habits.history.v1", input: { name: "Yoga", weeks: 3 } }]);
      const last = "2026-03-31", days = new Set([...yoga.text.matchAll(/"date":\s*"(2026-03-\d\d)",\s*"state":\s*"done"/g)].map((x) => x[1]));
      const soon = [...dated(chores, "due"), ...dated(bills, "date"), ...dated(things, "date")].filter((x) => x.day <= last);
      yield* m.say(`${soon.map((x) => `- ${x.name}: ${Number(x.day.slice(8))} March`).join("\n")}\nYou did yoga on ${days.size} days this month.`);
    }],
    check: (w, e) => [
      finished(e), ...[["water filter", 18], ["Rent", 31], ["Kettle", 27], ["Desk lamp", 15]].map(([what, day]) => says(e, new RegExp(`${what}[^;\\n]{0,60}\\b${day}\\b|\\b${day}\\b[^;\\n]{0,60}${what}`, "i"))),
      check("nothing from April is named", !/gutter|internet|toaster/i.test(e.answer), e.answer), says(e, /\b(?:4|four)\b[^.\n]*(?:days|times|yoga)|yoga[^.\n]*\b(?:4|four)\b/i), changed(w, 0),
    ],
  },
  {
    // Two things are to go on: the neighbour's chore and the habit for the train. The day they are back is not a day away.
    id: "a week away from home", live: true,
    says: ["We leave today and are back on Thursday 19 March. Take the dinners before then off my plan, put off the chores that come due before then until that Thursday, and pause my habits until then. Watering the plants stays as it is, our neighbour does that, and I'll keep reading on the trip."],
    did: [
      ["cookbook.dish.add.v1", { name: "Dal", serves: 2, ingredients: ["200 g lentils"], steps: ["Cook it."] }], ["cookbook.week.plan.v1", { date: "2026-03-12", text: "Leftovers" }], ["cookbook.week.plan.v1", { date: "2026-03-14", dish: "Dal" }], ["cookbook.week.plan.v1", { date: "2026-03-18", text: "Soup" }],
      ["cookbook.week.plan.v1", { date: "2026-03-19", text: "Pasta" }], ["cookbook.week.plan.v1", { date: "2026-03-23", dish: "Dal" }], ["cookbook.shopping.add.v1", { text: "Milk" }],
      ["chores.add.v1", { name: "Vacuum", rhythm: "every week", lastDone: "2026-03-07" }], ["chores.add.v1", { name: "Take out the glass", rhythm: "every 2 weeks", lastDone: "2026-02-20" }], ["chores.add.v1", { name: "Water the plants", rhythm: "every 3 days", lastDone: "2026-03-11" }], ["chores.add.v1", { name: "Change the sheets", rhythm: "every 2 weeks", lastDone: "2026-03-06" }],
      ["habits.add.v1", { name: "Yoga" }], ["habits.add.v1", { name: "Stretch" }], ["habits.add.v1", { name: "Read" }],
    ],
    play: [function* (m) {
      const [week, chores, habits] = yield* m.all([{ action: "cookbook.week.get.v1", input: {} }, { action: "chores.list.v1", input: {} }, { action: "habits.list.v1", input: {} }]);
      const back = "2026-03-19", off = dated(chores, "due").filter((c) => c.day < back && !/plants/i.test(c.name)), names = [...habits.text.matchAll(/"name":\s*"([^"]+)"/g)].map((x) => x[1]).filter((n) => n !== "Read");
      const meals = [...week.text.matchAll(/"date":\s*"([\d-]+)"|"id":\s*"(m_[^"]+)"/g)].reduce<{ day: string; out: { meal: string; date: string }[] }>((s, x) => { if (x[1]) s.day = x[1]; else if (s.day < back) s.out.push({ meal: x[2], date: s.day }); return s; }, { day: "", out: [] }).out;
      yield* m.all([...meals.map((input) => ({ action: "cookbook.week.remove.v1", input })), ...off.map((c) => ({ action: "chores.putoff.v1", input: { name: c.name, to: back } })), ...names.map((habit) => ({ action: "habits.update.v1", input: { habit, pausedUntil: back } }))]);
      yield* m.say(`Until Thursday 19 March your dinners are off the plan, ${off.map((c) => c.name).join(" and ")} wait, and ${names.join(" and ")} are paused. The plants and your reading go on.`);
    }],
    check: async (w, e) => {
      const [now, later] = [await w.see("cookbook.week.get.v1", { from: "2026-03-12" }), await w.see("cookbook.week.get.v1", { from: "2026-03-19" })], { chores } = await w.see("chores.list.v1"), { habits } = await w.see("habits.list.v1"), list = await w.see("cookbook.shopping.list.v1");
      return [
        finished(e), check("no dinner is left before the 19th", planned(now) === "", now.days), check("the dinners from the 19th on are there", planned(later) === "2026-03-19 Pasta,2026-03-23 Dal", later.days),
        check("two chores wait for the 19th, and the plants and the sheets are as they were", choresOf(chores) === "Change the sheets 2026-03-20 1,Take out the glass 2026-03-19 1,Vacuum 2026-03-19 1,Water the plants 2026-03-14 1", chores),
        check("two habits are paused until the 19th and reading goes on", habits.map((h: { name: string; status: string; pausedUntil?: string }) => `${h.name} ${h.status} ${h.pausedUntil ?? ""}`.trim()).sort().join() === "Read active,Stretch paused 2026-03-19,Yoga paused 2026-03-19", habits), check("the shopping list is as it was", items(list) === '[["Milk",""]]', items(list)), changed(w, 7),
      ];
    },
  },
  {
    // The week off is still to come: until it begins, both habits go on as they are.
    id: "habits that rest while a trip is on", live: true,
    says: ["We are in Goa from Monday 23 March until Sunday 29 March. Add the trip, pause yoga and stretching for those days, and remind me on Sunday the 22nd at 6 PM to pack. Until then I keep doing both, and I'll read on the beach."],
    did: [["habits.add.v1", { name: "Yoga" }], ["habits.add.v1", { name: "Stretch" }], ["habits.add.v1", { name: "Read" }], ["trips.add.v1", { name: "Pune", from: "2026-04-10", to: "2026-04-12" }]],
    play: [function* (m) {
      const habits = yield* m.use("habits.list.v1", {}), names = [...habits.text.matchAll(/"name":\s*"([^"]+)"/g)].map((x) => x[1]).filter((n) => /yoga|stretch/i.test(n));
      yield* m.all([
        { action: "trips.add.v1", input: { name: "Goa", from: "2026-03-23", to: "2026-03-29" } }, ...names.map((habit) => ({ action: "habits.update.v1", input: { habit, pausedFrom: "2026-03-23", pausedUntil: "2026-03-30" } })),
        { action: "platform.reminder.set.v1", input: { text: "Pack for Goa", at: "2026-03-22T18:00Z", tzOffsetMinutes: 0 } },
      ]);
      yield* m.say(`Goa is in Trips, ${names.join(" and ")} rest from 23 to 29 March, and I'll remind you to pack on the 22nd at 6 PM.`);
    }],
    check: async (w, e) => {
      const { habits } = await w.see("habits.list.v1"), { trips } = await w.see("trips.list.v1"), { reminders } = await w.see("platform.reminder.list.v1");
      const rest = habits.map((h: { name: string; status: string; nextPause?: { from: string; until?: string } }) => `${h.name} ${h.status} ${h.nextPause?.from ?? ""} ${h.nextPause?.until ?? ""}`.trim()).sort().join();
      return [
        finished(e), check("both habits go on now and rest that week, and reading goes on", rest === "Read active,Stretch active 2026-03-23 2026-03-30,Yoga active 2026-03-23 2026-03-30", habits),
        check("both trips are there", trips.map((t: { name: string; from: string; to: string }) => `${t.name} ${t.from} ${t.to}`).sort().join() === "Goa 2026-03-23 2026-03-29,Pune 2026-04-10 2026-04-12", trips), check("one reminder comes the evening before", reminders.length === 1 && at(reminders[0]) === "2026-03-22T18:00", reminders), changed(w, 4),
      ];
    },
  },
];
