// @vitest-environment happy-dom
// "Open in Tables": what goes to the `open.table` intent from a month and from a search, how Tables reads it, and what is said.
import { moneyIn } from "@mini/sdk/view-money";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readGiven } from "../../tables/src/made";
import { csvBytes } from "../../../ui/tables/src/file/write";
import { newTable } from "../../../ui/tables/src/file/made";
import manifest from "../manifest.json";
import type { EntryOut } from "../src/answers";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: null as null | ((action: string, input: unknown) => Promise<unknown>), send: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: { handle: () => () => {}, call, typed: () => ({ call }), intents: { send: (ask: unknown) => shell.send(ask) }, ui: { setTitle: () => {} }, on: () => () => {}, onViewParams: () => () => {} },
  };
});
import { App } from "../src/App";
import { type HandedTable, handedTable, MAX_HANDED } from "../src/openInTables";

let host: TestHost, restore: () => void, root: HTMLElement;
const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: keyof typeof worker, input: object): Promise<unknown> => host.run(worker, action, input as never);
const open = async (): Promise<void> => { await act(async () => { render(<App />, root); }); await settle(); };
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e.querySelector(".t") ?? e).textContent ?? "").trim();
const named = (name: string): HTMLElement | undefined => all("button,input").find((e) => nameOf(e) === name);
const press = async (name: string): Promise<void> => { const b = named(name); if (!b) throw new Error(`No control “${name}”.`); await act(async () => { b.click(); }); await settle(); };
async function search(words: string): Promise<void> {
  if (!document.querySelector("search")) await press("Search all months");
  const f = document.querySelector<HTMLInputElement>("search input");
  await act(async () => { if (f) { f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); } });
  await settle(200);
}
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const sent = (): { intent: string; data: HandedTable } => shell.send.mock.lastCall?.[0];
const COLUMNS = ["Date", "What", "Category", "Amount", "Note"];

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.send = vi.fn(async () => ({ ok: true, handler: "dev.mini.tables", status: "opened" }));
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); });

describe("the table", () => {
  const entry = (over: Partial<EntryOut> = {}): EntryOut => ({ id: "a", date: "2026-12-03", amount: 12.5, currency: "INR", what: "lunch", category: "Food", moneyBack: false, ...over });
  const rupees = moneyIn({ code: "INR", scale: 2 }, "en-IN");

  it("has a row for each entry, the oldest first, with one number of decimals and a minus for money back", () => {
    const t = handedTable("December 2026", [entry({ date: "2026-12-05", amount: 1200, what: "", note: "two\nlines" }), entry({ date: "2026-12-04", moneyBack: true }), entry()], rupees);
    expect(t).toEqual({ name: "Spending, December 2026", columns: COLUMNS, rows: [["2026-12-03", "lunch", "Food", "12.50", ""], ["2026-12-04", "lunch", "Food", "-12.50", ""], ["2026-12-05", "", "Food", "1200.00", "two\nlines"]] });
    expect(handedTable("x", [entry({ amount: 400 })], moneyIn({ code: "JPY", scale: 0 }, "ja")).rows[0]?.[3]).toBe("400");
  });
  it("is read by Tables with numbers for amounts, and words that start like a formula stay words in it and in its file", async () => {
    const words = ["=1+1", "+cmd", "-SUM(A1)", "@home"], given = readGiven(handedTable("December 2026", words.map((what) => entry({ what, note: what })), rupees), Date.now());
    expect(given.rows.map((r) => r[1])).toEqual([...words].reverse());
    const sheet = await (await newTable(given)).sheet(0);
    expect(sheet.columns.map((c) => c.kind)).toEqual(["date", "text", "text", "number", "text"]);
    expect([sheet.formulas, sheet.formula(0, 1), sheet.text(0, 1)]).toEqual([false, null, "@home"]);
    const csv = new TextDecoder().decode(csvBytes(sheet));
    for (const w of words) expect(csv).toContain(`'${w}`);
  });
  it("keeps the amounts of money with three decimals", async () => {
    const t = handedTable("December 2026", [entry({ amount: 12.5 }), entry({ amount: 1.234 })], moneyIn({ code: "KWD", scale: 3 }, "en")), sheet = await (await newTable(readGiven(t, Date.now()))).sheet(0);
    expect([0, 1].map((r) => sheet.key(r, 3))).toEqual([1.234, 12.5]);
  });
  it("leaves the oldest behind when it would be too much to arrive, and its name says so", () => {
    const many = Array.from({ length: 2500 }, (_, i) => entry({ what: `${i}`, note: "€".repeat(500) })), t = handedTable("tea".repeat(60), many, rupees);
    expect(new TextEncoder().encode(JSON.stringify(t)).length).toBeLessThanOrEqual(850 * 1024);
    expect(MAX_HANDED).toBeLessThan(850 * 1024);
    expect([t.rows.length > 400, t.rows.length < 2500, t.rows.at(-1)?.[1]]).toEqual([true, true, "0"]);
    expect(t.name.endsWith(`, newest ${t.rows.length}`)).toBe(true);
    // Tables cuts a name at 80.
    expect(t.name.length).toBeLessThanOrEqual(80);
  });
});

describe("a month", () => {
  it("opens from More, says that it is a copy, and changes nothing here", async () => {
    await run("spending.add.v1", { amount: 60, what: "=tea", date: "2026-12-18", note: "with Ann" });
    await run("spending.add.v1", { amount: 99.5, what: "bus", category: "Transport", date: "2026-12-19" });
    await run("spending.add.v1", { amount: 5, what: "old", date: "2026-11-19" });
    await open();
    const before = JSON.stringify([...host.kv]);
    await press("More"); await press("Open in Tables");
    expect(sent()).toEqual({ intent: "open.table", data: { name: "Spending, December 2026", columns: COLUMNS, rows: [["2026-12-18", "=tea", expect.any(String), "60.00", "with Ann"], ["2026-12-19", "bus", "Transport", "99.50", ""]] } });
    expect(told()).toContain("Opened a copy of 2 entries in Tables.");
    expect(told()).not.toContain("Money in");
    expect(JSON.stringify([...host.kv])).toBe(before);
    await act(async () => { all<HTMLElement>("button").find((b) => b.textContent?.includes("Transport") && b.closest(".side"))?.click(); }); await settle();
    await press("More"); await press("Open in Tables");
    expect([sent().data.name, sent().data.rows.length]).toEqual(["Spending, December 2026, Transport", 1]);
    expect(told()).toContain("Opened a copy of 1 entry in Tables.");
  });
  it("is offered only where there are entries, and says that money in stays out", async () => {
    await run("spending.add.v1", { amount: 60, what: "tea", date: "2026-11-18" });
    await open();
    await press("More");
    expect(named("Export everything")).toBeTruthy();
    expect(named("Open in Tables")).toBeUndefined();
    await act(async () => { render(null, root); });
    await run("spending.income.add.v1", { amount: 900, what: "pay", date: "2026-12-01" });
    await run("spending.add.v1", { amount: 60, what: "tea", date: "2026-12-18" });
    await open();
    await press("More"); await press("Open in Tables");
    expect(sent().data.rows).toHaveLength(1);
    expect(told()).toContain("Opened a copy of 1 entry in Tables. Money in is not part of it.");
  });
  it("says to add Tables when it is not here, says when it failed, and leaves to Mini what Mini says", async () => {
    await run("spending.add.v1", { amount: 60, what: "tea", date: "2026-12-18" });
    await open();
    const answered = async (answer: () => Promise<unknown>): Promise<string> => { shell.send = vi.fn(answer); await press("More"); await press("Open in Tables"); return told(); };
    expect(await answered(async () => ({ ok: false, handler: null, status: "cancelled" }))).toBe("");
    expect(await answered(async () => ({ ok: false, handler: null, status: "none" }))).toContain("Add Tables from the Library to open these entries as a table.");
    expect(await answered(async () => { throw new Error("gone"); })).toContain("Tables could not be opened. Try again.");
  });
});

describe("a search", () => {
  it("opens all that was found, also what the list does not show yet, and says how many went when some did not", async () => {
    const day = (i: number) => new Date(Date.UTC(2026, 11, 19) - i * 864e5).toISOString().slice(0, 10);
    await run("spending.import.v1", { name: "bank.csv", text: `Date,Description,Amount\n${Array.from({ length: 320 }, (_, i) => `${day(i)},Corner shop ${i},-5.00`).join("\n")}` });
    await open();
    await press("Search all months");
    expect(named("Open in Tables")).toBeUndefined();
    await search("corner"); await press("Open in Tables");
    expect([sent().data.name, sent().data.rows.length, sent().data.rows.at(-1)?.[1]]).toEqual(["Spending, corner", 320, "Corner shop 0"]);
    expect(told()).toContain("Opened a copy of 320 entries in Tables.");
    // More was found than one search gives.
    const real = shell.call;
    shell.call = async (action, input) => { const r = await real?.(action, input) as { entries: unknown[] }; return action === "spending.search.v1" ? { ...r, entries: r.entries.slice(0, 200) } : r; };
    await press("Open in Tables");
    expect([sent().data.name, sent().data.rows.length]).toEqual(["Spending, corner, newest 200", 200]);
    expect(told()).toContain("Opened a copy of the newest 200 of 320 entries in Tables. The rest did not fit.");
    await search("zebra");
    expect(named("Open in Tables")).toBeUndefined();
  });
});
