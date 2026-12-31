import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
let host: TestHost, restore: () => void;
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
});
afterEach(() => restore());
const day = (y: number, m: number, d: number): void => host.clock.set(new Date(y, m - 1, d, 9));

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
async function refusal<K extends keyof Actions & string>(action: K, input: unknown): Promise<string> {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
}
type Save = Actions["invoices.repeat.save.v1"]["input"];
const LINES = [{ what: "Rent for {month} {year}", price: 900 }];
const save = (more: Save = {}) => run("invoices.repeat.save.v1", { client: "Tern Films", lines: LINES, first: "2027-01-01", ...more });
const make = (input: Actions["invoices.repeat.make.v1"]["input"] = {}) => run("invoices.repeat.make.v1", input);
const list = () => run("invoices.repeat.list.v1", {});
const only = async () => { const [r] = (await list()).repeats; if (!r) throw new Error("none"); return r; };
const invoices = async (): Promise<string[]> => (await run("invoices.list.v1", { limit: 500 })).invoices.map((i) => `${i.date} ${i.state}`).sort();
const undo = (d: { undo: { input: { change: string } } | null }) => run("invoices.undo.v1", d.undo?.input ?? { change: "" });

const clients = async (): Promise<string[]> => (await run("invoices.setup.v1", {})).clients.map((c) => c.name).sort();

describe("who is kept as a client after an undo", () => {
  it("keeps one who is still on a repeating invoice", async () => {
    await save();
    await undo(await run("invoices.create.v1", { client: "Tern Films", lines: LINES }));
    await undo(await run("invoices.quote.create.v1", { client: "Tern Films", lines: LINES }));
    expect(await clients()).toEqual(["Tern Films"]);
    day(2027, 1, 1);
    await undo(await make());
    expect(await clients()).toEqual(["Tern Films"]);
  });
  it("keeps one who is still on a quote, and lets go of one who is on nothing", async () => {
    const quote = await run("invoices.quote.create.v1", { client: "Lindgren", lines: LINES });
    await undo(await save({ client: "Lindgren" }));
    expect(await clients()).toEqual(["Lindgren"]);
    await undo(quote);
    expect(await clients()).toEqual([]);
  });
  it("keeps one who was known before, with their address, and lets go of one an edit brought", async () => {
    const first = (await run("invoices.create.v1", { client: "Tern Films", clientAddress: "1 Quay", lines: LINES })).invoice;
    await run("invoices.delete.v1", { id: first.id });
    await undo(await run("invoices.create.v1", { client: "Tern Films", lines: LINES }));
    await undo(await save());
    expect((await run("invoices.setup.v1", {})).clients).toMatchObject([{ name: "Tern Films", address: "1 Quay" }]);
    const { invoice } = await run("invoices.create.v1", { client: "Tern Films", lines: LINES });
    await undo(await run("invoices.update.v1", { id: invoice.id, set: { client: "Tern Filsm" } }));
    expect(await clients()).toEqual(["Tern Films"]);
  });
});

describe("making drafts", () => {
  it("makes a draft on its date, with the next number and the words filled in, and never marks it as sent", async () => {
    const r = await save({ dueDays: 7 });
    expect(r).toMatchObject({ message: "The invoice for Tern Films repeats now.", detail: "The next one is 1 Jan 2027.", made: [], repeat: { when: "Monthly on the 1st", next: "2027-01-01", state: "active", total: 900, says: ["Rent for January 2027"] } });
    expect(await make()).toMatchObject({ message: "No draft is due.", made: [], undo: null });
    day(2027, 1, 1);
    const m = await make();
    expect(m).toMatchObject({ message: "Made 2027-001 for Tern Films as a draft.", detail: "Check them, then send them yourself.", made: [{ date: "2027-01-01" }] });
    const inv = await run("invoices.get.v1", { id: m.made[0]?.id ?? "" });
    expect(inv).toMatchObject({ state: "draft", due: "2027-01-08", lines: [{ what: "Rent for January 2027" }], repeat: { id: r.repeat.id, on: "2027-01-01" } });
    expect(inv).not.toHaveProperty("sentOn");
    expect(await list()).toMatchObject({ toCheck: [{ number: "2027-001" }], repeats: [{ next: "2027-02-01", count: 1, made: [{ number: "2027-001", on: "2027-01-01", state: "draft" }] }] });
    expect((await run("invoices.create.v1", { client: "B", lines: LINES })).invoice.number).toBe("2027-002");
  });
  it("makes what is due at once when it is set up, and takes both back together", async () => {
    const r = await save({ first: "2026-12-20" });
    expect(r).toMatchObject({ detail: "Made 2026-001 as a draft. The next one is 20 Jan 2027.", made: [{ number: "2026-001" }] });
    await undo(r);
    expect(await invoices()).toEqual([]);
    expect((await list()).repeats).toEqual([]);
    expect((await run("invoices.setup.v1", {})).clients).toEqual([]);
  });
  it("numbers a draft of the year that ended in that year, though it is made in January", async () => {
    await run("invoices.create.v1", { client: "Ada", lines: LINES });
    await save({ first: "2026-12-31" });
    day(2027, 1, 31);
    expect((await make()).made.map((m) => [m.date, m.number])).toEqual([["2026-12-31", "2026-002"], ["2027-01-31", "2027-001"]]);
    // The new year counts already: one of the old year goes on there all the same.
    expect((await save({ client: "Bo", first: "2026-12-30", endAfter: 1 })).made.map((m) => m.number)).toEqual(["2026-003"]);
    expect((await run("invoices.create.v1", { client: "Ada", lines: LINES })).invoice.number).toBe("2027-002");
  });
  it("offers nothing to take back when the missed dates were made from another window meanwhile", async () => {
    const r = await save({ unit: "week" });
    day(2027, 3, 20);
    const id = r.repeat.id, [first, second] = [await make({ id, missed: "all" }), await make({ id, missed: "all" })];
    expect(first.made.length).toBe(12);
    expect(second).toMatchObject({ message: "No draft is due.", made: [], undo: null });
  });
  it("makes one for each date that was missed, and asks above a sensible number", async () => {
    await save({ unit: "week", first: "2027-01-04" });
    day(2027, 1, 26);
    expect(await make()).toMatchObject({ message: "Made 4 drafts from repeating invoices.", ask: [] });
    expect(await invoices()).toEqual(["2027-01-04 draft", "2027-01-11 draft", "2027-01-18 draft", "2027-01-25 draft"]);
    day(2027, 4, 1);
    const asked = await make(), id = asked.ask[0]?.id ?? "";
    expect(asked).toMatchObject({ made: [], undo: null, ask: [{ client: "Tern Films", count: 9, from: "2027-02-01", to: "2027-03-29" }], message: "9 dates of Tern Films went by. Ask which to make: all, only the latest, or none." });
    expect((await only()).missed).toBe(9);
    const latest = await make({ id, missed: "latest" });
    expect(latest).toMatchObject({ made: [{ date: "2027-03-29" }], detail: "Left out 8 dates before it. The next one is 5 Apr." });
    await undo(latest);
    const none = await make({ id, missed: "none" });
    expect(none).toMatchObject({ made: [], message: "Left out the missed dates.", detail: "The next one is 5 Apr." });
    await undo(none);
    expect((await make({ client: "tern", missed: "all" })).made).toHaveLength(9);
    expect(await invoices()).toHaveLength(13);
    expect(new Set((await run("invoices.list.v1", { limit: 100 })).invoices.map((i) => i.number)).size).toBe(13);
  });
  it("goes on over many steps when a year of weeks is asked for", async () => {
    await save({ unit: "week", first: "2027-01-04" });
    day(2028, 1, 1);
    const m = await make({ client: "Tern Films", missed: "all" });
    expect(m).toMatchObject({ undo: null, message: "Made 52 drafts from repeating invoices." });
    expect(new Set(await invoices()).size).toBe(52);
  });
  it("makes no twin when two windows ask at the same moment", async () => {
    await save({ unit: "week", first: "2027-01-04" });
    day(2027, 1, 20);
    const all = await Promise.all([1, 2, 3].map(() => host.run<Actions["invoices.repeat.make.v1"]["output"]>(worker, "invoices.repeat.make.v1", {})));
    expect(all.flatMap((m) => m.made)).toHaveLength(3);
    expect(await invoices()).toEqual(["2027-01-04 draft", "2027-01-11 draft", "2027-01-18 draft"]);
  });
  it("does not bring a deleted draft back, also after the clock was set back or the draft was taken back", async () => {
    await save();
    day(2027, 2, 2);
    const m = await make();
    await run("invoices.delete.v1", { id: m.made[0]?.id ?? "" });
    expect((await make()).made).toEqual([]);
    day(2026, 12, 25);
    expect((await make()).made).toEqual([]);
    day(2027, 2, 3);
    expect((await make()).made).toEqual([]);
    expect(await only()).toMatchObject({ next: "2027-03-01", count: 2, made: [{ on: "2027-02-01" }] });
    day(2027, 3, 1);
    const again = await make();
    expect(await undo(again)).toEqual({ message: "Undone. That date is not made again." });
    expect((await make()).made).toEqual([]);
  });
  it("leaves one it cannot read as it is, says so and goes on with the others", async () => {
    await save();
    const odd = { v: 2, id: "r_odd", rule: "FREQ=MONTHLY" };
    host.kv.set("repeat:r_odd", odd);
    day(2027, 1, 1);
    expect((await make()).made).toHaveLength(1);
    expect(await list()).toMatchObject({ unread: 1, repeats: [{ client: "Tern Films" }] });
    expect(host.kv.get("repeat:r_odd")).toEqual(odd);
    const { id } = await only(), kept = host.kv.get(`repeat:${id}`) as object;
    host.kv.set(`repeat:${id}`, { ...kept, colour: "green" });
    await run("invoices.repeat.step.v1", { id, do: "pause" });
    expect(host.kv.get(`repeat:${id}`)).toMatchObject({ colour: "green", paused: true });
  });
});

describe("from an invoice", () => {
  it("starts one step after it, keeps its days to pay in and lets the month it names follow", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern Films", date: "2026-12-31", due: "2027-01-10", lines: [{ what: "Rent December 2026", price: 900 }], taxes: [{ name: "VAT", rate: 25 }], note: "Order 7" });
    const { repeat } = await run("invoices.repeat.save.v1", { invoice: invoice.number });
    expect(repeat).toMatchObject({ next: "2027-01-31", coming: ["2027-01-31", "2027-02-28", "2027-03-31"], when: "Monthly on the last day", dueDays: 10, total: 1125, note: "Order 7", lines: [{ what: "Rent {month} {year}" }], says: ["Rent January 2027"] });
    expect((await run("invoices.repeat.save.v1", { invoice: invoice.id, followMonth: false, unit: "quarter" })).repeat).toMatchObject({ next: "2027-03-31", says: ["Rent December 2026"] });
  });
  it("never starts in the past, and reads work of the month before", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern Films", date: "2026-08-05", lines: [{ what: "Hours in July", price: 90 }] });
    expect((await run("invoices.repeat.save.v1", { invoice: invoice.id })).repeat).toMatchObject({ next: "2027-01-05", period: "before", says: ["Hours in December"] });
  });
  it("uses an edited draft for the ones that follow", async () => {
    await save(); day(2027, 1, 1);
    const [made] = (await make()).made, id = made?.id ?? "", { id: repeat } = await only();
    await run("invoices.update.v1", { id, set: { lines: [{ what: "Rent for January 2027", price: 950 }] } });
    expect(await only()).toMatchObject({ total: 900 });
    const r = await run("invoices.repeat.save.v1", { id: repeat, invoice: id });
    expect(r.repeat).toMatchObject({ total: 950, says: ["Rent for February 2027"], next: "2027-02-01" });
    await undo(r);
    expect(await only()).toMatchObject({ total: 900 });
  });
});

describe("changing one", () => {
  it("pauses, and resumes from the next date without the ones in between", async () => {
    await save();
    const p = await run("invoices.repeat.step.v1", { client: "Tern Films", do: "pause" });
    expect(p.repeat.state).toBe("paused");
    day(2027, 3, 15);
    expect((await make()).made).toEqual([]);
    expect(await run("invoices.repeat.step.v1", { client: "Tern Films", do: "resume" })).toMatchObject({ repeat: { state: "active", next: "2027-04-01" }, detail: "The next one is 1 Apr. Dates in between are not made." });
    expect(await refusal("invoices.repeat.step.v1", { client: "Tern Films", do: "resume" })).toBe("The invoice for Tern Films repeats already.");
    expect((await make()).made).toEqual([]);
  });
  it("skips, makes the next one early, ends, starts again and deletes, each with a way back", async () => {
    await save();
    const { id } = await only(), next = async () => { const r = await only(); return `${r.state} ${r.next}`; };
    const s = await run("invoices.repeat.step.v1", { id, do: "skip" });
    expect(s).toMatchObject({ message: "Skipped 1 Jan 2027 for Tern Films.", detail: "The next one is 1 Feb 2027." });
    await undo(s); expect(await next()).toBe("active 2027-01-01");
    const early = await make({ id, next: true });
    expect(early).toMatchObject({ message: "Made 2026-001 for Tern Films as a draft.", detail: "Dated 1 January 2027. The next one is 1 Feb 2027." });
    day(2027, 1, 1); expect((await make()).made).toEqual([]);
    await undo(early); expect(await next()).toBe("active 2027-01-01"); expect(await invoices()).toEqual([]);
    const e = await run("invoices.repeat.step.v1", { id, do: "end" });
    expect((await make()).made).toEqual([]);
    expect(await refusal("invoices.repeat.make.v1", { id, next: true })).toContain("It has ended");
    await undo(e); await run("invoices.repeat.step.v1", { id, do: "end" });
    day(2027, 2, 10); await run("invoices.repeat.step.v1", { id, do: "resume" });
    expect(await next()).toBe("active 2027-03-01");
    const d = await run("invoices.repeat.delete.v1", { id });
    expect((await list()).repeats).toEqual([]);
    await undo(d); expect(await next()).toBe("active 2027-03-01");
  });
  it("refuses to take back a change that another one came after", async () => {
    await save();
    const { id } = await only(), s = await run("invoices.repeat.step.v1", { id, do: "skip" });
    await run("invoices.repeat.step.v1", { id, do: "pause" });
    expect(await refusal("invoices.undo.v1", s.undo?.input)).toBe("The repeating invoice was changed since, so this can no longer be taken back.");
  });
  it("changes what follows, and leaves what was made", async () => {
    await save({ first: "2026-12-20" });
    const { id } = await only();
    expect((await run("invoices.repeat.save.v1", { id, unit: "week", every: 2, first: "2027-01-04", lines: [{ what: "Lesson", price: 50 }] })).repeat).toMatchObject({ when: "Every 2 weeks on Monday", coming: ["2027-01-04", "2027-01-18", "2027-02-01"], total: 50, count: 1, made: [{ total: 900 }] });
    expect((await run("invoices.repeat.save.v1", { id, note: "Hello" })).repeat).toMatchObject({ next: "2027-01-04", note: "Hello", total: 50 });
    expect((await run("invoices.repeat.save.v1", { id, every: 3 })).repeat).toMatchObject({ coming: ["2027-01-04", "2027-01-25", "2027-02-15"] });
  });
  it("keeps the 31st when something else is changed in February", async () => {
    await save({ first: "2027-01-31" }); day(2027, 1, 31); await make();
    const { id } = await only();
    expect((await run("invoices.repeat.save.v1", { id, first: "2027-02-28", dueDays: 5 })).repeat.coming).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
    expect((await run("invoices.repeat.save.v1", { id, every: 2 })).repeat.coming).toEqual(["2027-02-28", "2027-04-30", "2027-06-30"]);
  });
  it("goes on from today when one that ended by itself gets a later end", async () => {
    await save({ endAfter: 1 }); day(2027, 1, 1); await make();
    const { id } = await only();
    expect(await only()).toMatchObject({ state: "ended", next: null, ends: "1 invoice in all" });
    day(2027, 5, 10);
    expect(await refusal("invoices.repeat.save.v1", { id, endAfter: 1 })).toBe("It made 1 draft already. Give a higher number, or end it.");
    expect((await run("invoices.repeat.save.v1", { id, endAfter: null })).repeat).toMatchObject({ state: "active", next: "2027-06-01" });
  });
  it.each([
    [{ every: 13 }, "every must be a whole number from 1 to 12."],
    [{ unit: "day" }, "unit must be one of week, month, quarter, year."],
    [{ first: "2027-02-30" }, "first must be a real day written like 2026-12-03."],
    [{ first: "2026-01-01" }, "It would make 12 drafts at once. Choose a later first date."],
    [{ endOn: "2027-02-01", endAfter: 2 }, "End it on a day or after a number of invoices, not both."],
    [{ endOn: "2026-12-31" }, "It would end before its next date. Choose a later day."],
    [{ lastDay: true }, "lastDay is for a date at the end of a month. 1 January 2027 is not."],
    [{ client: "" }, "Say who the invoice is for first."],
    [{ lines: [] }, "Add a line with what the invoice is for first."],
    [{ lines: [{ what: "a", price: "lots" }] }, "Line 1, price: Type the amount as a number, like 12.50."],
    [{ dueDays: 400 }, "dueDays must be a whole number from 0 to 365."],
    [{ id: "r_gone" }, "That repeating invoice is not here any more."],
    [{ invoice: "2020-001" }, "No invoice has the number 2020-001."],
  ])("refuses %j with a sentence", async (more, message) => { expect(await refusal("invoices.repeat.save.v1", { client: "Tern Films", lines: LINES, first: "2027-01-01", ...more })).toBe(message); });
  it("asks which one when a client has two", async () => {
    await save(); await save({ unit: "year" });
    expect(await refusal("invoices.repeat.step.v1", { client: "Tern", do: "pause" })).toContain("Several repeat for “Tern”.");
    expect(await refusal("invoices.repeat.step.v1", { do: "pause" })).toBe("Say which repeating invoice: give its id or the client's name.");
  });
  it("does not take one that is due another way for the same", async () => {
    const ask = (more: object) => worker["invoices.repeat.save.v1"]({ client: "Tern Films", lines: LINES, first: "2027-01-20", ...more }, host.ctxFor(AGENT)) as Promise<{ already?: boolean; repeat: { dueDays: number } }>;
    await ask({ dueDays: 14 });
    expect((await ask({ dueDays: 30 })).already).toBeUndefined();
    expect((await ask({ dueEndOfNextMonth: true })).already).toBeUndefined();
    expect((await ask({ dueDays: 30 })).already).toBe(true); expect((await ask({ dueEndOfNextMonth: true })).already).toBe(true);
  });
  it("does not take one that was ended for one that repeats, and says when it is paused", async () => {
    const ask = () => worker["invoices.repeat.save.v1"]({ client: "Tern Films", lines: LINES, first: "2027-01-20" }, host.ctxFor(AGENT)) as Promise<{ already?: boolean; message: string; repeat: { id: string; state: string } }>;
    const { id } = (await ask()).repeat;
    await run("invoices.repeat.step.v1", { id, do: "pause" });
    expect(await ask()).toMatchObject({ already: true, message: "An invoice for Tern Films repeats like that already, but it is paused.", repeat: { id, state: "paused" } });
    await run("invoices.repeat.step.v1", { id, do: "end" });
    const again = await ask();
    expect(again.already).toBeUndefined(); expect(again.repeat.state).toBe("active");
  });
  it("sets the same one up once when an assistant asks twice", async () => {
    const ask = () => worker["invoices.repeat.save.v1"]({ client: "Tern Films", lines: LINES, first: "2026-12-20" }, host.ctxFor(AGENT)) as Promise<unknown>;
    await ask();
    expect(await ask()).toMatchObject({ already: true, undo: null, message: "An invoice for Tern Films repeats like that already." });
    expect(await invoices()).toHaveLength(1);
  });
});
