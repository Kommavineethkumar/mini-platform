/**
 * What the apps' own answers cost the model, on a home that has been used for a while. The apps' real workers answer here
 * (their `worker.ts` on the SDK's test host), filled through their own actions, so a change to an app shows up too.
 *
 * `pnpm --filter @mini-app/agent exec vitest run test/harness-eval/app-answers.test.ts` prints the table: the whole answer,
 * what the model was sent before (core/prompt.ts cuts the middle out of 22,000 characters) and what it is sent now.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTestHost } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import { BRIEF_CUT_FROM, briefHeader, briefResult } from "../../src/core/brief-result";
import { resultForModel, serializeForModel } from "../../src/core/prompt";

const APPS = join(__dirname, "../../..");
const day = (i: number) => new Date(Date.UTC(2026, 11, 24) + i * 864e5).toISOString().slice(0, 10);
const pick = <T,>(a: readonly T[], i: number): T => a[i % a.length]!;
type Input = Record<string, unknown>;
type Call = (id: string, input?: Input) => Promise<unknown>;
interface Answer { id: string; input: Input; output: unknown; whole: number; before: number; now: number; cut?: string; text: string }
const answers: Answer[] = [];

async function app(name: string, seed: (add: Call) => Promise<void>, reads: [string, Input?][], options: Parameters<typeof createTestHost>[0] = {}) {
  const worker = ((await import(/* @vite-ignore */ `${APPS}/${name}/src/worker.ts`)) as { default: object }).default;
  const manifest = JSON.parse(readFileSync(join(APPS, name, "manifest.json"), "utf8")) as NonNullable<typeof options.manifest>;
  const host = createTestHost({ manifest, now: Date.UTC(2026, 11, 24, 6), ...options });
  const restore = host.clock.install();
  try {
    // Written one after another: times that are all the same would flatter the result.
    await seed((id, input = {}) => { host.clock.advance(37_013); return host.run(worker, `${name}.${id}.v1`, input); });
    host.clock.set(Date.UTC(2026, 11, 24, 9));
    for (const [id, input = {}] of reads) {
      const action = `${name}.${id}.v1`, output = await host.run(worker, action, input);
      const before = resultForModel(output), brief = briefResult(action, input, output);
      const text = brief ? (brief.cut ? `${briefHeader("out:run_0123456789:step_0123456789", serializeForModel(output).length, brief.cut)}\n${brief.text}` : brief.text) : before;
      answers.push({ id: action, input, output, whole: serializeForModel(output).length, before: before.length, now: text.length, text, ...(brief?.cut ? { cut: brief.cut } : {}) });
    }
  } finally { restore(); }
}

it("answers from the apps' own workers reach the model short, and say what is missing", async () => {
  await app("spending", async (r) => { for (let i = 0; i < 260; i++) await r("add", { amount: 40 + (i * 37) % 900, what: pick(["Vegetables at the market", "Bus fare", "Coffee with Meera", "Milk and bread", "Dinner out", "Phone top-up"], i), category: pick(["Food", "Transport", "Fun", "Food", "Home"], i), date: day(-(i % 88)), ...(i % 9 ? {} : { note: "Paid with the blue card" }) }); }, [["month"], ["search", { query: "coffee" }]]);
  await app("bills", async (r) => { for (let i = 0; i < 28; i++) await r("add", { name: `${pick(["Netflix", "Rent", "Electricity", "Phone", "Gym", "Cloud storage", "Car insurance", "Newspaper"], i)} ${i > 7 ? i : ""}`.trim(), amount: 199 + i * 131, howOften: pick(["month", "month", "year", "3 months"], i), next: day(1 + (i * 5) % 60), paidWith: "Blue card", note: "Shared with the family" }); }, [["list"], ["upcoming", { days: 30 }], ["year"]]);
  await app("trips", async (r) => { for (let t = 0; t < 9; t++) { const trip = `Trip to ${pick(["Lisbon", "Goa", "Kyoto", "Oslo"], t)} ${t}`; await r("add", { name: trip, from: day(20 + t * 30), to: day(27 + t * 30), places: "Old town, the coast", note: "Ask the neighbours to water the plants." }); if (t) continue; for (let i = 0; i < 6; i++) await r("booking.add", { trip, type: pick(["flight", "stay", "train", "ticket"], i), title: `Booking ${i}`, from: day(20 + i), fromTime: "10:20", to: day(21 + i), toTime: "14:00", code: "XK42P", place: "12 Long Street" }); for (let i = 0; i < 28; i++) await r("plan.add", { trip, text: `See the ${pick(["cathedral", "tile museum", "river walk", "food market"], i)} ${i}`, day: day(20 + i % 7), time: "11:00", note: i % 3 ? "" : "Closed on Mondays, buy tickets online." }); await r("packing.add", { trip, items: Array.from({ length: 40 }, (_, i) => `Thing to pack ${i}`) }); } }, [["get"], ["list"], ["next"]]);
  await app("cookbook", async (r) => { for (let i = 0; i < 70; i++) await r("dish.add", { name: `${pick(["Dal", "Tomato soup", "Paneer curry", "Lemon rice", "Pasta bake"], i)} ${i}`, serves: 4, minutes: 20 + i % 40, ingredients: ["200 g red lentils", "1 onion", "2 tomatoes", "1 tsp turmeric", "3 cloves garlic", "2 tbsp oil", "salt", "fresh coriander"], steps: ["Rinse the lentils.", "Fry the onion until golden.", "Add everything and simmer for 25 minutes."], tags: [pick(["quick", "vegetarian", "weekend"], i)], notes: "Good with rice." }); for (let i = 0; i < 7; i++) await r("week.plan", { date: day(i), dish: `Dal ${i * 5}` }); }, [["dishes.search"], ["dishes.search", { query: "soup" }], ["week.get"], ["week.needs"], ["shopping.needed"], ["dish.get", { name: "Dal 0" }]]);
  await app("keepintouch", async (r) => { for (let i = 0; i < 90; i++) await r("person.add", { name: `${pick(["Ravi Kumar", "Meera Iyer", "Tom Baker", "Asha Rao", "Leela Nair", "Ben Okafor", "Cara Silva", "Dan Fischer"], i)} ${i}`, circles: [pick(["Family", "Friends", "Work"], i)], how: "Met at the climbing gym in 2019", birthday: `1988-${String(1 + i % 12).padStart(2, "0")}-${String(1 + i % 28).padStart(2, "0")}`, every: "month", phone: "+91 98400 00000", email: "a@example.org", note: "Is moving in March; the dog is called Pixel.", lastTalked: day(-(i % 50)) }); }, [["people.search"], ["people.search", { query: "moving" }], ["coming"], ["person.get", { name: "Ravi Kumar 0" }]]);
  await app("belongings", async (r) => { for (let i = 0; i < 80; i++) await r("add", { name: `${pick(["Drill", "Camera", "Kettle", "Bicycle", "Tent"], i)} ${i}`, place: pick(["Garage", "Kitchen", "Attic"], i), maker: "Bosch", model: `GX-${i}`, serial: `SN-00${i}-88213`, bought: day(-i * 9), from: "Hardware store", price: 999 + i, warrantyMonths: 24, notes: "The receipt is in the blue folder." }); }, [["search"], ["search", { query: "camera" }], ["insurance"], ["coming"]]);
  await app("habits", async (r) => { for (let i = 0; i < 12; i++) await r("add", { name: `Habit ${i}`, every: "day", from: day(-90) }); }, [["today"], ["list"], ["history", { name: "Habit 1" }]]);
  await app("chores", async (r) => { for (let i = 0; i < 40; i++) await r("add", { name: `${pick(["Clean the filter", "Water the plants", "Vacuum", "Descale the kettle"], i)} ${i}`, rhythm: pick(["week", "month", "3 months", "2 weeks"], i), place: "Kitchen", notes: "Use the soft brush.", lastDone: day(-(i % 40)) }); }, [["list"], ["last", { name: "Vacuum 2" }]]);
  await app("sharedcosts", async (r) => { await r("group.add", { name: "Flat", people: ["Ben", "Cara", "Dan"], currency: "INR" }); for (let i = 0; i < 90; i++) await r("cost.add", { group: "Flat", what: pick(["Groceries", "Electricity", "Cleaning"], i), amount: 300 + i * 7, date: day(-i), paidBy: pick(["Ben", "Cara", "Dan"], i) }); }, [["costs.list", { group: "Flat" }], ["balances", { group: "Flat" }], ["owed"], ["groups.list"]]);
  await app("flashcards", async (r) => { for (let d = 0; d < 4; d++) await r("cards.add", { deck: `Deck ${d}`, cards: Array.from({ length: 120 }, (_, i) => ({ front: `What is the word for number ${d}-${i} in Portuguese?`, back: `A palavra ${d}-${i}` })) }); }, [["decks.list"], ["deck.get", { deck: "Deck 0" }], ["cards.search", { query: "word" }], ["review.list", { deck: "Deck 0" }], ["due"]]);
  const para = "We talked about the launch and who writes the announcement. Meera wants a draft by Friday, Tom checks the numbers, and the venue has to be confirmed before the end of the month.\n";
  await app("notes", async (r) => { for (let i = 0; i < 140; i++) await r("create", { text: `${pick(["Meeting with Meera", "Shopping list", "Ideas for the garden", "Book notes", "Launch plan"], i)} ${i}\n\n${para.repeat(1 + (i * 7) % 14)}- [ ] Send the draft ${i}\n- [x] Book the room\n` }); }, [["list"], ["list", { limit: 20 }], ["search", { query: "launch" }], ["search", { query: "garden" }], ["todos.open"]], { caps: { "storage.docs": () => { throw new Error("Unknown capability storage.docs."); } } });
  await app("teamboard", async (r) => { for (let i = 0; i < 70; i++) await r("task.create", { title: `${pick(["Write the launch post", "Fix the tap", "Review the budget", "Call the venue"], i)} ${i}`, notes: para.repeat(1 + i % 3), column: pick(["To do", "Doing", "Done"], i), due: day(i % 30), labels: [pick(["home", "launch"], i)] }); }, [["tasks.list"], ["tasks.list", { column: "Doing" }], ["today.list"], ["report"], ["projects.list"]]);
  const n = (x: number) => x.toLocaleString("en-US");
  const sum = (key: "whole" | "before" | "now") => answers.reduce((s, a) => s + a[key], 0);
  console.log(["| Answer | Whole | Sent before | Sent now |", "| --- | ---: | ---: | ---: |",
    ...answers.map((a) => `| ${a.id}${Object.keys(a.input).length ? ` ${JSON.stringify(a.input)}` : ""} | ${n(a.whole)} | ${n(a.before)} | ${n(a.now)} |`),
    `| All ${answers.length} | ${n(sum("whole"))} | ${n(sum("before"))} | ${n(sum("now"))} |`].join("\n"));

  expect(sum("now")).toBeLessThan(sum("before") * 0.65);
  for (const a of answers) {
    expect(a.now, a.id).toBeLessThanOrEqual(a.before);
    // A list is never longer than this, however much there is of it.
    expect(a.now, a.id).toBeLessThan(BRIEF_CUT_FROM + 1_000);
    const lists = Object.entries(a.output as Record<string, unknown>).filter((e): e is [string, { id?: string }[]] => Array.isArray(e[1]) && typeof e[1][0]?.id === "string");
    for (const [key, rows] of lists) {
      // Every row is there by its id, or counted among those that are not.
      const missing = rows.filter((r) => !a.text.includes(`"${r.id}"`)).length;
      expect(Number(new RegExp(`"${key} not shown":(\\d+)`).exec(a.text)?.[1] ?? 0), `${a.id} ${key}`).toBe(missing);
    }
    if (!a.cut) for (const m of a.text.matchAll(/\[\+[\d,]+ (?:chars|more)\]/g)) expect(m[0], a.id).toBeUndefined();
  }
}, 60_000);
