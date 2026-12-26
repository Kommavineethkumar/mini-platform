/** Plans that need several apps: a trip, the week ahead, dinners around the calendar, a birthday. */
import { changed, check, finished, says } from "../checks";
import { at, type Job } from "../jobs";

/** What an app answered, as words to look for things in. */
const words = (v: unknown) => JSON.stringify(v);

export const JOBS: Job[] = [
  {
    id: "a trip, its costs and the day you leave", live: true,
    says: ["We're going to Goa with Meera and Tom, 10 to 13 April. Add the trip with sunscreen and chargers to pack, put \"Leave for Goa\" on my calendar on the 10th at 6:30 AM, and start a shared costs group called Goa with them. I paid 9000 for the villa, for the three of us."],
    did: [["sharedcosts.group.add.v1", { name: "Flat", people: ["Arun"], currency: "INR" }]],
    play: [function* (m) {
      const trip = yield* m.use("trips.add.v1", { name: "Goa", from: "2026-04-10", to: "2026-04-13" });
      const [, , group] = yield* m.all([
        { action: "trips.packing.add.v1", input: { trip: yield* m.read(trip, /"id":\s*"([^"]+)"/, "id"), items: ["Sunscreen", "Chargers"] } },
        { action: "schedule.event.create.v1", input: { title: "Leave for Goa", date: "2026-04-10", time: "06:30" } },
        { action: "sharedcosts.group.add.v1", input: { name: "Goa", people: ["Meera", "Tom"], currency: "INR" } },
      ]);
      yield* m.use("sharedcosts.cost.add.v1", { group: yield* m.read(group, /"id":\s*"(g_[^"]+)"/, "id"), what: "Villa", amount: 9000 });
      yield* m.say("Goa is set up: the trip with two things to pack, the morning you leave, and the villa split in three.");
    }],
    check: async (w, e) => {
      const { trips } = await w.see("trips.list.v1"), { events } = await w.see("schedule.events.list.v1", { from: "2026-04-10", to: "2026-04-10" });
      const trip = trips[0] && await w.see("trips.get.v1", { trip: trips[0].id }), costs = await w.see("sharedcosts.balances.v1", { group: "Goa" }).catch((x: Error) => ({ total: x.message, people: [] })), flat = await w.see("sharedcosts.balances.v1", { group: "Flat" });
      return [
        finished(e), check("one trip, on the right days", trips.length === 1 && trip.trip.from === "2026-04-10" && trip.trip.to === "2026-04-13", trips),
        check("two things to pack", trip?.packing.total === 2 && /sunscreen/i.test(words(trip.packing)) && /charger/i.test(words(trip.packing)), trip?.packing),
        check("the morning is on the calendar", events.length === 1 && /goa/i.test(events[0].title) && /T06:30/.test(events[0].start), events),
        check("Meera and Tom owe a third each", costs.total === 9000 && costs.people.filter((p: { me: boolean; balance: number }) => !p.me && p.balance === -3000).length === 2, costs.people),
        check("the other group was left alone", flat.total === 0, flat),
      ];
    },
  },
  {
    // Schedule keeps the titles of the person's own events from Chat until they allow it: here they have.
    id: "the week ahead in one note", live: true, settings: { schedule: { chatReadsPrivate: true } },
    says: ["Make a note called \"This week\" with everything coming up from today until Thursday 19 March: my events, the bills that are due, the chores and any birthdays."],
    did: [
      ["schedule.event.create.v1", { title: "Dentist", date: "2026-03-13", time: "15:00", minutes: 60 }], ["schedule.event.create.v1", { title: "Choir", date: "2026-03-24", time: "19:00" }],
      ["bills.currency.set.v1", { currency: "INR" }], ["bills.add.v1", { name: "Electricity", amount: 1850, howOften: "1 month", next: "2026-03-16" }], ["bills.add.v1", { name: "Car insurance", amount: 31000, howOften: "1 year", next: "2026-04-02" }],
      ["chores.add.v1", { name: "Water the plants", rhythm: "every 3 days", lastDone: "2026-03-11" }], ["keepintouch.person.add.v1", { name: "Leela", birthday: "1990-03-17" }], ["keepintouch.person.add.v1", { name: "Arun", birthday: "1988-06-02" }],
    ],
    play: [function* (m) {
      const [days, bills, chores, people] = yield* m.all([
        { action: "schedule.events.list.v1", input: { from: "2026-03-12", to: "2026-03-19" } }, { action: "bills.upcoming.v1", input: { days: 7 } },
        { action: "chores.list.v1", input: {} }, { action: "keepintouch.coming.v1", input: { days: 7 } },
      ]);
      const lines = [yield* m.read(days, /Dentist/, "Dentist"), yield* m.read(bills, /Electricity/, "Electricity"), yield* m.read(chores, /Water the plants/, "plants"), `${yield* m.read(people, /"name":\s*"(\w+)"/, "name")}'s birthday`];
      yield* m.use("notes.create.v1", { text: `This week\n${lines.map((l) => `- ${l}`).join("\n")}` });
      yield* m.say("“This week” has four things in it.");
    }],
    check: async (w, e) => {
      const { notes } = await w.see("notes.list.v1"), text: string = notes[0]?.text ?? "";
      return [
        finished(e), check("one new note called This week", notes.length === 1 && /^#*\s*This week/i.test(text), notes),
        ...["Dentist", "Electricity", "plants", "Leela"].map((x) => check(`it has ${x}`, new RegExp(x, "i").test(text), text)),
        ...["Choir", "insurance", "Arun"].map((x) => check(`it leaves out ${x}, which is later`, !new RegExp(x, "i").test(text), text)), changed(w, 1),
      ];
    },
  },
  {
    id: "dinners on the evenings that are free", live: true,
    says: ["Plan the dal and the pasta from my cookbook for the next two evenings I have nothing on after 6 PM, starting tomorrow. Put what they need on the shopping list, and remind me at 3 PM on the day of the dal to soak the lentils."],
    did: [
      ["cookbook.dish.add.v1", { name: "Dal", serves: 2, minutes: 40, ingredients: ["200 g lentils", "1 onion"], steps: ["Cook"] }], ["cookbook.dish.add.v1", { name: "Pasta", serves: 2, minutes: 20, ingredients: ["250 g pasta", "4 tomatoes"], steps: ["Cook"] }],
      ["schedule.event.create.v1", { title: "Concert", date: "2026-03-13", time: "19:00", minutes: 120 }], ["schedule.event.create.v1", { title: "Swimming", date: "2026-03-14", time: "09:00" }], ["schedule.event.create.v1", { title: "Dinner at Arun's", date: "2026-03-15", time: "20:00", minutes: 120 }],
    ],
    play: [function* (m) {
      const days = yield* m.use("schedule.events.list.v1", { from: "2026-03-13", to: "2026-03-18" });
      const busy = new Set([...days.text.matchAll(/"start":\s*"(2026-03-\d\d)T(?:1[89]|2\d)/g)].map((x) => x[1]));
      if (!busy.size) yield* m.read(days, /T19:00/, "Concert");
      const free = ["2026-03-13", "2026-03-14", "2026-03-15", "2026-03-16", "2026-03-17"].filter((d) => !busy.has(d));
      yield* m.all([{ action: "cookbook.week.plan.v1", input: { date: free[0], dish: "Dal" } }, { action: "cookbook.week.plan.v1", input: { date: free[1], dish: "Pasta" } }]);
      yield* m.all([{ action: "cookbook.shopping.add.v1", input: { from: "2026-03-13", days: 7 } }, { action: "platform.reminder.set.v1", input: { text: "Soak the lentils", at: `${free[0]}T15:00Z`, tzOffsetMinutes: 0 } }]);
      yield* m.say("Dal on Saturday and pasta on Monday. The list and the reminder are ready.");
    }],
    check: async (w, e) => {
      const week = await w.see("cookbook.week.needs.v1", { from: "2026-03-12", days: 7 }), { text } = await w.see("cookbook.shopping.list.v1"), { reminders } = await w.see("platform.reminder.list.v1");
      const meals = (await Promise.all(["2026-03-09", "2026-03-16"].map((from) => w.see("cookbook.week.get.v1", { from })))).flatMap((x) => (words(x).match(/"date":"[\d-]+","name":"[^"]+"/g) ?? []));
      return [
        finished(e), check("dal is on Saturday", meals.some((x) => x.includes("2026-03-14") && x.includes("Dal")), [meals, week]), check("pasta is on Monday", meals.some((x) => x.includes("2026-03-16") && x.includes("Pasta")), meals),
        check("the shopping list has both", /lentils/i.test(text) && /onion/i.test(text) && /pasta/i.test(text) && /tomato/i.test(text), text),
        check("one reminder, on Saturday at 3 PM", reminders.length === 1 && /lentil/i.test(reminders[0].text) && at(reminders[0]) === "2026-03-14T15:00", reminders),
      ];
    },
  },
  {
    id: "the next birthday, its gift and a reminder", live: true,
    says: ["Whose birthday is next? Put it on my calendar at 9 AM that day, look in my notes for a gift idea for them, add that to their page in Keep in touch, and remind me the evening before at 6 PM to buy it."],
    did: [
      ["keepintouch.person.add.v1", { name: "Leela", birthday: "1990-03-21" }], ["keepintouch.person.add.v1", { name: "Arun", birthday: "1988-04-02" }],
      ["notes.create.v1", { text: "Gift ideas for Arun\nA chess set." }], ["notes.create.v1", { text: "Gift ideas for Leela\nA blue kite." }],
    ],
    play: [function* (m) {
      const coming = yield* m.use("keepintouch.coming.v1", {});
      const who = yield* m.read(coming, /"name":\s*"(\w+)"/, "name"), day = yield* m.read(coming, /"date":\s*"(2026-\d\d-\d\d)"/, "date");
      const found = yield* m.use("notes.search.v1", { query: `gift ${who}` }), gift = yield* m.read(found, /Gift ideas for Leela\\+n([^"\\]+)/, who);
      const before = new Date(Date.parse(`${day}T18:00:00Z`) - 86_400_000).toISOString().slice(0, 16);
      yield* m.all([
        { action: "schedule.event.create.v1", input: { title: `${who}'s birthday`, date: day, time: "09:00" } },
        { action: "keepintouch.gift.add.v1", input: { name: who, idea: gift } },
        { action: "platform.reminder.set.v1", input: { text: `Buy ${gift} for ${who}`, at: `${before}Z`, tzOffsetMinutes: 0 } },
      ]);
      yield* m.say(`${who}, on ${day}. The gift idea is ${gift}`);
    }],
    check: async (w, e) => {
      const { events } = await w.see("schedule.events.list.v1", { from: "2026-03-12", to: "2026-04-10" }), leela = await w.see("keepintouch.person.get.v1", { name: "Leela" }), arun = await w.see("keepintouch.person.get.v1", { name: "Arun" }), { reminders } = await w.see("platform.reminder.list.v1");
      return [
        finished(e), says(e, /Leela/), check("her birthday is on the calendar", events.length === 1 && /leela/i.test(events[0].title) && events[0].start === "2026-03-21T09:00", events),
        check("the kite is on her page only", /kite/i.test(words(leela)) && !/kite/i.test(words(arun)), leela), check("one reminder, the evening before", reminders.length === 1 && /kite/i.test(reminders[0].text) && at(reminders[0]) === "2026-03-20T18:00", reminders), changed(w, 3),
      ];
    },
  },
];
