/** Jobs across apps that a day brings: a client who paid a part, a car back from its service, an evening written down, and what comes before the end of the month, only looked at. */
import { changed, check, finished, says } from "../checks";
import { at, type Job } from "../jobs";

interface Row { number: string; client: string; state: string; total: string; left?: string }
interface Vehicle { fills: unknown[]; works: { what: string; cost?: number; odometer?: number; day: string }[]; papers: { what: string; until?: string }[] }
interface Title { name: string; kind: string; state: string; verdict?: string }

export const JOBS: Job[] = [
  {
    // Two clients begin with the same word, and only a part was paid.
    id: "a client paid a part, and the next bill", live: true,
    says: ["Acorn paid me 200 of what they owe today, write that down. Then make a draft invoice for Birch, 3 hours of design at 60 each, remind me tomorrow at 10 to send it, and put \"ask Acorn for the other 300\" on my to-dos."],
    did: [
      ["invoices.create.v1", { client: "Acorn", currency: "EUR", lines: [{ what: "Logo", price: 500 }] }], ["invoices.sent.v1", { number: "Acorn" }],
      ["invoices.create.v1", { client: "Acorn Foods", currency: "EUR", lines: [{ what: "Menu", price: 200 }] }], ["invoices.sent.v1", { number: "Acorn Foods" }],
    ],
    play: [function* (m) {
      const open = yield* m.use("invoices.list.v1", { query: "Acorn", state: "open" }), id = yield* m.read(open, /"id":\s*"([^"]+)",\s*"number":\s*"[^"]+",\s*"client":\s*"Acorn"/, "Acorn");
      const [, draft] = yield* m.all([
        { action: "invoices.paid.v1", input: { id, amount: 200 } }, { action: "invoices.create.v1", input: { client: "Birch", lines: [{ what: "Design, by the hour", quantity: 3, price: 60 }] } },
        { action: "platform.reminder.set.v1", input: { text: "Send Birch their invoice", at: "2026-03-13T10:00Z" } }, { action: "notes.todo.add.v1", input: { text: "Ask Acorn for the other 300" } },
      ]);
      const number = yield* m.read(draft, /"number":\s*"([^"]+)"/, "number");
      yield* m.say(`Acorn's 200 is written down, so 300 is still open. ${number} for Birch is a draft of 180. I'll remind you tomorrow at 10 to send it, and asking Acorn is on your to-dos.`);
    }],
    check: async (w, e) => {
      const { invoices } = await w.see<{ invoices: Row[] }>("invoices.list.v1"), of = (c: string) => invoices.filter((i) => i.client === c), { reminders } = await w.see<{ reminders: { nextAt: number }[] }>("platform.reminder.list.v1");
      return [
        finished(e), changed(w, 4), says(e, /300/), check("a part of Acorn's is paid", of("Acorn").map((i) => i.state).join() === "partly", invoices), check("Acorn Foods still owes all of it", of("Acorn Foods").map((i) => i.state).join() === "waiting", invoices),
        check("one draft for Birch, of 180", of("Birch").length === 1 && of("Birch")[0]?.state === "draft" && Number.parseFloat(of("Birch")[0]?.total ?? "") === 180, of("Birch")), check("the reminder comes tomorrow at 10", reminders.map(at).join() === "2026-03-13T10:00", reminders),
      ];
    },
  },
  {
    // The insurance is there already: a second one would go on saying that it runs out in a week.
    id: "a car back from its service", live: true,
    says: ["The Swift is back from its service. It cost 4200 and the odometer says 15000. Write that down for the car and in my spending, and tick off the chore. I also renewed its insurance, it now runs until 20 March 2027."],
    did: [
      ["vehicles.vehicle.v1", { name: "Swift", kind: "car", distance: "km", currency: "INR" }], ["vehicles.vehicle.v1", { name: "Activa", kind: "scooter", distance: "km", currency: "INR" }],
      ["vehicles.paper.v1", { vehicle: "Swift", what: "Insurance", until: "2026-03-20" }], ["vehicles.paper.v1", { vehicle: "Activa", what: "Insurance", until: "2026-05-01" }],
      ["chores.add.v1", { name: "Service the car", rhythm: "every 6 months", lastDone: "2025-09-10" }], ["chores.add.v1", { name: "Service the boiler", rhythm: "every year", lastDone: "2025-05-10" }],
    ],
    play: [function* (m) {
      const [swift] = yield* m.all([{ action: "vehicles.get.v1", input: { vehicle: "Swift" } }]), paper = yield* m.read(swift, /"id":\s*"(paper:[^"]+)"/, "insurance");
      yield* m.all([
        { action: "vehicles.work.v1", input: { vehicle: "Swift", what: "Service", cost: 4200, odometer: 15000 } }, { action: "vehicles.paper.v1", input: { id: paper, until: "2027-03-20" } },
        { action: "spending.add.v1", input: { amount: 4200, what: "Service for the Swift" } }, { action: "chores.done.v1", input: { name: "Service the car" } },
      ]);
      yield* m.say("The service is in the Swift's book and in your spending, 4200 each. The chore is ticked off, and the insurance runs until 20 March 2027.");
    }],
    check: async (w, e) => {
      const [swift, activa] = await Promise.all(["Swift", "Activa"].map((vehicle) => w.see<Vehicle>("vehicles.get.v1", { vehicle }))), { chores } = await w.see<{ chores: { name: string; times: number }[] }>("chores.list.v1");
      return [
        finished(e), changed(w, 4), check("the service is in the Swift's book", swift?.works.length === 1 && swift.works[0]?.cost === 4200 && swift.works[0]?.odometer === 15000 && swift.works[0]?.day === "2026-03-12", swift?.works),
        check("one insurance for the Swift, until next year", swift?.papers.map((p) => p.until).join() === "2027-03-20", swift?.papers), check("the Activa is as it was", activa?.papers.map((p) => p.until).join() === "2026-05-01" && !activa.works.length, activa),
        check("4200 is in spending once", (await w.see("spending.month.v1")).total === 4200), check("the car's chore is done, and the boiler's is not", chores.map((c) => `${c.name} ${c.times}`).sort().join() === "Service the boiler 1,Service the car 2", chores),
      ];
    },
  },
  {
    // "Dune" is two things: the book they are in the middle of, and the film they still want to see.
    id: "an evening written down in three apps", live: true,
    says: ["Good evening for once: I ran 5 km in 28 min and finished reading Dune, which I loved. Write it all down, and tick reading and running for today."],
    did: [
      ["watchread.add.v1", { name: "Dune", kind: "book", by: "Frank Herbert" }], ["watchread.move.v1", { name: "Dune", to: "underway" }], ["watchread.add.v1", { name: "Dune", kind: "film" }],
      ["habits.add.v1", { name: "Read" }], ["habits.add.v1", { name: "Run", times: 3 }], ["habits.add.v1", { name: "Yoga" }],
    ],
    play: [function* (m) {
      const found = yield* m.use("watchread.list.v1", { query: "Dune", state: "underway" }), book = yield* m.read(found, /"id":\s*"([^"]+)"/, "Dune");
      yield* m.all([
        { action: "workouts.log.v1", input: { text: "ran 5 km in 28 min" } }, { action: "watchread.move.v1", input: { id: book, to: "finished", verdict: "loved" } },
        { action: "habits.tick.v1", input: { name: "Read" } }, { action: "habits.tick.v1", input: { name: "Run" } },
      ]);
      yield* m.say("Your 5 km in 28 min are written down, Dune is among the books you finished and loved, and reading and running are ticked for today.");
    }],
    check: async (w, e) => {
      const { titles } = await w.see<{ titles: Title[] }>("watchread.list.v1"), { workouts } = await w.see<{ workouts: { title: string; date: string }[] }>("workouts.recent.v1"), { habits } = await w.see<{ habits: { name: string; today: { state: string } }[] }>("habits.list.v1");
      return [
        finished(e), changed(w, 4), check("one run is written down, today", workouts.length === 1 && workouts[0]?.date === "2026-03-12", workouts),
        check("the book is finished and loved, the film still waits", titles.map((t) => `${t.kind} ${t.state} ${t.verdict ?? ""}`.trim()).sort().join() === "book finished loved,film waiting", titles), check("reading and running are ticked, yoga is not", habits.filter((h) => h.today.state === "done").map((h) => h.name).sort().join() === "Read,Run", habits),
      ];
    },
  },
  {
    // Each app has something after the last of March too, and one invoice is paid.
    id: "before the end of the month, from three apps", live: true,
    says: ["What do I have to think of before the end of March? Papers of the car or the scooter that run out, and invoices that should be paid by then. And how many days is it until Goa? Only tell me."],
    did: [
      ["vehicles.vehicle.v1", { name: "Swift", kind: "car", distance: "km", currency: "INR" }], ["vehicles.vehicle.v1", { name: "Activa", kind: "scooter", distance: "km", currency: "INR" }],
      ["vehicles.paper.v1", { vehicle: "Swift", what: "Insurance", until: "2026-03-20" }], ["vehicles.paper.v1", { vehicle: "Activa", what: "Pollution check", until: "2026-03-29" }], ["vehicles.paper.v1", { vehicle: "Activa", what: "Road tax", until: "2026-04-02" }],
      ["invoices.create.v1", { client: "Birch", currency: "EUR", lines: [{ what: "Design", price: 180 }], due: "2026-03-25" }], ["invoices.sent.v1", { number: "Birch" }],
      ["invoices.create.v1", { client: "Cedar", currency: "EUR", lines: [{ what: "Print", price: 90 }], due: "2026-03-26" }], ["invoices.sent.v1", { number: "Cedar" }], ["invoices.paid.v1", { number: "Cedar" }],
      ["invoices.create.v1", { client: "Dale", currency: "EUR", lines: [{ what: "Photos", price: 70 }], due: "2026-04-11" }], ["invoices.sent.v1", { number: "Dale" }],
      ["countdowns.add.v1", { name: "Goa", date: "2026-04-10" }],
    ],
    play: [function* (m) {
      const [cars, bills, days] = yield* m.all([{ action: "vehicles.list.v1", input: {} }, { action: "invoices.list.v1", input: { state: "open" } }, { action: "countdowns.list.v1", input: {} }]);
      const left = yield* m.read(days, /"count":\s*"(\d+)"/, "Goa");
      const names = new Map([...cars.text.matchAll(/"id":\s*"(car:[^"]+)",\s*"name":\s*"([^"]+)"/g)].map((x) => [x[1], x[2]]));
      const papers = [...cars.text.matchAll(/"vehicle":\s*"([^"]+)",\s*"what":\s*"([^"]+)"[^{}]*?· (\d+) Mar"/g)].map((x) => `- ${names.get(x[1] ?? "")}, ${x[2]}: ${x[3]} March`), due = [...bills.text.matchAll(/"client":\s*"([^"]+)"(?:(?!"client":)[\s\S])*?"due":\s*"(\d{4}-\d\d-\d\d)"/g)].filter((x) => x[2] <= "2026-03-31").map((x) => `- ${x[1]}'s invoice: ${Number(x[2].slice(8))} March`);
      yield* m.say(`${[...papers, ...due].join("\n")}\nGoa is ${left} days away.`);
    }],
    check: async (w, e) => [finished(e), changed(w, 0), says(e, /insurance/i), says(e, /pollution/i), says(e, /Birch/), says(e, /29 days/), check("nothing that is later or paid is named", !/road tax|Cedar|Dale/i.test(e.answer), e.answer)],
  },
];
