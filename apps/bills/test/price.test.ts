// A new price from the page to the bill, through the real worker: what is offered, what each answer does, and what never happens by itself.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readBill, seenPage } from "../src/core";
import type { PlanPrice } from "../src/pricePage";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

const EUR = { code: "EUR", scale: 2 }, PAGE = "https://music.example/pricing";
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(async () => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10) }); restore = host.clock.install(); await run("bills.currency.set.v1", { currency: "EUR" }); });
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input), schema = manifest.actions.find((a) => a.id === action)?.output;
  expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: { action: string; input: Record<string, unknown> }) => host.run(worker, u.action, u.input);
const solo = (amount: number, x: Partial<PlanPrice> = {}): PlanPrice => ({ plan: "Solo", amount, currency: "EUR", every: 1, unit: "month", ...x });
const music = async (x: Actions["bills.add.v1"]["input"] = {}) => (await run("bills.add.v1", { name: "Music", amount: 9.99, howOften: "1 month", next: "2027-01-05", pricePage: PAGE, ...x })).bill;
const bill = async () => (await run("bills.bill.v1", { name: "Music" })).bill;
/** Looks at the page on a day of December, as the watcher's answer is taken in. */
function look(id: string, day: number, prices: PlanPrice[]) {
  host.clock.set(new Date(2026, 11, day, 10));
  const b = readBill(host.kv.get(`bill:${id}`), EUR);
  if (!b) throw new Error("no bill");
  host.kv.set(`bill:${id}`, JSON.parse(JSON.stringify(seenPage(b, { prices }, EUR, `2026-12-${day}`))));
}
async function changed(x: Actions["bills.add.v1"]["input"] = {}, to = 1199) {
  const { id } = await music(x);
  look(id, 20, [solo(999), { ...solo(1599), plan: "Family" }]); look(id, 21, [solo(to)]); look(id, 22, [solo(to)]);
  return id;
}

describe("linking a bill to its price page", () => {
  it("keeps the address, follows the price that is the bill's, and takes the link away", async () => {
    const { id, pricePage } = await music({ pricePage: "music.example/pricing?utm_source=mail" });
    expect(pricePage).toEqual({ url: PAGE, site: "music.example", state: "waiting" });
    look(id, 20, [solo(999)]);
    expect((await bill()).pricePage).toMatchObject({ state: "same", mine: { plan: "Solo", amount: 9.99 }, read: "2026-12-20" });
    // Saving the form with the same address keeps the plan that was found.
    expect((await run("bills.update.v1", { id, pricePage: PAGE, note: "x" })).bill.pricePage?.state).toBe("same");
    expect((await run("bills.update.v1", { id, pricePage: null })).bill).not.toHaveProperty("pricePage");
  });
  it("refuses an address that is not a public page, in words", async () => {
    await expect(music({ pricePage: "http://192.168.1.1/" })).rejects.toThrow("public web page");
    await expect(music({ pricePage: "https://music.example/?token=1" })).rejects.toThrow("signed-in page");
  });
  it("has nothing to follow for a bill that changes each time, comes once or is cancelled", async () => {
    expect(await music({ changesEachTime: true })).not.toHaveProperty("pricePage");
    expect((await run("bills.update.v1", { id: (await bill()).id, changesEachTime: false })).bill).toHaveProperty("pricePage");
    expect((await run("bills.cancel.v1", { name: "Music" })).bill).not.toHaveProperty("pricePage");
  });
  it("lets the person choose, say none, and choose again", async () => {
    const { id } = await music();
    look(id, 20, [solo(1099), { ...solo(1599), plan: "Family" }]);
    const { choices } = (await bill()).pricePage ?? {};
    expect(choices?.map((c) => c.plan)).toEqual(["Solo", "Family"]);
    const r = await run("bills.price.choose.v1", { id, key: choices?.[1]?.key });
    expect(r.bill.pricePage?.mine?.plan).toBe("Family");
    await undo(r.undo);
    expect((await run("bills.price.choose.v1", { id, none: true })).bill.pricePage?.state).toBe("none");
    expect((await run("bills.price.choose.v1", { id })).bill.pricePage?.state).toBe("waiting");
    await expect(run("bills.price.choose.v1", { id, key: "made up" })).rejects.toThrow("Choose again");
  });
});

describe("a new price on the page", () => {
  it("is shown beside the bill and changes no amount and no sum by itself", async () => {
    const id = await changed({ cancelDaysBefore: 3 }), all = await run("bills.list.v1", {});
    expect(all.priceChanges).toEqual([{ id, name: "Music", was: 9.99, amount: 11.99, currency: "EUR", every: 1, unit: "month", yours: true, aYear: 24, payment: "2027-01-05", by: "2027-01-02", why: "Seen on music.example 21 Dec. Last day to cancel 2 Jan" }]);
    expect(all.perYear).toBe(119.88);
    expect(all.bills[0]).toMatchObject({ amount: 9.99, perYear: 119.88 });
    expect((await run("bills.upcoming.v1", { days: 30 })).total).toBe(9.99);
  });
  it("is saved from the next payment on when the person says so, and Undo asks again", async () => {
    const id = await changed({ cancelDaysBefore: 3 }), r = await run("bills.price.use.v1", { id, amount: 11.99 });
    expect(r.bill).toMatchObject({ amount: 11.99, was: { amount: 9.99, until: "4 Jan" }, pricePage: { state: "same", mine: { amount: 11.99 } } });
    const after = await run("bills.list.v1", {});
    // Taking it is deciding to keep it: the last day to cancel is not asked about as well.
    expect([after.priceChanges, after.decisions]).toEqual([[], []]);
    await undo(r.undo);
    const back = await run("bills.list.v1", {});
    expect([back.priceChanges.length, back.decisions.length, back.bills[0]?.amount]).toEqual([1, 1, 9.99]);
  });
  it("counts from the next payment for a bill paid by hand that still waits for the last one", async () => {
    const id = await changed({ payMyself: true, next: "2026-12-18" });
    await run("bills.price.use.v1", { id, amount: 11.99 });
    expect((await bill())).toMatchObject({ next: "2026-12-18", amount: 9.99, becomes: { amount: 11.99, from: "18 Jan" } });
  });
  it("can be left aside, and the page is compared with that price from then on", async () => {
    const id = await changed();
    expect((await run("bills.price.stays.v1", { id, amount: 11.99 })).bill.amount).toBe(9.99);
    look(id, 23, [solo(1199)]); look(id, 24, [solo(1199)]);
    expect((await run("bills.list.v1", {})).priceChanges).toEqual([]);
    look(id, 25, [solo(1299)]); look(id, 26, [solo(1299)]);
    expect((await run("bills.list.v1", {})).priceChanges).toMatchObject([{ was: 11.99, amount: 12.99, yours: false }]);
    await expect(run("bills.price.use.v1", { id, amount: 12.99 })).rejects.toThrow("Change the amount yourself");
  });
  it("takes no answer meant for another price", async () => {
    const id = await changed();
    look(id, 23, [solo(1299)]);
    await expect(run("bills.price.use.v1", { id, amount: 11.99 })).rejects.toThrow();
    look(id, 24, [solo(1299)]);
    await expect(run("bills.price.use.v1", { id, amount: 11.99 })).rejects.toThrow("another price now");
    expect((await bill()).amount).toBe(9.99);
  });
  it("is not asked about once the person changed the price by hand", async () => {
    const id = await changed();
    await run("bills.update.v1", { id, amount: 11.49 });
    expect((await run("bills.list.v1", {})).priceChanges).toEqual([]);
  });
  it("does not stop Undo of the change before it: a look is no change of the person's", async () => {
    const { id } = await music(), r = await run("bills.update.v1", { id, note: "Family plan" });
    look(id, 21, [solo(999)]);
    await undo(r.undo);
    expect(await bill()).not.toHaveProperty("note");
  });
  it("stays out of a file, so an imported list makes this computer look at no page", async () => {
    await changed();
    expect((await run("bills.export.v1", { format: "csv" })).text).not.toContain("music.example");
  });
});
