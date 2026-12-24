// "Put a PDF where it belongs" (Labs): what leaves the Reader, word for word, held to the real apps that take it: their own
// workers run on it, their answers are read, and the way back takes it out again.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import belongings from "../../belongings/src/worker";
import belongingsManifest from "../../belongings/manifest.json";
import bills from "../../bills/src/worker";
import billsManifest from "../../bills/manifest.json";
import cookbook from "../../cookbook/src/worker";
import cookbookManifest from "../../cookbook/manifest.json";
import spending from "../../spending/src/worker";
import spendingManifest from "../../spending/manifest.json";
import trips from "../../trips/src/worker";
import tripsManifest from "../../trips/manifest.json";
import reader from "../manifest.json";
import { type Paper, readPaper } from "../src/paper/kinds";
import { ACTIONS, type Around, dayWords, fieldsFor, frontOf, inputFor, ONCE, otherMoney, PLACES, placesFor, type PlaceId, problemOf, readAdded, readAmount, readTrips, tidy, tripFor, TRIPS_LIST, viewOfThing } from "../src/paper/places";
import { on, paper, type Row, TODAY } from "./paper-kit";

const APPS = { bills: [bills, billsManifest], belongings: [belongings, belongingsManifest], spending: [spending, spendingManifest], trips: [trips, tripsManifest], cookbook: [cookbook, cookbookManifest] } as const;
let hosts: Record<PlaceId, ReturnType<typeof createTestHost>>, restore: (() => void)[] = [];
beforeEach(() => {
  hosts = Object.fromEntries(Object.entries(APPS).map(([k, [, manifest]]) => [k, createTestHost({ manifest, now: new Date(2026, 11, 24, 10) })])) as typeof hosts;
  restore = [hosts.bills.clock.install()];
});
afterEach(() => { for (const r of restore) r(); });
const actor = { kind: "app", appId: "dev.mini.reader" } as const;
const run = <T = Record<string, never>>(place: PlaceId, action: string, input: Record<string, unknown> = {}): Promise<T> => hosts[place].run<T>(APPS[place][0] as never, action, input, { actor } as never);

const read = (...rows: Row[]): Paper => { const p = paper(rows), got = readPaper(p.model, TODAY, p.items); if (!got) throw new Error("no paper"); return got; };
const around = (over: Partial<Around> = {}): Around => ({ today: TODAY, trips: [], currency: null, key: "reader.paper:0123456789abcdef", ...over });
/** The input as it is sent when the person changes nothing but `typed`. */
const sent = (p: Paper, place: PlaceId, a: Around, typed: Record<string, string> = {}) => {
  const fields = fieldsFor(p, place, a), values = { ...Object.fromEntries(fields.map((f) => [f.id, f.value])), ...typed };
  expect(fields.map((f) => problemOf(f, values[f.id] ?? "")).filter(Boolean)).toEqual([]);
  return inputFor(p, place, fields, values, a);
};
const all = new Set(ACTIONS);

const BILL: Row[] = ["# City Power Ltd", "Your electricity bill", "accounts@citypower.example", "12 Mill Lane, Harbour Town", ["Account number", "8812 4410"], ["Bill date", "1 December 2026"], ["Amount due", "€84.20"], ["Pay by", "3 January 2027"], "", "Billing period: 1 November 2026 to 30 November 2026", "", "Pay to IBAN DE89 3704 0044 0532 0130 00 or by card 4111 1111 1111 1111"];
const RECEIPT: Row[] = ["# Harbour Electronics Ltd", "Sales receipt", "Receipt no: 55-20931", ["Date", "18 December 2026"], "", ["Description", "Price"], ["Bosch washing machine", "€449.00"], ["Total", "€449.00"], "", "Paid by Visa ending 4242", "2 year warranty", "Serial number: FD9812-00417", "Returns accepted within 30 days."];
const HOTEL: Row[] = ["# Hotel Giotto", "Reservation confirmation", "Confirmation number: 88213391", "Via Roma 12, Florence", ["Check-in", "14 May 2027 15:00"], ["Check-out", "18 May 2027 11:00"], "1 room, 2 guests"];
const DISH: Row[] = ["# Lemon lentil soup", "Serves 4", "Total time: 40 minutes", "", "# Ingredients", "200 g red lentils", "1 onion, chopped", "2 carrots", "", "# Method", "1. Fry the onion until soft.", "", "2. Add the lentils and simmer.", "", "3. See more at www.soup.example and serve."];

describe("the actions", () => {
  it("are each named in the manifest, exist in their app, and none is there that is not used", () => {
    const asked = reader.capabilities.find((c) => c.id === "actions.invoke") as { actions: string[] };
    expect([...asked.actions].sort()).toEqual([...ACTIONS].sort());
    const real = new Set(Object.values(APPS).flatMap(([, m]) => m.actions.map((a) => a.id)));
    expect(ACTIONS.filter((a) => !real.has(a))).toEqual([]);
    for (const [k, p] of Object.entries(PLACES)) expect([APPS[k as PlaceId][1].id, APPS[k as PlaceId][1].name]).toEqual([p.app, p.name]);
  });
});

describe("what leaves the Reader", () => {
  it("a bill, in Bills", async () => {
    await run("bills", "bills.currency.set.v1", { currency: "EUR" });
    const input = sent(read(...BILL), "bills", around({ currency: PLACES.bills.currency?.code(await run("bills", "bills.upcoming.v1", { days: 1 })) as string }));
    expect(input).toEqual({ name: "City Power Ltd", amount: 84.2, howOften: "1 month", next: "2027-01-03", payMyself: true });
    const answer = await run("bills", "bills.add.v1", input), added = readAdded("bills", input, answer);
    expect(added).toMatchObject({ title: "City Power Ltd", already: false, undo: { action: "bills.restore.v1" } });
    expect(viewOfThing("bills", added?.thing ?? "", "")).toEqual({ app: "dev.mini.bills", view: "main", params: { bill: added?.thing } });
    await run("bills", added?.undo?.action ?? "", added?.undo?.input);
    expect((await run<{ bills: unknown[] }>("bills", "bills.list.v1")).bills).toEqual([]);
  });
  it("a bill that is taken by itself does not say it is paid by hand", () => {
    const p = read(...BILL, "Your direct debit will be collected on 3 January 2027.");
    expect(sent(p, "bills", around())).not.toHaveProperty("payMyself");
  });
  it("a payment that comes once, in Spending on the day it was paid", async () => {
    await run("spending", "spending.currency.set.v1", { currency: "EUR" });
    const p = read(...BILL.filter((r) => typeof r !== "string" || !r.startsWith("Billing")));
    expect(placesFor(p, all, [])).toEqual(["bills", "spending"]);
    const fields = fieldsFor(p, "spending", around());
    expect(fields.find((f) => f.id === "date")).toMatchObject({ value: "", required: true });
    expect(fieldsFor(p, "bills", around()).find((f) => f.id === "often")).toMatchObject({ value: "", required: true });
    expect(fieldsFor(p, "bills", around()).find((f) => f.id === "often")?.options?.at(-1)?.value).toBe(ONCE);
    const input = sent(p, "spending", around({ currency: "EUR" }), { date: "2026-12-24" });
    expect(input).toEqual({ what: "City Power Ltd", amount: 84.2, date: "2026-12-24", currency: "EUR", key: "reader.paper:0123456789abcdef" });
    const added = readAdded("spending", input, await run("spending", "spending.add.v1", input));
    expect(added).toMatchObject({ within: "2026-12", undo: { action: "spending.delete.v1", input: { id: added?.thing } } });
    // Written once, however often it is pressed.
    expect(readAdded("spending", input, await run("spending", "spending.add.v1", input))).toMatchObject({ thing: added?.thing, already: true, undo: null });
    await run("spending", "spending.delete.v1", added?.undo?.input);
    expect(readAdded("spending", input, await run("spending", "spending.add.v1", input))?.already).toBe(false);
  });
  it("a receipt, in Belongings with its warranty, or in Spending", async () => {
    const p = read(...RECEIPT);
    expect(placesFor(p, all, [])).toEqual(["belongings", "spending"]);
    const input = sent(p, "belongings", around({ currency: "EUR" }));
    expect(input).toEqual({ name: "Bosch washing machine", bought: "2026-12-18", from: "Harbour Electronics Ltd", price: 449, warrantyMonths: 24, returnDays: 30, serial: "FD9812-00417" });
    const added = readAdded("belongings", input, await run("belongings", "belongings.add.v1", input));
    expect(added?.undo).toEqual({ action: "belongings.delete.v1", input: { id: added?.thing } });
    await run("belongings", "belongings.delete.v1", added?.undo?.input);
    expect((await run<{ things: unknown[] }>("belongings", "belongings.search.v1", { limit: 1 })).things).toEqual([]);
    expect(sent(p, "spending", around({ currency: "EUR" }))).toEqual({ what: "Harbour Electronics Ltd", amount: 449, date: "2026-12-18", currency: "EUR", key: "reader.paper:0123456789abcdef" });
  });
  it("a booking, on the trip that holds its days", async () => {
    await run("trips", "trips.add.v1", { name: "Lisbon", from: "2027-03-01", to: "2027-03-04" });
    await run("trips", "trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
    const list = readTrips(await run("trips", TRIPS_LIST, { filter: "ahead" })), tuscany = list.find((t) => t.name === "Tuscany");
    const input = sent(read(...HOTEL), "trips", around({ trips: list }));
    expect(input).toEqual({ trip: tuscany?.id, type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-18", toTime: "11:00", code: "88213391" });
    const added = readAdded("trips", input, await run("trips", "trips.booking.add.v1", input));
    expect(added?.undo).toEqual({ action: "trips.remove.v1", input: { trip: tuscany?.id, items: [added?.thing] } });
    expect(viewOfThing("trips", added?.thing ?? "", added?.within ?? "").params).toEqual({ trip: tuscany?.id, tab: "bookings" });
    await run("trips", "trips.remove.v1", added?.undo?.input);
    expect((await run<{ bookings: unknown[] }>("trips", "trips.get.v1", { trip: tuscany?.id })).bookings ?? []).toEqual([]);
  });
  it("a recipe, in Cookbook, without a line that holds a link", async () => {
    const input = sent(read(...DISH), "cookbook", around());
    expect(input).toEqual({ name: "Lemon lentil soup", serves: 4, minutes: 40, ingredients: ["200 g red lentils", "1 onion, chopped", "2 carrots"], steps: ["Fry the onion until soft.", "Add the lentils and simmer."] });
    const added = readAdded("cookbook", input, await run("cookbook", "cookbook.dish.add.v1", input));
    expect(added?.undo?.action).toBe("cookbook.undo.v1");
    await run("cookbook", "cookbook.undo.v1", added?.undo?.input);
    expect((await run<{ total: number }>("cookbook", "cookbook.dishes.search.v1")).total).toBe(0);
  });
  it("never a card, a bank account, an address or an email that is on the paper", () => {
    const list = [{ id: "t1", name: "Tuscany", dates: "", from: on(2027, 5, 14), to: on(2027, 5, 18), shared: "" }];
    const words = JSON.stringify([sent(read(...BILL), "bills", around()), sent(read(...RECEIPT), "belongings", around()), sent(read(...RECEIPT), "spending", around()), sent(read(...HOTEL), "trips", around({ trips: list }))]);
    expect(words).not.toMatch(/4111|4242|DE89|3704|Mill Lane|Via Roma|@|8812|INV|Visa|\.pdf/);
  });
});

describe("money in two currencies", () => {
  it("is neither converted nor guessed: the amount is left for the person, or left out", () => {
    const p = read(...BILL);
    expect(otherMoney(p, "USD")).toBe(true);
    expect(fieldsFor(p, "bills", around({ currency: "USD" })).find((f) => f.id === "amount")).toMatchObject({ value: "", required: true });
    expect(fieldsFor(read(...RECEIPT), "belongings", around({ currency: "USD" })).some((f) => f.id === "amount")).toBe(false);
    expect(sent(read(...RECEIPT), "belongings", around({ currency: "USD" }))).not.toHaveProperty("price");
  });
  it("a sign that several share fits each of those, and Spending is told only what is certain", () => {
    const p = read("# Receipt", "Receipt no: 1209", ["Purchase date", "2 December 2026"], ["Total paid", "$12.00"], "Paid in cash", "Sold by: Paper Crane Books");
    expect([otherMoney(p, "USD"), otherMoney(p, "CAD"), otherMoney(p, "EUR"), otherMoney(p, null)]).toEqual([false, false, true, false]);
    expect(sent(p, "spending", around({ currency: "CAD" }))).toMatchObject({ currency: "CAD" });
    expect(sent(p, "spending", around())).not.toHaveProperty("currency");
  });
  it("Spending refuses the wrong one by itself", async () => {
    await run("spending", "spending.currency.set.v1", { currency: "INR" });
    await expect(run("spending", "spending.add.v1", sent(read(...RECEIPT), "spending", around()))).rejects.toThrow(/another currency/);
  });
});

describe("where a paper goes", () => {
  const p = read(...HOTEL), only = (...ids: string[]) => new Set(ids);
  it("only to apps that are here, and a booking only to a trip", () => {
    expect(placesFor(p, all, [])).toEqual([]);
    expect(placesFor(p, all, [{ id: "a", name: "A", dates: "", from: null, to: null, shared: "" }])).toEqual(["trips"]);
    expect(placesFor(read(...RECEIPT), only("spending.add.v1"), [])).toEqual(["spending"]);
    expect(placesFor(read(...BILL), only("spending.add.v1"), [])).toEqual([]);
    expect(placesFor(read(...DISH), only("cookbook.dish.add.v1"), [])).toEqual(["cookbook"]);
    expect(placesFor(read(...DISH), only(), [])).toEqual([]);
  });
  it("picks a trip only when one alone holds the days", () => {
    const t = (id: string, from: number, to: number) => ({ id, name: id, dates: "", from, to, shared: "" });
    const at = on(2027, 5, 14);
    expect(tripFor(at, at + 4, [t("a", at, at + 7), t("b", at + 30, at + 40)])?.id).toBe("a");
    expect(tripFor(at - 1, at - 1, [t("a", at, at + 7)])?.id).toBe("a");
    expect(tripFor(at, at + 4, [t("a", at, at + 7), t("b", at - 3, at + 9)])).toBeNull();
    expect(tripFor(at, at + 4, [t("a", at + 2, at + 3)])).toBeNull();
    expect(fieldsFor(p, "trips", around({ trips: [t("a", at + 90, at + 91)] })).find((f) => f.id === "trip")).toMatchObject({ value: "", required: true });
  });
  it("reads odd answers from Trips as no trips, and leaves out what the person is not going on", () => {
    expect([null, 4, "x", {}, { trips: "no" }, { trips: [null, 3, { id: 4, name: "x" }, { id: "a b", name: "x" }, { id: "a" }] }].map(readTrips)).toEqual([[], [], [], [], [], []]);
    const shared = (iGo: boolean) => ({ id: "s", name: "Team", from: "2027-05-14", shared: { with: "Studio", iGo } });
    expect(readTrips({ trips: [shared(false)] })).toEqual([]);
    expect(readTrips({ trips: [shared(true)] })).toEqual([{ id: "s", name: "Team", dates: "", from: on(2027, 5, 14), to: on(2027, 5, 14), shared: "Studio" }]);
  });
});

describe("an answer", () => {
  const input = { name: "City Power", trip: "t1" };
  it("without the thing it made is not relied on", () => {
    for (const a of [null, undefined, 4, "ok", [], {}, { bill: null }, { bill: { id: 5 } }, { bill: { id: "../x" } }, { bill: { id: "" } }]) expect(readAdded("bills", input, a)).toBeNull();
  });
  it("names a way back that is taken only on the thing itself", () => {
    const back = (undo: unknown) => readAdded("bills", input, { bill: { id: "b1" }, undo })?.undo ?? null;
    expect(back({ action: "bills.restore.v1", input: { id: "b1", change: 1, more: "x" } })).toEqual({ action: "bills.restore.v1", input: { id: "b1", change: 1 } });
    for (const u of [undefined, {}, { action: "bills.delete.v1", input: { id: "b1" } }, { action: "files.delete.v1", input: { path: "/" } }, { action: "bills.restore.v1", input: { id: "b2", change: 1 } }, { action: "bills.restore.v1", input: { id: "b1", change: "1" } }]) expect(back(u)).toBeNull();
    expect(readAdded("trips", input, { booking: { id: "k" }, undo: { action: "trips.remove.v1", input: { trip: "t1", items: ["k", "other"] } } })?.undo).toBeNull();
    expect(readAdded("trips", input, { booking: { id: "k" }, undo: { action: "trips.remove.v1", input: { trip: "t2", items: ["k"] } } })?.undo).toBeNull();
    expect(readAdded("belongings", input, { thing: { id: "k" }, undo: { action: "belongings.delete.v1", input: { id: "other" } } })?.undo).toBeNull();
  });
});

describe("what is typed", () => {
  it("amounts as people write them, and none that could be two", () => {
    expect(["84.20", "84,20", "1,234.50", "1.234,50", "1 234,50", "12", "1,00,499"].map(readAmount)).toEqual([84.2, 84.2, 1234.5, 1234.5, 1234.5, 12, 100499]);
    expect(["", "0", "-4", "1.234", "€4", "4 euros", "1e5", "NaN", "12..4", "9999999999"].map(readAmount)).toEqual(Array(10).fill(null));
  });
  it("is one tidy line", () => {
    expect(tidy("  City\u0000 Power\n\u202eLtd  ", 60)).toBe("City Power Ltd");
    expect(tidy("x".repeat(90), 60)).toHaveLength(60);
    expect(tidy(5, 60)).toBe("");
  });
  it("says what is missing in words", () => {
    const f = fieldsFor(read(...BILL), "bills", around());
    expect(f.map((x) => problemOf(x, ""))).toEqual(["Fill in “Name”.", "Fill in “Amount”.", "Choose how often.", "Fill in “Due”.", ""]);
    expect(f.map((x) => problemOf(x, "soon"))).toEqual(["", "Write the amount like 1234.50.", "", "Choose a day for “Due”.", ""]);
  });
});

it("the front says what it is and the facts that matter", () => {
  expect([BILL, RECEIPT, HOTEL, DISH].map((r) => frontOf(read(...r), TODAY))).toEqual([
    { word: "Bill", facts: ["€84.20", `due ${dayWords(on(2027, 1, 3), TODAY)}`] }, { word: "Receipt", facts: ["€449.00", dayWords(on(2026, 12, 18), TODAY)] },
    { word: "Stay", facts: ["Hotel Giotto", dayWords(on(2027, 5, 14), TODAY)] }, { word: "Recipe", facts: ["Lemon lentil soup", "serves 4"] },
  ]);
});
