import { checkWidgetData } from "@mini/sdk";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, type LauncherAction, launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(async () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); await run("bills.currency.set.v1", { currency: "INR" }); });
afterEach(() => restore());

/** Runs an action as the host does and holds its answer to the manifest. */
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  const schema = manifest.actions.find((a) => a.id === action)?.output;
  if (!action.includes("widget") && !action.includes("launcher")) expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: { action: string; input: Record<string, unknown> } | null) => host.run(worker, u?.action ?? "", u?.input);
type Add = Actions["bills.add.v1"]["input"];
const add = (name: string, amount: number, x: Add = {}) => run("bills.add.v1", { name, amount, howOften: "1 month", next: "2026-12-27", ...x });
const list = () => run("bills.list.v1", {});
const names = async () => (await list()).bills.filter((b) => b.group !== "over").map((b) => b.name);

describe("a next payment with an amount of its own", () => {
  it("says the usual price beside it, and nothing when it is the usual one", async () => {
    const { bill: { id } } = await add("Internet", 1000, { payMyself: true });
    expect((await run("bills.bill.v1", { id })).usual).toBeUndefined();
    await run("bills.paid.v1", { id, date: "2026-12-27", amount: 750, paid: false });
    expect(await run("bills.bill.v1", { id })).toMatchObject({ bill: { amount: 750, perYear: 12000 }, usual: 1000 });
    await run("bills.paid.v1", { id, date: "2026-12-27", paid: true });
    expect((await run("bills.bill.v1", { id })).usual).toBeUndefined();
  });
  it("has no usual price when it changes each time", async () => {
    const { bill: { id } } = await add("Water", 1000, { payMyself: true, changesEachTime: true });
    await run("bills.paid.v1", { id, date: "2026-12-27", amount: 750, paid: false });
    expect((await run("bills.bill.v1", { id })).usual).toBeUndefined();
  });
});

describe("the manifest", () => {
  it("describes exactly the actions the worker has, with previews that hold", () => {
    expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).filter((id) => id !== OFFER_CALL).sort());
    for (const a of manifest.actions) {
      if (a.sideEffect === "none") continue;
      expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
    }
    expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["upcoming", "add"]);
  });
  it("says that cancelling here tells nobody", () => {
    expect(manifest.actions.find((a) => a.id === "bills.cancel.v1")?.description).toContain("does not contact the company");
  });
});

describe("the coming payments as text", () => {
  it("lists them with their total and what to cancel in time, and says nothing when there is nothing", async () => {
    expect(await run("bills.upcoming.v1", { days: 7 })).toMatchObject({ count: 0, text: "" });
    await add("Music", 119);
    await run("bills.add.v1", { name: "Power", amount: 900, howOften: "1 month", next: "2026-12-24", payMyself: true, changesEachTime: true });
    const r = await run("bills.upcoming.v1", { days: 7 });
    expect(r.count).toBe(2);
    expect(r.text).toBe("- Power: about ₹900, today\n- Music: ₹119, in 3 days, 27 Dec\n\nAbout ₹1,019 together.");
    await run("bills.add.v1", { name: "Films", amount: 499, howOften: "1 month", next: "2027-01-05", cancelDaysBefore: 3 });
    const d = await run("bills.upcoming.v1", { days: 7 });
    expect(d.count).toBe(3);
    expect(d.text).toMatch(/\n\n- Films: cancel by 2 Jan if you do not want to pay ₹499$/);
  });
});

describe("adding and changing", () => {
  it("adds with a sentence that says how it was understood, and takes it back, and forgets it after 30 days like a deleted one", async () => {
    const r = await add("Music", 119);
    expect(r.message).toBe("Added Music: ₹119 every month, next in 3 days, 27 Dec.");
    expect(r.bill).toMatchObject({ kind: "Subscription", amount: 119, group: "soon", perYear: 1428 });
    await undo(r.undo);
    expect(await names()).toEqual([]);
    expect([...host.kv.keys()].sort()).toEqual(["book", `was:${r.bill.id}`]);
    const other = (await add("Gym", 5)).bill;
    host.clock.advance(31 * 86_400_000);
    await run("bills.delete.v1", { id: other.id });
    expect([...host.kv.keys()].sort()).toEqual(["book", `was:${other.id}`]);
  });
  it("takes everything the launcher offers, and amounts as they are typed", async () => {
    for (const o of manifest.launcher.commands[1]?.arguments?.[2]?.options ?? []) await run("bills.add.v1", { name: o.title, amount: "₹1,200", howOften: o.value });
    expect((await list()).bills.map((b) => b.amount)).toEqual(Array(6).fill(1200));
  });
  it("refuses with a sentence that says what to do", async () => {
    await add("Music", 119);
    await expect(add("MUSIC", 5)).rejects.toThrow("You already have a bill called “Music”. Give this one another name");
    await expect(host.run(worker, "bills.add.v1", {})).rejects.toThrow("Type the amount");
    await expect(run("bills.add.v1", { name: "Gym", amount: 5 })).rejects.toThrow("Say how often");
    await expect(run("bills.add.v1", { name: "Gym", amount: 5, howOften: "1 month", next: "2027-02-30" })).rejects.toThrow("must be a real day");
    await expect(run("bills.update.v1", { id: "nope", amount: 5 })).rejects.toThrow("not there any more");
    await expect(run("bills.paid.v1", { name: "zzz" })).rejects.toThrow("There is no bill called “zzz”.");
    await expect(run("bills.upcoming.v1", { days: 0 })).rejects.toThrow("from 1 to 366");
    await expect(run("bills.currency.set.v1", { currency: "zz" })).rejects.toThrow("three-letter code");
  });
  it("asks which one when a name fits several", async () => {
    await add("Car insurance", 1); await add("Home insurance", 1);
    await expect(run("bills.cancel.v1", { name: "insurance" })).rejects.toThrow("Several bills fit “insurance”: “Car insurance”, “Home insurance”. Say which one.");
    expect((await run("bills.cancel.v1", { name: "car" })).bill.cancelled).toBe(true);
  });
  it("changes a price, keeps the old one, and undoes exactly that", async () => {
    const { bill } = await add("Music", 499, { next: "2026-01-05" });
    const r = await run("bills.update.v1", { id: bill.id, amount: 549, priceFrom: "2026-04-01" });
    expect(r.bill.was).toEqual({ amount: 499, until: "March" });
    expect((await run("bills.bill.v1", { name: "music" })).prices).toHaveLength(2);
    await undo(r.undo);
    expect((await run("bills.bill.v1", { id: bill.id })).prices).toEqual([]);
    expect((await list()).bills[0]?.amount).toBe(499);
    await expect(undo(r.undo)).rejects.toThrow("no change left to take back");
  });
  it("does not undo over a later change", async () => {
    const { bill } = await add("Music", 499);
    const first = await run("bills.update.v1", { id: bill.id, note: "One" });
    await run("bills.update.v1", { id: bill.id, note: "Two" });
    await expect(undo(first.undo)).rejects.toThrow("changed again since");
    expect((await list()).bills[0]?.note).toBe("Two");
  });
  it("takes several changes back one after the other, down to the bill itself", async () => {
    const made = await add("Net", 20, { payMyself: true, next: "2026-12-20" }), id = made.bill.id, shown = async () => (await list()).bills, states = [await shown()], undos = [];
    for (const step of [() => run("bills.update.v1", { id, amount: 25 }), () => run("bills.paid.v1", { id }), () => run("bills.update.v1", { id, name: "Internet" }), () => run("bills.cancel.v1", { id }), () => run("bills.delete.v1", { id })]) {
      undos.push((await step()).undo);
      states.push(await shown());
    }
    states.pop();
    for (const back of undos.reverse()) {
      await undo(back);
      expect(await shown()).toEqual(states.pop());
      await expect(undo(back)).rejects.toThrow("no change left to take back");
      await expect(run("bills.restore.v1", { id })).rejects.toThrow("no change left to take back");
    }
    // One made after that is the last one again.
    const last = await run("bills.update.v1", { id, note: "Ask Sam" });
    await expect(undo(made.undo)).rejects.toThrow("changed again since");
    await undo(last.undo);
    await undo(made.undo);
    // Nothing of it but the way to add it again.
    expect([...host.kv.keys()].sort()).toEqual(["book", `was:${id}`]);
    expect(await shown()).toEqual([]);
  });
  it("reads again when someone else changed the bill at the same moment", async () => {
    const { bill } = await add("Rent", 100, { payMyself: true, next: "2026-12-20" });
    await Promise.all([run("bills.update.v1", { id: bill.id, note: "Ask Sam" }), run("bills.paid.v1", { id: bill.id })]);
    expect((await list()).bills[0]).toMatchObject({ note: "Ask Sam", waiting: 0 });
  });
  it("stops at 300 bills", async () => {
    const { bill } = await add("Seed", 1), seed = host.kv.get(`bill:${bill.id}`) as object;
    for (let i = 0; i < 299; i++) host.kv.set(`bill:x${i}`, { ...seed, id: `x${i}`, name: `Bill ${i}` } as never);
    await expect(add("One more", 1)).rejects.toThrow("at most 300");
  });
});

describe("paying, keeping, cancelling, deleting", () => {
  it("marks as paid and takes it back", async () => {
    await add("Rent", 25_000, { payMyself: true, next: "2026-12-20" });
    const r = await run("bills.paid.v1", { name: "rent" });
    expect(r).toMatchObject({ message: "Marked as paid: Rent, the payment of 20 Dec.", dates: ["2026-12-20"], bill: { group: "later" } });
    await undo(r.undo);
    expect((await list()).bills[0]?.group).toBe("to-pay");
  });
  it("writes down what a payment came to", async () => {
    await add("Electricity", 1800, { changesEachTime: true, next: "2026-12-12" });
    expect((await run("bills.paid.v1", { name: "electricity", amount: 2140 })).message).toBe("Kept what it came to: Electricity, the payment of 12 Dec.");
    expect((await run("bills.bill.v1", { name: "electricity" })).payments).toEqual([{ date: "2026-12-12", amount: 2140, estimated: false }]);
  });
  it("says in time what to cancel, until it is kept or cancelled", async () => {
    await add("Music", 119, { howOften: "1 year", next: "2027-01-05", cancelDaysBefore: 3 });
    expect((await run("bills.upcoming.v1", {})).decisions).toMatchObject([{ name: "Music", until: "by 2 Jan", amount: 119 }]);
    const kept = await run("bills.keep.v1", { name: "Music" });
    expect((await list()).decisions).toEqual([]);
    await undo(kept.undo);
    const r = await run("bills.cancel.v1", { name: "Music" });
    expect(r.message).toBe("Marked Music as cancelled here. The company was not told. That is ₹119 less a year.");
    expect(await names()).toEqual([]);
    expect((await run("bills.resume.v1", { name: "Music" })).message).toBe("Music is in use again: ₹119 every year, next in 12 days, 5 Jan.");
    await run("bills.add.v1", { name: "School trip", amount: 500, howOften: "once", next: "2027-02-01", payMyself: true });
    expect((await run("bills.cancel.v1", { name: "School trip" })).message).toContain("That is ₹500 less to pay.");
  });
  it("deletes with a way back, and forgets it after 30 days", async () => {
    const { bill } = await add("Music", 119);
    const r = await run("bills.delete.v1", { id: bill.id });
    expect(await names()).toEqual([]);
    await undo(r.undo);
    expect(await names()).toEqual(["Music"]);
    await run("bills.delete.v1", { id: bill.id });
    const other = (await add("Gym", 5)).bill;
    host.clock.advance(31 * 86_400_000);
    await run("bills.delete.v1", { id: other.id });
    expect([...host.kv.keys()].sort()).toEqual(["book", `was:${other.id}`]);
  });
});

describe("several changes to one bill", () => {
  type Back = { action: string; input: Record<string, unknown> };
  const stand = async (id: string) => { const { bill } = await run("bills.bill.v1", { id }); return bill; };
  const back = async (u: Back | null) => (await undo(u)) as { undo: Back };
  it("are taken back newest first, and each take-back can be taken back too", async () => {
    const { bill: { id } } = await add("Rent", 25_000, { payMyself: true, next: "2026-12-20" }), was = await stand(id);
    const paid = (await run("bills.paid.v1", { id })).undo, after = await stand(id);
    const dearer = (await run("bills.update.v1", { id, amount: 26_000 })).undo, over = (await run("bills.cancel.v1", { id })).undo, last = await stand(id);
    const again: Back[] = [];
    for (const u of [over, dearer]) again.unshift((await back(u)).undo);
    expect(await stand(id)).toEqual(after);
    again.unshift((await back(paid)).undo);
    expect(await stand(id)).toEqual(was);
    const once: Back[] = [];
    for (const u of again) once.unshift((await back(u)).undo);
    expect(await stand(id)).toEqual(last);
    // And back once more, by the way each answer named.
    for (const u of once) await back(u);
    expect(await stand(id)).toEqual(was);
  });
  it("go on past a payment that was marked by its day, as a widget's button does", async () => {
    const { id } = (await add("Rent", 25_000, { payMyself: true, next: "2026-12-20" })).bill, was = await stand(id);
    const dearer = (await run("bills.update.v1", { id, amount: 26_000 })).undo, before = await stand(id), paid = (await run("bills.paid.v1", { id, date: "2026-12-20" })).undo, after = await stand(id);
    const again = (await back(paid)).undo;
    expect(await stand(id)).toEqual(before);
    await back((await back(again)).undo);
    expect(await stand(id)).toEqual(before);
    await back(dearer);
    expect(await stand(id)).toEqual(was);
    expect(after).not.toEqual(before);
    // Changed again since, only that payment is unmarked, and a change after it stays.
    const once = (await run("bills.paid.v1", { id, date: "2026-12-20" })).undo;
    await run("bills.update.v1", { id, note: "by transfer" });
    expect(await back(once)).toMatchObject({ message: "Marked as not paid: Rent, the payment of 20 Dec.", undo: { title: "Mark “Rent” as paid again" } });
    expect(await stand(id)).toEqual({ ...was, note: "by transfer" });
  });
  it("hold a deleted bill and an added one as well", async () => {
    const made = await add("Music", 119), { id } = made.bill, dearer = (await run("bills.update.v1", { id, amount: 149 })).undo, gone = (await run("bills.delete.v1", { id })).undo;
    const again: Back[] = [];
    for (const u of [gone, dearer, made.undo]) again.unshift((await back(u)).undo);
    expect(await names()).toEqual([]);
    for (const u of again.slice(0, 2)) await back(u);
    expect(await stand(id)).toMatchObject({ name: "Music", amount: 149 });
    await back(again[2] as Back);
    expect(await names()).toEqual([]);
  });
  it("never undo another change than the one they name", async () => {
    const { id } = (await add("Music", 119)).bill, one = (await run("bills.update.v1", { id, amount: 149 })).undo, put = await back(one);
    const two = (await run("bills.update.v1", { id, amount: 159 })).undo;
    await expect(undo(one)).rejects.toThrow("This bill was changed again since.");
    await expect(undo(put.undo)).rejects.toThrow("This bill was changed again since.");
    await undo(two);
    await expect(undo(two)).rejects.toThrow("There is no change left to take back");
    expect((await stand(id)).amount).toBe(119);
  });
  it("go on from what an earlier version of Bills kept", async () => {
    const { id } = (await add("Music", 119)).bill, bill = host.kv.get(`bill:${id}`);
    host.kv.set(`bill:${id}`, { ...(bill as object), amount: 149, rev: 2 });
    host.kv.set(`was:${id}`, { v: 1, after: 2, on: "2026-12-24", bill });
    await undo({ action: "bills.restore.v1", input: { id, change: 2 } });
    expect((await stand(id)).amount).toBe(119);
  });
});

describe("what is asked", () => {
  beforeEach(async () => {
    await add("Rent", 25_000, { payMyself: true, next: "2026-12-20" });
    await add("Music", 119, { paidWith: "Visa card" });
    await add("Tea", 50, { howOften: "1 week", next: "2026-12-24", note: "Two boxes" });
    await add("Car insurance", 9600, { howOften: "1 year", next: "2027-03-14" });
  });
  it("lists every payment ahead", async () => {
    const r = await run("bills.upcoming.v1", { days: 7 });
    expect(r.payments.map((p) => [p.name, p.when])).toEqual([["Rent", "was due 20 Dec"], ["Tea", "today"], ["Music", "in 3 days, 27 Dec"], ["Tea", "in 7 days, 31 Dec"]]);
    expect(r).toMatchObject({ total: 25_219, until: "2026-12-31", summary: "₹25,219 still to come in December.", currency: "INR" });
  });
  it("lists the bills with what they cost", async () => {
    expect(await list()).toMatchObject({ summary: "₹25,219 still to come in December. On average ₹26,136 a month, ₹3,13,628 a year.", perYear: 313_628, currency: { code: "INR", decided: true } });
    expect((await run("bills.year.v1", {})).months).toHaveLength(12);
  });
  it("changes the currency without touching the numbers", async () => {
    await run("bills.currency.set.v1", { currency: "kwd" });
    expect((await list()).bills.find((b) => b.name === "Music")?.amount).toBe(119);
    await add("Half", 0.125);
    await run("bills.currency.set.v1", { currency: "JPY" });
    expect((await list()).bills.find((b) => b.name === "Half")?.amount).toBe(0.125);
  });
  it("draws a widget without amounts or names in its glance, and says so when there is nothing", async () => {
    const w = await run("bills.widget.upcoming.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "list", unit: "bills", footer: { text: expect.stringMatching(/still to come in December$/) }, glance: { text: "1 to pay" }, items: [{ title: "Rent", subtitle: "Overdue 4 days · ₹25,000", action: { id: "bills.paid.v1" } }, { title: "Tea" }, { title: "Music" }, { title: "Car insurance" }] });
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
    const empty = await createTestHost({ manifest }).run(worker, "bills.widget.upcoming.v1", {});
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty).toMatchObject({ kind: "empty", empty: { text: "No bills yet. Open Bills to add the first one." } });
  });
  it("marks nothing twice, and Undo takes back its own payment and no other", async () => {
    host.clock.set(new Date(2026, 10, 1, 10));
    const { bill } = await add("Garage", 2_500, { next: "2026-11-05", payMyself: true });
    host.clock.set(new Date(2026, 11, 24, 10));
    const oldest = async () => (await run("bills.widget.upcoming.v1", {})).items?.find((r) => r.id === bill.id)?.action;
    const press = async (a: { id: string; input?: unknown } | undefined) => run((a?.id ?? "") as "bills.paid.v1", a?.input as Actions["bills.paid.v1"]["input"]);
    const at = (a: { input?: unknown } | undefined) => (a?.input as { date?: string } | undefined)?.date;
    const waits = async () => (await list()).bills.find((b) => b.id === bill.id)?.waiting;
    expect(await waits()).toBe(2);
    const nov = await oldest(), first = await press(nov), dec = await oldest(), second = await press(dec);
    expect([at(nov), at(dec), await waits()]).toEqual(["2026-11-05", "2026-12-05", 0]);
    // The first card once more: it was marked already, so there is nothing to take back.
    expect((await press(nov)).undo).toBeNull();
    await undo(first.undo);
    expect(await oldest()).toMatchObject({ input: { date: "2026-11-05" } });
    await undo(second.undo);
    expect(await waits()).toBe(2);
  });
  it("marks one payment from the widget, and Undo takes back that one", async () => {
    const press = (a: { id: string; input?: unknown } | undefined) => host.run(worker, a?.id ?? "", a?.input);
    const first = async () => (await run("bills.widget.upcoming.v1", {})).items?.find((i) => i.title === "Water");
    await add("Water", 300, { next: "2026-12-12", howOften: "1 week", payMyself: true });
    host.clock.advance(14 * 86_400_000);
    const before = await run("bills.widget.upcoming.v1", {}), water = await first();
    expect(water).toMatchObject({ title: "Water", action: { label: "Mark the oldest as paid", icon: "check", done: "Marked the oldest one as paid" } });
    const waiting = async () => (await list()).bills.find((b) => b.name === "Water")?.waiting ?? 0, n = await waiting();
    expect(n).toBeGreaterThan(1);
    await press(water?.action);
    expect(await waiting()).toBe(n - 1);
    await press(water?.action?.undo);
    expect(await run("bills.widget.upcoming.v1", {})).toEqual(before);
    expect(JSON.stringify([water?.action?.done, water?.action?.label])).not.toContain("Water");
  });

  it("finds a bill for the launcher's search, and Return opens it", async () => {
    expect(launcherSearchOf(manifest)?.action).toBe("bills.launcher.find.v1");
    const s = await run("bills.launcher.find.v1", { query: "x" }), items: LauncherItem[] = "items" in s ? s.items : [];
    expect(checkLauncherScreen(s)).toBeNull();
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.actions?.[0]).toMatchObject({ do: "open", params: { bill: i.id } });
  });
  it("answers the launcher with a screen whose actions are its own", async () => {
    const s = await run("bills.launcher.upcoming.v1", {});
    expect(checkLauncherScreen(s)).toBeNull();
    const sections = (s as { sections: { title: string; items: LauncherItem[] }[] }).sections;
    expect(sections.map((x) => x.title)).toEqual(["To pay", "Next 7 days", "Next month and after"]);
    for (const a of sections.flatMap((x) => x.items).flatMap((i): LauncherAction[] => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    expect(sections[0]?.items[0]?.actions?.[0]).toMatchObject({ do: "run", action: "bills.paid.v1" });
    expect(checkLauncherScreen(await createTestHost({ manifest }).run(worker, "bills.launcher.upcoming.v1", {}))).toBeNull();
  });
});

describe("bills.linked.items.v1", () => {
  const ask = (input: Actions["bills.linked.items.v1"]["input"], actor: { kind: string; appId?: string }) => worker["bills.linked.items.v1"](input, { ...host.ctx, actor, task: undefined } as never);
  const PERSON = { kind: "app", appId: "dev.mini.platform" };
  it("names bills by their key or by words, with when and never how much", async () => {
    const { bill } = await add("Rent", 25000);
    await add("Music", 119);
    const row = { key: `mine:${bill.id}`, title: "Rent", kind: "Bill", detail: "Next payment in 3 days, 27 Dec", state: { label: "Soon", tone: "progress" }, facts: [{ label: "How often", value: "Every month" }] };
    expect(await ask({ keys: [`mine:${bill.id}`, bill.id, "mine:gone"] }, PERSON)).toEqual({ items: [row] });
    expect(await ask({ query: "rent" }, { kind: "agent" })).toEqual({ items: [row] });
    await run("bills.delete.v1", { id: bill.id });
    expect(await ask({ keys: [`mine:${bill.id}`] }, PERSON)).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "rent" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

it("offers the bills to come to other apps with the fields it declares, and no note or card", async () => {
  await add("Rent", 900, { note: "ask Sam", paidWith: "HDFC" });
  const { rows } = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "upcoming" });
  expect(rows[0]).toEqual({ name: "Rent", date: "2026-12-27", amount: 900, currency: "INR", estimated: false, waiting: false });
  expect(Object.keys(rows[0]!)).toEqual(manifest.sharedData[0]!.fields.map((f) => f.id));
});
