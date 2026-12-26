// The team's subscriptions in the launcher, the widget and an agent's answer, from the copy on this device.
import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import type { WidgetData } from "@mini/types";
import { checkLauncherScreen, type LauncherAction, launcherActionAllowed, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { misfit, type Schema } from "./schema";

const SCOPE = "w:acc/org/ws", AT = `collab/v1/t/${SCOPE}/subscriptions`, HERE = { context: { account: "acc", org: "org", workspace: "ws" } }, HOME = { context: { workspace: "ws" } };
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
let host: ReturnType<typeof createTestHost>, restore: () => void, kv: Map<string, unknown>;
const kept = (id: string, value: unknown, by = "u1") => kv.set(`${AT}/e/${id}`, { value, seq: 1, by, at: Date.parse("2026-12-23T09:00:00") });
const sub = (id: string, x: object) => kept(`s:${id}`, { kind: "sub", name: "Figma", amount: 9900, currency: "EUR", every: 1, unit: "year", start: "2025-12-28", cancelDays: 2, owner: ben, ...x });
const run = <T,>(action: string, caller: object = HERE, input = {}) => host.run<T>(worker, action, input, caller);
const screen = async (caller?: object) => { const s = await run<{ sections: { title: string; items: LauncherItem[] }[] }>("bills.launcher.upcoming.v1", caller); expect(checkLauncherScreen(s)).toBeNull(); return s.sections; };
const ask = async (caller?: object) => { const s = await run<object>("bills.team.v1", caller); expect(misfit(s, (manifest.actions.find((a) => a.id === "bills.team.v1")?.output ?? {}) as Schema)).toBeNull(); return s; };

beforeEach(async () => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); kv = host.kvFor("ws");
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${AT}/meta`, { head: 1 });
  sub("1", {}); sub("2", { name: "Hosting", amount: 120000, currency: "USD", varies: true, unit: "month", start: "2026-01-15", owner: asha, about: "The website" }); sub("3", { name: "Old tool", over: "2026-12-01" });
  kept("n:1", { kind: "seats", count: 5 });
  kept("u:1~u2", { kind: "use", name: "Ben", uses: true }, "u2"); kept("u:1~u1", { kind: "use", name: "Asha", uses: false });
  await run("bills.currency.set.v1", HERE, { currency: "EUR" });
});
afterEach(() => restore());

it("say that one needs somebody else to look after it", async () => {
  kept("o:1", { kind: "offer", ...ben, on: "2026-12-23", of: "u2" }, "u2");
  const out = JSON.stringify(await ask());
  expect(out.match(/needsSomeoneToLookAfterIt/g)).toHaveLength(1);
  expect(JSON.stringify(await screen())).toContain("until someone else does");
  // Asha looks after it since: nobody is wanted any more.
  sub("1", { owner: asha });
  expect(JSON.stringify(await ask())).not.toContain("needsSomeoneToLookAfterIt");
});
it("stand beside my own bills in the launcher, the running ones only", async () => {
  await run("bills.add.v1", HERE, { name: "Music", amount: 5, howOften: "1 month", next: "2026-12-27" });
  const all = await screen(), team = all.at(-1);
  expect(all.map((s) => s.title)).toEqual(["Next 7 days", "Shared in Studio, as of 23 Dec"]);
  expect(team?.items).toMatchObject([
    { title: "Figma", subtitle: "Renews 28 Dec. Keep or cancel it by 26 Dec", icon: "bell", tags: [{ text: "€99" }], actions: [{ do: "open", params: { shared: "s:1" } }] },
    { title: "Hosting", tags: [{ text: "about $1,200" }], detail: { text: "The website", facts: expect.arrayContaining([{ label: "Looked after by", value: "Asha" }, { label: "Cost", value: "about $1,200 every month" }]) } },
  ]);
  expect(team?.items[0]?.detail?.facts).toContainEqual({ label: "Used by", value: "You" });
  expect(team?.items[0]?.detail?.facts).toContainEqual({ label: "Seats", value: "5" });
  for (const a of all.flatMap((s) => s.items).flatMap((i): LauncherAction[] => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
});
it("are told to an agent as words of teammates, with the day they were read", async () => {
  expect(await ask()).toMatchObject({
    summary: "2 subscriptions, €99 and about $14,400 a year. 1 waits for the person to keep or cancel. This is the list as it was read here on 23 December 2026.",
    place: "Studio", readOn: "2026-12-23", count: 3, untrusted: { source: "teammates" },
    subscriptions: expect.arrayContaining([
      { key: "s:1", name: "Figma", now: "Renews 28 Dec. Keep or cancel it by 26 Dec", cost: 99, currency: "EUR", howOften: "every year", costChanges: false, lookedAfterBy: "You", state: "to decide", renewsOn: "2026-12-28", cancelBy: "2026-12-26", seats: 5, usedBy: ["You"], notNeededBy: ["Asha"] },
      expect.objectContaining({ name: "Old tool", state: "cancelled" }),
    ]),
  });
});
it("are in the widget while they wait for me, and one that is my own bill too only once", async () => {
  const widget = async () => { const w = await run<WidgetData>("bills.widget.upcoming.v1"); expect(checkWidgetData(w)).toBeNull(); return w; };
  expect(await widget()).toMatchObject({ kind: "list", glance: { text: "1 waiting for you" }, items: [{ title: "Figma", subtitle: "Keep or cancel it by 26 Dec · as of 23 Dec", open: { params: { shared: "s:1" } } }] });
  sub("1", { plan: { say: "cancel", for: "2026-12-28", name: "Asha" } });
  expect(await widget()).toMatchObject({ items: [{ subtitle: "Cancel it by 26 Dec · as of 23 Dec" }] });
  const { bill } = await run<{ bill: { id: string } }>("bills.add.v1", HERE, { name: "Figma", amount: 99, howOften: "1 year", next: "2026-12-28" });
  kv.delete(`${AT}/e/s:1`); sub(bill.id, {});
  expect((await widget()).items).toHaveLength(1);
});
it("are nowhere else: not in a personal workspace, another one, or one I may no longer see", async () => {
  expect(await screen(HOME)).toEqual([]);
  expect(await ask(HOME)).toMatchObject({ summary: expect.stringContaining("no team in a personal workspace"), count: 0 });
  expect(await ask({ context: { account: "acc", org: "org", workspace: "ws2" } })).toMatchObject({ summary: expect.stringContaining("Open Bills here once"), count: 0 });
  kv.set(`${AT}/access-removed`, true);
  expect(await screen()).toEqual([]);
});
it("say what a teammate asks me in the widget and to an agent, until I answer", async () => {
  sub("4", { name: "Miro", owner: asha, start: "2026-06-15" }); kept("q:4", { kind: "question", by: asha, on: "2026-12-23" });
  const miro = async () => (await ask() as { summary: string; subscriptions: { name: string }[] });
  expect((await miro()).summary).toContain("The person is asked whether they use 1 of them.");
  expect((await miro()).subscriptions).toContainEqual(expect.objectContaining({ name: "Miro", askedWhoUsesIt: { by: "Asha", on: "2026-12-23", waitsForThePerson: true } }));
  expect(JSON.stringify(await run("bills.widget.upcoming.v1"))).toContain("Do you use Miro?");
  kept("u:4~u2", { kind: "use", name: "Ben", uses: true }, "u2");
  expect((await miro()).summary).not.toContain("asked whether");
  expect(JSON.stringify(await run("bills.widget.upcoming.v1"))).not.toContain("Do you use Miro?");
});

const linked = async (input: object, caller: object = HERE, actor: object = { kind: "app", appId: "dev.mini.platform" }) => {
  const out = await run<{ items: { key: string }[] }>("bills.linked.items.v1", { ...caller, actor }, input);
  expect(misfit(out, (manifest.actions.find((a) => a.id === "bills.linked.items.v1")?.output ?? {}) as Schema)).toBeNull();
  return out.items;
};
it("can be linked to items of other apps by the key a teammate's link has, beside my own, and never with an amount", async () => {
  const { bill } = await run<{ bill: { id: string } }>("bills.add.v1", HERE, { name: "Figma", amount: 99, howOften: "1 year", next: "2026-12-28" });
  sub(bill.id, { start: "2025-12-30" }); kept("s:w", { kind: "wish", name: "Miro", amount: 1000, currency: "EUR", every: 1, unit: "month", by: asha, on: "2026-12-22" });
  const mine = { key: `mine:${bill.id}`, title: "Figma", kind: "Bill", detail: "Next payment in 4 days, 28 Dec", state: { label: "Soon", tone: "progress" }, facts: [{ label: "How often", value: "Every year" }] }, theirs = { key: `s:${bill.id}`, title: "Figma", kind: "Subscription", detail: "Shared in Studio" };
  expect(await linked({ keys: [mine.key, theirs.key] })).toEqual([mine, theirs]);
  expect(await linked({ query: "figma" }, HERE, { kind: "agent" })).toEqual([mine, { ...theirs, key: "s:1" }, theirs]);
  expect(await linked({ keys: ["s:w", "s:gone", "mine:1", "mine:s:1", "u:1~u2"] })).toEqual([{ key: "s:w", title: "Miro", kind: "Subscription", detail: "Asked for in Studio" }]);
  // Also by the id alone.
  expect(await linked({ keys: ["1"] })).toEqual([{ ...theirs, key: "s:1" }]);
  await expect(linked({ query: "figma" }, HERE, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" });
});
it("are named for a link only where they are shared, and no more once I am off the team or was not there for long", async () => {
  const { bill } = await run<{ bill: { id: string } }>("bills.add.v1", HERE, { name: "Rent", amount: 99, howOften: "1 month", next: "2026-12-28" }), own = `mine:${bill.id}`;
  const keys = async (caller?: object) => (await linked({ keys: [own, "s:1"] }, caller)).map((i) => i.key);
  expect(await keys()).toEqual([own, "s:1"]);
  for (const at of [HOME, { context: { ...HERE.context, workspace: "ws2" } }, { context: { ...HERE.context, project: "p1" } }]) expect(await keys(at)).not.toContain("s:1");
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-11-20", in: "Studio" });
  expect(await keys()).toEqual([own]);
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${AT}/access-removed`, true);
  expect(await keys()).toEqual([own]); expect(await linked({ query: "figma" })).toEqual([]);
});
