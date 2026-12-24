// Bills beside the Browser's real page watcher, each on a host of its own: from linking the page to the notice, as Mini's schedule would
// run it. The site is a small page that changes.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import browserManifest from "../../browser/manifest.json";
import { plansOn } from "../../browser/src/shop/core/plans";
import { readHtml } from "../../browser/src/watch/core/page";
import { watchActions } from "../../browser/src/watch/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { BROWSER } from "./browser";
import { fakeSchedule } from "./schedule";

const PAGE = "https://plans.example/pricing", BILLS = { kind: "app" as const, appId: manifest.id }, USER = { kind: "user" as const };
const words = Array.from({ length: 14 }, (_, i) => `<p>Paragraph ${"abcdefghijklmn"[i]} says something of its own about songs, albums and listening together.</p>`).join("");
const html = (solo: string, family = "$15.99") => `<html><head><title>Plans</title></head><body><main><h1>Our plans</h1><h2>Solo</h2><p>${solo} / month</p><h2>Family</h2><p>${family} / month</p>${words}</main></body></html>`;

let site: { status: number; body: string }, bills: ReturnType<typeof createTestHost>, browser: ReturnType<typeof createTestHost>, schedule: ReturnType<typeof fakeSchedule>, restore: () => void, fetched: number;
const ticks = new Map<string, unknown>();
beforeEach(async () => {
  site = { status: 200, body: html("$9.99") }; schedule = fakeSchedule(); fetched = 0; ticks.clear();
  const fetch = () => { fetched++; return { ...site, url: PAGE, headers: { "content-type": "text/html; charset=utf-8" }, size: site.body.length }; };
  const toBrowser = (id: string) => async (input: unknown) => browser.run(watchActions, id, input, { actor: BILLS });
  browser = createTestHost({
    manifest: browserManifest, now: new Date(2026, 11, 20, 10),
    caps: {
      "net.fetch": fetch, "host.webview": () => { throw Object.assign(new Error("no window"), { code: "unsupported_role" }); }, model: () => ({ models: [] }), notify: () => ({ ok: true }),
      schedule: (op, a) => { if (op === "set") ticks.set(a.id, a); if (op === "remove") ticks.delete(a.id); return op === "list" ? { schedules: [...ticks.values()] } : {}; },
      "actions.invoke": () => ({ actions: manifest.actions.map((a) => ({ id: a.id, appId: manifest.id })) }),
    },
    actions: { "bills.price.changed.v1": (input) => bills.run(worker, "bills.price.changed.v1", input, BROWSER) },
  });
  bills = createTestHost({
    manifest, now: new Date(2026, 11, 20, 10), caps: schedule.caps,
    actions: {
      ...Object.fromEntries(["plan", "create", "edit", "remove"].map((a) => [`browser.watch.${a}.v1`, toBrowser(`browser.watch.${a}.v1`)])),
      "browser.prices.read.v1": () => { const r = fetch(); if (r.status !== 200) throw new Error("no page"); return { prices: plansOn(readHtml(r.body, PAGE)) }; },
    },
  });
  // One clock for both: the hosts' own would hide each other's.
  restore = bills.clock.install();
  await run("bills.currency.set.v1", { currency: "USD" });
});
afterEach(() => restore());
const run = <T>(action: string, input: unknown = {}) => bills.run<T>(worker, action, input, { actor: USER });
const tick = () => browser.run(watchActions, "browser.watch.tick.v1", {}, { actor: USER });
const watches = async () => (await browser.run<{ watches: { url: string; status: string; tell: string }[] }>(watchActions, "browser.watch.list.v1", {}, { actor: BILLS })).watches;
const at = (day: number, hour: number, minute = 0) => bills.clock.set(new Date(2026, 11, day, hour, minute));
type Listed = { bills: { amount: number; pricePage?: { state: string } }[]; priceChanges: { was: number; amount: number }[] };

it("hears of a new price from the watcher, looks twice, tells once and changes no bill", async () => {
  await run("bills.add.v1", { name: "Music", amount: 9.99, howOften: "1 month", next: "2027-01-15", pricePage: PAGE });
  expect(await run("bills.price.look.v1")).toEqual({ there: true, looked: 1 });
  expect((await run<Listed>("bills.list.v1")).bills[0]?.pricePage?.state).toBe("same");
  expect(await watches()).toMatchObject([{ url: PAGE, status: "on", tell: "quiet" }]);
  at(20, 10, 15); await tick();

  // Another plan's price: the watcher sees a change, and Bills finds its own price as it was.
  site.body = html("$9.99", "$17.99"); at(21, 11); await tick();
  expect(schedule.entries.get("prices")?.spec.at).toBe("11:02");
  at(21, 11, 2); await run("bills.price.look.v1");
  expect([(await run<Listed>("bills.list.v1")).priceChanges, schedule.told]).toEqual([[], []]);

  site.body = html("$11.99", "$17.99"); at(22, 12); await tick();
  at(22, 12, 2); await run("bills.price.look.v1"); at(22, 18, 2); await run("bills.price.look.v1");
  const all = await run<Listed>("bills.list.v1");
  expect(all.priceChanges).toMatchObject([{ was: 9.99, amount: 11.99 }]);
  expect(all.bills[0]?.amount).toBe(9.99);
  expect(schedule.told.map((t) => t.text)).toEqual(["1 bill has a new price to look at"]);
});
it("ends the watch with the bill's link, and lets a page that is down be", async () => {
  await run("bills.add.v1", { name: "Music", amount: 9.99, howOften: "1 month", next: "2027-01-15", pricePage: PAGE });
  await run("bills.price.look.v1"); at(20, 10, 15); await tick();
  site = { status: 503, body: "" }; at(21, 11); await tick();
  expect((await run<Listed>("bills.list.v1")).bills[0]?.pricePage?.state).toBe("same");
  const { bills: [b] } = await run<{ bills: { id: string }[] }>("bills.list.v1");
  await run("bills.update.v1", { id: b?.id, pricePage: null }); await run("bills.price.look.v1");
  expect(await watches()).toEqual([]);
  const n = fetched; at(23, 11); await tick();
  expect(fetched).toBe(n);
});
