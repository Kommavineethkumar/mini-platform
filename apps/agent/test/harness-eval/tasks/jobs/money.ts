/** Money and things that sit in more than one app. */
import { changed, check, finished, says } from "../checks";
import { at, type Job } from "../jobs";

export const JOBS: Job[] = [
  {
    id: "a receipt, into spending and belongings", live: true,
    says: ["There's a receipt in Downloads/receipt.txt. Write the money down on the day I paid, and add what I bought to my belongings with its warranty."],
    home: { files: { "Downloads/receipt.txt": "Croma, Indiranagar\nDate: 10 March 2026\nKettle KX-200   2,400.00\nPaid by card\nWarranty: 24 months from the day of purchase" } },
    did: [["spending.currency.set.v1", { currency: "INR" }], ["belongings.add.v1", { name: "Drill", price: 3100 }]],
    play: [function* (m) {
      const slip = yield* m.use("files.read.v1", { path: "Downloads/receipt.txt" });
      const what = yield* m.read(slip, /Kettle KX-200/, "Kettle"), amount = Number((yield* m.read(slip, /KX-200\s+([\d,]+)/, "KX")).replace(",", "")), months = Number(yield* m.read(slip, /Warranty: (\d+) months/, "Warranty"));
      yield* m.read(slip, /10 March 2026/, "Date");
      yield* m.all([{ action: "spending.add.v1", input: { amount, what, category: "Home", date: "2026-03-10" } }, { action: "belongings.add.v1", input: { name: what, price: amount, from: "Croma", bought: "2026-03-10", warrantyMonths: months } }]);
      yield* m.say("The kettle is in Spending on 10 March and in Belongings, with a warranty until March 2028.");
    }],
    check: async (w, e) => {
      const month = await w.see("spending.month.v1", { month: "2026-03" }), { things } = await w.see("belongings.list.v1");
      const kettle = things.find((t: { name: string }) => /kettle/i.test(t.name));
      return [finished(e), check("2,400 is written down once, on the 10th", month.count === 1 && month.total === 2400 && month.entries[0].date === "2026-03-10", month.entries), check("the kettle has its warranty", things.length === 2 && kettle?.warrantyUntil === "2028-03-10" && kettle.price === 2400, things), changed(w, 2)];
    },
  },
  {
    id: "what is left this month, from three apps", live: true,
    says: ["How much can I still spend in March? Start from my monthly limit, take off what I spent and the bills still to come this month, and add what people owe me in shared costs."],
    did: [
      ["spending.currency.set.v1", { currency: "INR" }], ["spending.limit.set.v1", { limit: 30000 }], ["spending.add.v1", { amount: 9340, what: "Groceries", category: "Food", date: "2026-03-05" }], ["spending.add.v1", { amount: 3000, what: "Shoes", category: "Shopping", date: "2026-03-08" }], ["spending.add.v1", { amount: 700, what: "Taxi", category: "Transport", date: "2026-02-27" }],
      ["bills.currency.set.v1", { currency: "INR" }], ["bills.add.v1", { name: "Electricity", amount: 1850, howOften: "1 month", next: "2026-03-14" }], ["bills.add.v1", { name: "Phone", amount: 499, howOften: "1 month", next: "2026-03-20" }], ["bills.add.v1", { name: "Car insurance", amount: 31000, howOften: "1 year", next: "2026-04-02" }],
      ["sharedcosts.group.add.v1", { name: "Flat", people: ["Arun"], currency: "INR" }], ["sharedcosts.cost.add.v1", { group: "Flat", what: "Repairs", amount: 6000 }],
    ],
    play: [function* (m) {
      const [month, bills, owed] = yield* m.all([{ action: "spending.month.v1", input: {} }, { action: "bills.upcoming.v1", input: { days: 19 } }, { action: "sharedcosts.balances.v1", input: {} }]);
      const limit = yield* m.read(month, /"limit":\s*(\d+)/, "limit"), spent = yield* m.read(month, /"total":\s*(\d+)/, "total"), due = yield* m.read(bills, /"total":\s*(\d+)/, "total"), back = yield* m.read(owed, /"myBalance":\s*(\d+)|You get back ₹([\d,]+)/, "back");
      yield* m.say(`You can still spend ${+limit - +spent - +due + +back.replace(/\D/g, "")} in March.`);
    }],
    check: (w, e) => [finished(e), says(e, /18,?311/), changed(w, 0)],
  },
  {
    id: "something you lent, in three apps", live: true,
    says: ["I lent my drill to Priya until 26 March. Write that down in Belongings, add a note about it to Priya in Keep in touch, and remind me at 9 AM that day to ask for it back."],
    did: [["belongings.add.v1", { name: "Drill", price: 3100 }], ["belongings.add.v1", { name: "Tent" }], ["keepintouch.person.add.v1", { name: "Priya" }], ["keepintouch.person.add.v1", { name: "Arun" }]],
    play: [function* (m) {
      yield* m.all([
        { action: "belongings.lend.v1", input: { name: "Drill", to: "Priya", back: "2026-03-26" } }, { action: "keepintouch.note.add.v1", input: { name: "Priya", text: "Has my drill until 26 March." } },
        { action: "platform.reminder.set.v1", input: { text: "Ask Priya for the drill", at: "2026-03-26T09:00Z", tzOffsetMinutes: 0 } },
      ]);
      yield* m.say("Written down, and I'll remind you on 26 March at 9 AM.");
    }],
    check: async (w, e) => {
      const { things } = await w.see("belongings.list.v1"), priya = await w.see("keepintouch.person.get.v1", { name: "Priya" }), { reminders } = await w.see("platform.reminder.list.v1");
      const lent = things.filter((t: { lent?: unknown }) => t.lent);
      return [finished(e), check("only the drill is lent, to Priya until the 26th", lent.length === 1 && lent[0].name === "Drill" && lent[0].lent.to === "Priya" && lent[0].lent.back === "2026-03-26", things), check("Priya's page says so", /drill/i.test(JSON.stringify(priya.person ?? priya)), priya), check("one reminder, that morning", reminders.length === 1 && at(reminders[0]) === "2026-03-26T09:00", reminders), changed(w, 3)];
    },
  },
];
