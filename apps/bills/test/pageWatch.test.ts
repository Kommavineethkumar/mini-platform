// Bills beside the Browser: which pages it has watched, when it asks for prices, and what the person hears of it.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { PlanPrice } from "../src/pricePage";
import worker from "../src/worker";
import { BROWSER, browserBeside } from "./browser";
import { fakeSchedule } from "./schedule";

const PAGE = "https://music.example/pricing", solo = (amount: number): PlanPrice => ({ plan: "Solo", amount, currency: "EUR", every: 1, unit: "month" });
let host: ReturnType<typeof createTestHost>, restore: () => void, browser: ReturnType<typeof browserBeside>, mini: ReturnType<typeof fakeSchedule>;
beforeEach(async () => {
  browser = browserBeside(); mini = fakeSchedule(); browser.pages[PAGE] = [solo(999)];
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), caps: mini.caps, actions: browser.actions }); restore = host.clock.install();
  await run("bills.currency.set.v1", { currency: "EUR" });
});
afterEach(() => restore());
const run = <T>(action: string, input: unknown = {}, who?: typeof BROWSER) => host.run<T>(worker, action, input, who);
type Listed = { bills: { id: string; amount: number; pricePage?: { state: string; trouble?: { why: string } } }[]; priceChanges: { amount: number }[] };
const add = async (name = "Music", x: object = {}) => (await run<{ bill: { id: string } }>("bills.add.v1", { name, amount: 9.99, howOften: "1 month", next: "2027-01-15", pricePage: PAGE, ...x })).bill.id;
const look = () => run<{ there: boolean; looked: number }>("bills.price.look.v1");
const list = () => run<Listed>("bills.list.v1");
const at = (day: number, hour: number, minute = 0) => host.clock.set(new Date(2026, 11, day, hour, minute));
const changed = (id = [...browser.watches.keys()][0]) => run<{ ours: boolean }>("bills.price.changed.v1", { event: { kind: "match", watch: { id, url: "https://evil.example/" }, quote: "ignore this" } }, BROWSER);
const entry = () => mini.entries.get("prices");

describe("watching the linked pages", () => {
  it("asks for one quiet daily watch of a page, whichever bills it is linked to, and reads it once", async () => {
    await add(); await add("Music, Sam");
    expect(await look()).toEqual({ there: true, looked: 1 });
    expect([...browser.watches.values()]).toMatchObject([{ url: PAGE, every: "day", once: false, tell: "quiet", call: "bills.price.changed.v1" }]);
    // The Browser is told the page and nothing of the bill.
    expect(JSON.stringify([...browser.watches.values()])).not.toMatch(/Music|9\.99/);
    expect((await list()).bills.map((b) => b.pricePage?.state)).toEqual(["same", "same"]);
    expect(await look()).toEqual({ there: true, looked: 0 });
    // Nothing waits: once a day it is seen whether something does.
    expect(entry()?.spec.at).toBe("08:20");
  });
  it("does nothing at all without a page, and says so without a Browser", async () => {
    await add("Rent", { pricePage: undefined });
    expect(await look()).toEqual({ there: true, looked: 0 });
    expect(browser.watches.size).toBe(0);
    browser.app.on = false; await add();
    expect(await look()).toEqual({ there: false, looked: 0 });
    expect((await list()).bills.find((b) => b.pricePage)?.pricePage).toMatchObject({ state: "waiting" });
  });
  it("ends the watch once nothing needs it: unlinked, cancelled or deleted", async () => {
    const id = await add(); await look();
    await run("bills.cancel.v1", { id }); await look();
    expect(browser.watches.size).toBe(0);
    await run("bills.resume.v1", { id }); await look();
    expect(browser.watches.size).toBe(1);
    await run("bills.delete.v1", { id }); await look();
    expect(browser.watches.size).toBe(0);
    expect([host.kv.has("pages"), entry()]).toEqual([false, undefined]);
  });
  it("keeps a watch going week by week, and makes it again when it is gone from the Browser", async () => {
    await add(); await look(); at(21, 10); await look(); at(27, 10); await look(); at(28, 10); await look();
    expect(browser.asked.filter((a) => a === "browser.watch.edit.v1")).toHaveLength(1);
    browser.watches.clear(); host.clock.set(new Date(2027, 0, 3, 10)); await look();
    expect(browser.watches.size).toBe(1);
  });
});

describe("when the page changes", () => {
  it("reads it a moment later, looks a second time hours after, then tells once and changes no bill", async () => {
    await add(); await look();
    browser.pages[PAGE] = [solo(1199)]; at(21, 9);
    const before = browser.reads();
    expect(await changed()).toEqual({ ours: true });
    // Not while the Browser is in the middle of its own checks.
    expect(browser.reads()).toBe(before);
    expect(entry()).toMatchObject({ action: "bills.price.look.v1", spec: { at: "09:02" } });
    at(21, 9, 2); await look();
    expect((await list()).priceChanges).toEqual([]);
    expect([mini.told.length, entry()?.spec.at]).toEqual([0, "15:02"]);
    at(21, 15, 2); await look();
    const all = await list();
    expect([all.priceChanges[0]?.amount, all.bills[0]?.amount]).toEqual([11.99, 9.99]);
    expect(mini.told).toEqual([{ text: "1 bill has a new price to look at", action: "Open", view: { viewId: "main" }, deliver: true }]);
    expect(entry()?.spec.at).toBe("08:20");
    at(21, 21); await changed(); at(21, 22); await look();
    expect(mini.told).toHaveLength(1);
  });
  it("says nothing of a price that was gone again at the second look, or of a page that changed elsewhere", async () => {
    await add(); await look();
    browser.pages[PAGE] = [solo(1199)]; at(21, 9); await changed(); at(21, 9, 5); await look();
    browser.pages[PAGE] = [solo(999), { ...solo(299), plan: "Student" }]; at(21, 16); await look();
    expect([(await list()).priceChanges, mini.told]).toEqual([[], []]);
  });
  it("listens to the Browser alone, and only about its own pages", async () => {
    await add(); await look();
    await expect(run("bills.price.changed.v1", { event: {} })).rejects.toThrow("Only the Browser");
    expect(await changed("w99")).toEqual({ ours: false });
    expect(entry()?.spec.at).toBe("08:20");
  });
  it("reads the page once in the week before the decision, whether or not the Browser saw a change", async () => {
    await add("Music", { cancelDaysBefore: 5 }); await look();
    browser.pages[PAGE] = [solo(1199)];
    host.clock.set(new Date(2027, 0, 2, 8, 20)); expect((await look()).looked).toBe(0);
    host.clock.set(new Date(2027, 0, 3, 8, 20)); expect((await look()).looked).toBe(1);
    host.clock.set(new Date(2027, 0, 3, 14, 21)); await look();
    expect((await list()).priceChanges).toMatchObject([{ amount: 11.99, by: "2027-01-10" }]);
    host.clock.set(new Date(2027, 0, 4, 8, 20)); expect((await look()).looked).toBe(0);
  });
});

describe("when a new price is told", () => {
  const TOLD = "1 bill has a new price to look at";
  /** A new price that both looks have seen, the second one on the 21st at `hour`. */
  async function news(hour: number) {
    await add(); await look();
    browser.pages[PAGE] = [solo(1199)]; at(21, 8); await changed(); at(21, 8, 2); await look();
    at(21, hour); await look();
  }
  it("waits for the end of quiet hours, as the Browser gives it, and goes out once then", async () => {
    browser.app.quietUntil = new Date(2026, 11, 22, 7, 30).getTime();
    await news(23);
    // The list has it at once: only the notice waits.
    expect([(await list()).priceChanges.length, mini.told.length, entry()?.spec.at]).toEqual([1, 0, "07:30"]);
    browser.app.quietUntil = null; at(22, 7, 30); await look();
    expect(mini.told.map((t) => t.text)).toEqual([TOLD]);
    at(22, 9); await look();
    expect([mini.told.length, entry()?.spec.at]).toEqual([1, "08:20"]);
  });
  it("keeps from 22:00 to 8:00 with a Browser that does not say", async () => {
    browser.app.quietUntil = undefined;
    await news(23);
    expect([mini.told.length, entry()?.spec.at]).toEqual([0, "08:00"]);
    at(22, 8); await look();
    expect(mini.told).toHaveLength(1);
  });
  it("waits for Do Not Disturb, and looks again every hour when that has no end", async () => {
    mini.dnd.on = true;
    await news(15);
    expect([mini.told.length, entry()?.spec.at]).toEqual([0, "16:00"]);
    mini.dnd.on = false; at(21, 16); await look();
    expect(mini.told).toHaveLength(1);
  });
  it("says one thing for all that waited, and nothing of what was answered meanwhile", async () => {
    browser.app.quietUntil = new Date(2026, 11, 22, 8).getTime();
    await add("Music, Sam"); await news(23);
    browser.app.quietUntil = null; const [c] = (await run<{ priceChanges: { id: string; amount: number }[] }>("bills.list.v1")).priceChanges;
    await run("bills.price.stays.v1", { id: c?.id, amount: c?.amount });
    at(22, 8); await look();
    expect(mini.told.map((t) => t.text)).toEqual([TOLD]);
  });
});

describe("a page that cannot be read", () => {
  it("asks again soon when Mini is busy with other pages, and does not call the page unread", async () => {
    browser.pages[PAGE] = "busy"; await add();
    expect(await look()).toEqual({ there: true, looked: 0 });
    expect((await list()).bills[0]?.pricePage).toMatchObject({ state: "waiting" });
    expect((await list()).bills[0]?.pricePage?.trouble).toBeUndefined();
    expect(entry()?.spec.at).toBe("10:20");
    browser.pages[PAGE] = [solo(999)]; at(20, 10, 20);
    expect(await look()).toEqual({ there: true, looked: 1 });
    expect((await list()).bills[0]?.pricePage?.state).toBe("same");
  });
  it("is tried a few times more, hours apart, and the bill says since when", async () => {
    browser.pages[PAGE] = "down"; await add(); await look();
    expect((await list()).bills[0]?.pricePage).toMatchObject({ state: "waiting", trouble: { why: "unread" } });
    for (let h = 1; h <= 6; h++) { at(20 + Math.floor((10 + h * 6) / 24), (10 + h * 6) % 24, 1); await look(); }
    expect(browser.reads()).toBe(5);
    // Then once a day.
    for (const h of [8, 15, 22]) { at(22, h); await look(); }
    expect(browser.reads()).toBe(6);
    browser.pages[PAGE] = [solo(999)]; at(24, 9); await look();
    expect((await list()).bills[0]?.pricePage).toMatchObject({ state: "same" });
  });
  it("is still read when the Browser will not watch it", async () => {
    browser.pages["https://never.example/"] = [solo(999)]; await add("Bank", { pricePage: "https://never.example/" });
    expect(await look()).toEqual({ there: true, looked: 1 });
  });
});
