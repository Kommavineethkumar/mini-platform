// The actions about one client, on the real worker: what they answer, what they refuse, and what a change of kept details touches.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
});
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
async function refusal<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<string> {
  const before = JSON.stringify([...host.kv]), message = await host.run(worker, action, input).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
}
const undo = (d: { undo: { input: { change: string } } | null }) => run("invoices.undo.v1", d.undo?.input ?? { change: "" });
const LINE = [{ what: "Work", price: 100 }];
const create = async (client: string, more: Actions["invoices.create.v1"]["input"] = {}) => (await run("invoices.create.v1", { client, lines: LINE, ...more })).invoice;
const sent = async (client: string, date: string, more: Actions["invoices.create.v1"]["input"] = {}) => { const o = await create(client, { date, ...more }); return (await run("invoices.sent.v1", { id: o.id, date })).invoice; };
const get = (client: string, more: Partial<Actions["invoices.client.get.v1"]["input"]> = {}) => run("invoices.client.get.v1", { client, ...more });
const invoiceKeys = (): string => JSON.stringify([...host.kv].filter(([k]) => k.startsWith("inv:") || k.startsWith("year:")));

describe("everything about one client", () => {
  it("says what is owed, how they pay, and what waits first, and takes in another spelling", async () => {
    for (const [date, on] of [["2026-01-01", "2026-01-19"], ["2026-02-01", "2026-02-17"], ["2026-03-01", "2026-03-20"]] as const) { const o = await sent("Lindgren", date); await run("invoices.paid.v1", { id: o.id, date: on }); }
    await sent("LINDGREN", "2026-11-01"); await sent("Lindgren", "2026-12-18", { currency: "USD" }); await create("Lindgren"); await sent("Tern", "2026-12-01");
    await run("invoices.quote.create.v1", { client: "Lindgren", lines: LINE });
    await run("invoices.repeat.save.v1", { client: "Lindgren", lines: LINE, unit: "month", first: "2027-01-01" });
    const c = await get("lindgren");
    expect(c.owed).toEqual([{ currency: "EUR", total: 100, count: 1, overdue: 100, overdueCount: 1 }, { currency: "USD", total: 100, count: 1, overdue: 0, overdueCount: 0 }]);
    expect(c.pays).toEqual({ daysAfterDue: 4, invoices: 3, words: "Usually pays 4 days late." });
    expect(c.invoices.map((i) => i.state)).toEqual(["overdue", "waiting", "draft", "paid", "paid", "paid"]);
    expect([c.count, c.quotes.length, c.repeats[0]?.when, c.repeats[0]?.next, c.statement]).toEqual([6, 1, "Monthly on the 1st", "2027-01-01", undefined]);
    expect((await get("Lindgren", { limit: 2 })).more).toBe(4);
  });
  it("ends its statement in what the list says is still to be paid", async () => {
    const a = await sent("Lindgren", "2025-12-01"); await sent("Lindgren", "2026-12-01"); await run("invoices.paid.v1", { id: a.id, amount: 30, date: "2026-02-01" });
    const gone = await sent("Lindgren", "2026-12-02"); await run("invoices.cancel.v1", { id: gone.id });
    const { statement: s, owed } = await get("Lindgren", { period: "this-year" }), { waiting } = await run("invoices.list.v1", {});
    expect([s?.before, s?.invoiced, s?.paid, s?.balance, s?.overdue]).toEqual([100, 100, 30, 170, waiting[0]?.overdue]);
    expect([s?.balance, owed[0]?.total]).toEqual([waiting[0]?.total, waiting[0]?.total]);
    expect(s?.text).toContain("Payment for 2026-001");
    expect((await get("Lindgren", { to: "2025-12-31" })).statement).toMatchObject({ from: "2025-12-01", balance: 100, overdue: null });
  });
  it("follows a corrected copy: the payment moves and only one of the two counts", async () => {
    const a = await sent("Lindgren", "2026-12-01"); await run("invoices.paid.v1", { id: a.id, amount: 40 });
    const { invoice } = await run("invoices.copy.v1", { id: a.id, corrected: true }); await run("invoices.sent.v1", { id: invoice.id });
    const c = await get("Lindgren", { period: "all" });
    expect([c.statement?.entries.length, c.statement?.balance, c.owed[0]?.total]).toEqual([2, 60, 60]);
  });
  it("refuses what it cannot tell, in words that help", async () => {
    await sent("Acorn North", "2026-12-01"); await sent("Acorn South", "2026-12-01");
    expect(await refusal("invoices.client.get.v1", { client: "acorn" })).toMatch(/^Several clients fit “acorn”/);
    expect(await refusal("invoices.client.get.v1", { client: "Tern" })).toBe("No client is called Tern.");
    expect(await refusal("invoices.client.get.v1", { client: " " })).toBe("Say which client: give their name.");
    expect((await get("north")).name).toBe("Acorn North");
    expect(await refusal("invoices.client.get.v1", { client: "north", from: "2026-12-02", to: "2026-12-01" })).toContain("after the last one");
    expect(await refusal("invoices.client.get.v1", { client: "north", to: "2027-01-01" })).toContain("ends today");
    expect(await refusal("invoices.client.get.v1", { client: "north", period: "all", currency: "USD" })).toContain("There is EUR.");
    expect(await refusal("invoices.client.get.v1", { client: "north", period: "week" as never })).toContain("last-3-months");
  });
  it("still knows one who is no longer kept, with the details of the last invoice", async () => {
    await sent("Lindgren", "2026-12-01", { clientAddress: "1 Old Road" });
    await run("invoices.client.forget.v1", { client: "Lindgren" });
    expect(await get("Lindgren")).toMatchObject({ kept: false, address: "1 Old Road", count: 1 });
    const saved = await run("invoices.client.save.v1", { client: "Lindgren", taxNumber: "SE1" });
    expect(saved.client).toMatchObject({ address: "1 Old Road", taxNumber: "SE1", currency: "EUR" });
    expect((await get("Lindgren")).kept).toBe(true);
    await undo(saved);
    expect((await get("Lindgren")).kept).toBe(false);
  });
});

describe("a client's kept details", () => {
  it("change for the next invoices and touch none that is there, and can be taken back", async () => {
    await sent("Lindgren", "2026-12-01", { clientAddress: "1 Old Road" }); await create("Lindgren");
    const before = invoiceKeys(), saved = await run("invoices.client.save.v1", { client: "lindgren", name: "Lindgren Studio", address: "2 New Road" });
    expect(invoiceKeys()).toBe(before);
    expect(await get("Lindgren Studio")).toMatchObject({ name: "Lindgren Studio", address: "2 New Road", before: ["Lindgren"], count: 2 });
    expect((await get("Lindgren")).name).toBe("Lindgren Studio");
    await undo(saved);
    expect(await get("Lindgren")).toMatchObject({ name: "Lindgren", address: "1 Old Road", before: [], count: 2 });
    expect(await refusal("invoices.client.get.v1", { client: "Lindgren Studio" })).toBe("No client is called Lindgren Studio.");
  });
  it("fill in the next invoice, even when the earlier name is typed", async () => {
    await sent("Lindgren", "2026-12-01"); await run("invoices.client.save.v1", { client: "Lindgren", name: "Lindgren Studio", address: "2 New Road" });
    const added = await run("invoices.create.v1", { client: "Lindgren", lines: LINE });
    expect(added.invoice).toMatchObject({ client: "Lindgren Studio", clientAddress: "2 New Road" });
    await undo(added);
    expect((await get("Lindgren Studio")).kept).toBe(true);
    expect((await run("invoices.setup.v1", {})).clients).toEqual([expect.objectContaining({ name: "Lindgren Studio", before: ["Lindgren"] })]);
  });
  it("stay when an older draft is changed that still says what was before", async () => {
    const draft = await create("Lindgren", { clientAddress: "1 Old Road" });
    await run("invoices.client.save.v1", { client: "Lindgren", address: "2 New Road" });
    await run("invoices.update.v1", { id: draft.id, set: { note: "Thanks" } });
    expect((await get("Lindgren")).address).toBe("2 New Road");
    await run("invoices.update.v1", { id: draft.id, set: { clientAddress: "3 Next Road" } });
    expect((await get("Lindgren")).address).toBe("3 Next Road");
  });
  it("go along to invoices that repeat, and back", async () => {
    await run("invoices.repeat.save.v1", { client: "Lindgren", clientAddress: "1 Old Road", lines: LINE, unit: "month", first: "2027-01-01" });
    const saved = await run("invoices.client.save.v1", { client: "Lindgren", name: "Studio", address: "2 New Road" }), its = async () => { const [r] = (await run("invoices.repeat.list.v1", {})).repeats; return [r?.client, r?.clientAddress]; };
    expect(await its()).toEqual(["Studio", "2 New Road"]);
    await undo(saved);
    expect(await its()).toEqual(["Lindgren", "1 Old Road"]);
  });
  it("are refused when they are empty, another client's, or nobody's, and say when nothing changes", async () => {
    await create("Lindgren"); await create("Tern");
    expect(await refusal("invoices.client.save.v1", { client: "Lindgren" })).toContain("Give what to change");
    expect(await refusal("invoices.client.save.v1", { client: "Lindgren", name: "  " })).toBe("Type the client's name.");
    expect(await refusal("invoices.client.save.v1", { client: "Lindgren", name: "TERN" })).toBe("Tern is another client. Type another name.");
    expect(await refusal("invoices.client.save.v1", { client: "Nobody", name: "X" })).toBe("No client is called Nobody.");
    expect(await run("invoices.client.save.v1", { client: "Lindgren", name: "Lindgren" })).toMatchObject({ already: true, undo: null });
  });
  it("are not taken back once they were changed again", async () => {
    await create("Lindgren");
    const first = await run("invoices.client.save.v1", { client: "Lindgren", address: "1" }), second = await run("invoices.client.save.v1", { client: "Lindgren", address: "2" });
    expect(await refusal("invoices.undo.v1", first.undo?.input ?? {})).toContain("changed since");
    await undo(second); await undo(first);
    expect((await get("Lindgren")).address).toBe("");
  });
});

describe("finding the invoices of a client who is called something else now", () => {
  const ids = async (query: string): Promise<string[]> => (await run("invoices.list.v1", { query })).invoices.map((i) => i.number).sort();
  const onScreen = async (query: string): Promise<string> => JSON.stringify(await run("invoices.launcher.find.v1", { query }));
  it("goes by either name, in the list and on the find screen", async () => {
    await sent("Lindgren", "2026-12-01"); await run("invoices.client.save.v1", { client: "Lindgren", name: "Harbour Studio" }); await create("Harbour Studio"); await create("Tern");
    for (const q of ["harbour", "Lindgren", "studio 2026"]) {
      expect(await ids(q), q).toEqual(["2026-001", "2026-002"]);
      const screen = await onScreen(q);
      expect(["2026-001", "2026-002", "2026-003"].map((n) => screen.includes(n)), q).toEqual([true, true, false]);
    }
    expect(await ids("harbour 001")).toEqual(["2026-001"]);
    expect(await ids("tern")).toEqual(["2026-003"]);
  });
});

describe("undo of an invoice for a client who was removed", () => {
  const kept = async () => (await run("invoices.setup.v1", {})).clients.map((c) => [c.name, c.address]);
  it("takes them off the list again, though an earlier invoice is for them", async () => {
    await sent("Lindgren", "2026-12-01", { clientAddress: "1 Old Road" }); await run("invoices.client.forget.v1", { client: "Lindgren" });
    const added = await run("invoices.create.v1", { client: "Lindgren", clientAddress: "2 New Road", lines: LINE });
    expect(await kept()).toEqual([["Lindgren", "2 New Road"]]);
    await undo(added);
    expect(await kept()).toEqual([]);
  });
  it("leaves them where a later invoice is for them, or their details were changed since", async () => {
    await sent("Lindgren", "2026-12-01"); await run("invoices.client.forget.v1", { client: "Lindgren" });
    const added = await run("invoices.create.v1", { client: "Lindgren", clientAddress: "2 New Road", lines: LINE }), later = await run("invoices.create.v1", { client: "Lindgren", clientAddress: "2 New Road", lines: LINE, note: "Later" });
    await undo(added);
    expect(await kept()).toEqual([["Lindgren", "2 New Road"]]);
    await undo(later); await run("invoices.client.forget.v1", { client: "Lindgren" });
    const again = await run("invoices.create.v1", { client: "Lindgren", clientAddress: "2 New Road", lines: LINE });
    await run("invoices.client.save.v1", { client: "Lindgren", address: "3 Typed Road" });
    await undo(again);
    expect(await kept()).toEqual([["Lindgren", "3 Typed Road"]]);
  });
});
