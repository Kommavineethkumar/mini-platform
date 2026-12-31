// @vitest-environment happy-dom
// "Open in Tables": what goes to the `open.table` intent, how Tables reads it, and what is said.
import { createTestHost } from "@mini/sdk/testing";
import { moneyIn } from "@mini/sdk/view-money";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readGiven } from "../../tables/src/made";
import { newTable } from "../../../ui/tables/src/file/made";
import { csvBytes } from "../../../ui/tables/src/file/write";
import manifest from "../manifest.json";
import type { BillOut } from "../src/outlook";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), send: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    handle: () => () => {}, app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle: () => {}, selectionFrom: () => () => {} },
    typed: () => ({ call }), call, request: () => Promise.resolve([]), settings: {}, cap: () => Promise.resolve(), updateSettings: async () => ({}), intents: { send: (ask: unknown) => shell.send(ask) },
    on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {},
  } };
});
import { App } from "../src/App";
import { type HandedTable, handedTable } from "../src/openInTables";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const run = (action: string, input: unknown) => host.run<{ bill: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No “${name}”`); await act(async () => { b.click(); }); await settle(); };
const add = (name: string, amount: number, x: Record<string, unknown> = {}) => run("bills.add.v1", { name, amount, howOften: "1 month", next: "2026-12-27", ...x });
const list = async () => (await host.run<{ bills: BillOut[] }>(worker, "bills.list.v1", {})).bills;
const told = () => [...document.querySelectorAll(".mini-toast")].map((t) => t.textContent).join(" ");
const mount = async () => { await act(async () => { render(<App />, root); }); await settle(); };
const COLUMNS = ["Name", "Amount", "How often", "Next payment", "Kind", "In a year", "Changes each time", "Paid with", "Note"];

beforeEach(async () => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.send = vi.fn(async () => ({ ok: true, handler: "dev.mini.tables", status: "opened" }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  await run("bills.currency.set.v1", { currency: "INR" });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("Open in Tables", () => {
  it("hands over the bills in use in the order of the list, says it is a copy, and changes nothing here", async () => {
    await add("Cloud storage", 99.5, { next: "2027-02-01", note: "=1+1", paidWith: "Card" });
    await add("Rent", 25000, { kind: "Home" });
    const { bill } = await add("Old gym", 500);
    await run("bills.cancel.v1", { id: bill.id });
    await mount();
    const before = JSON.stringify(await list());
    await press("More"); await press("Open in Tables");
    expect(shell.send.mock.lastCall?.[0]).toEqual({ intent: "open.table", data: { name: "Bills on 2026-12-24", columns: COLUMNS, rows: [
      ["Rent", "25000.00", "every month", "2026-12-27", "Home", "300000", "", "", ""],
      ["Cloud storage", "99.50", "every month", "2027-02-01", "Subscription", "1194", "", "Card", "=1+1"],
    ] } });
    expect(told()).toContain("Opened a copy of 2 bills in Tables");
    expect(told()).toContain("Bills that are over are not part of it.");
    expect(JSON.stringify(await list())).toBe(before);
  });
  it("is read by Tables with numbers and days, and words that start like a formula stay words", async () => {
    await add("+Phone", 12.5, { note: "@home" }); await add("Water", 1200, { note: "-SUM(A1)" });
    const given = readGiven(handedTable(await list(), moneyIn({ code: "INR", scale: 2 }, "en-IN"), "2026-12-24"), Date.now()), sheet = await (await newTable(given)).sheet(0);
    expect(["Amount", "In a year", "Next payment"].map((n) => sheet.columns.find((c) => c.name === n)?.kind)).toEqual(["number", "number", "date"]);
    expect(sheet.formulas).toBe(false);
    const csv = new TextDecoder().decode(csvBytes(sheet));
    for (const words of ["'+Phone", "'@home", "'-SUM(A1)"]) expect(csv).toContain(words);
  });
  it("is not offered without a bill in use", async () => {
    const { bill } = await add("Old gym", 500);
    await run("bills.cancel.v1", { id: bill.id });
    await mount();
    await press("More");
    expect([!!button("Export as CSV"), !!button("Open in Tables")]).toEqual([true, false]);
  });
  it("says to add Tables when it is not here, says when it failed, and leaves to Mini what Mini says", async () => {
    await add("Rent", 25000);
    await mount();
    const answered = async (answer: () => Promise<unknown>) => { shell.send = vi.fn(answer); await press("More"); await press("Open in Tables"); return told(); };
    expect(await answered(async () => ({ ok: false, handler: null, status: "cancelled" }))).toBe("");
    expect(await answered(async () => ({ ok: false, handler: null, status: "none" }))).toContain("Add Tables from the Library to open your bills as a table.");
    expect(await answered(async () => { throw new Error("gone"); })).toContain("Tables could not be opened. Try again.");
  });
  it("refuses in words what is too much to arrive", async () => {
    await add("Rent", 25000);
    const [bill] = await list(), many = Array.from({ length: 300 }, (_, i) => ({ ...bill as BillOut, id: `${i}`, note: "€".repeat(1000) })), money = moneyIn({ code: "INR", scale: 2 }, "en-IN");
    expect(handedTable(many, money, "2026-12-24")).toBeNull();
    expect((handedTable(many.slice(0, 200), money, "2026-12-24") as HandedTable).rows).toHaveLength(200);
    shell.call = async (action, input) => { const r = await host.run<object>(worker, action, input); return "bills" in r ? { ...r, bills: many } : r; };
    await mount();
    await press("More"); await press("Open in Tables");
    expect(told()).toContain("Export them as CSV, then open that file in Tables.");
    expect(shell.send).not.toHaveBeenCalled();
  });
});
