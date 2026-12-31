// @vitest-environment happy-dom
// The Budgets place on the real worker and a stand-in host: from none to several, changed, carried over, taken back.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: null as null | ((action: string, input: unknown) => Promise<unknown>), params: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return { ...await orig<typeof import("@mini/sdk")>(), mini: { handle: () => () => {}, call, typed: () => ({ call }), ui: { setTitle: () => {} }, on: () => () => {}, onViewParams: (f: (p: Record<string, unknown>) => void) => { f(shell.params); return () => {}; } } };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement, fails: string | null;
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const run = (action: keyof typeof worker, input: object): Promise<unknown> => host.run(worker, action, input as never);
const add = (...texts: string[]): Promise<void> => texts.reduce((p, text) => p.then(async () => { await run("spending.add.v1", { text }); }), Promise.resolve());
async function open(params: Record<string, unknown> = { place: "budgets" }): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
function control(name: string | RegExp): HTMLElement {
  const found = all("button,input,select").find((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!found) throw new Error(`No control “${name}”. There are: ${all("button,input,select").map(nameOf).join(" | ")}`);
  return found;
}
const press = async (name: string | RegExp): Promise<void> => { const b = control(name); b.focus(); await act(async () => { b.click(); }); await settle(); };
const type = async (name: string | RegExp, text: string): Promise<void> => { const f = control(name) as HTMLInputElement; await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const page = (): string => (root.textContent ?? "").replace(/\s+/g, " ");
const budgets = (): string[] => all(".budget-main").map((b) => [".budget-name", ".budget-left", ...[".budget-line"]].flatMap((q) => [...b.querySelectorAll(q)].map((e) => e.textContent)).join(" | "));
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";

beforeEach(() => {
  fails = null;
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { if (fails && JSON.stringify(input).includes(fails)) throw new Error("Not now."); const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const THREE = ["900 groceries 2026-09-10", "600 groceries 2026-11-10", "300 shoes 2026-10-02", "120 bus 2026-12-04"];

it("is a tab once something is written down, and only then", async () => {
  await open();
  expect(all("[role=tab]")).toEqual([]);
  await act(async () => { render(null, root); });
  await add("120 bus");
  await open({});
  expect(all("[role=tab]").map((t) => `${t.textContent} ${t.getAttribute("aria-selected")}`)).toEqual(["Month true", "Budgets false", "Insights false"]);
  await press("Budgets");
  expect(page()).toContain("Decide what a month may cost");
  await press("Search all months");
  expect(all("[role=tab]")).toEqual([]);
});

it("sets several from what is usually spent, after a look at them, and takes them back together", async () => {
  await add(...THREE);
  await open();
  await press("Set budgets from what I spend");
  expect([(control("Food") as HTMLInputElement).value, (control("Shopping") as HTMLInputElement).value]).toEqual(["500", "100"]);
  await type("Food", "450");
  expect(document.querySelector(".mini-dialog")?.textContent).toContain("Together ₹550 a month.");
  await press("Set 2 budgets");
  expect(budgets()).toEqual(["Food | ₹450 left | ₹0 of ₹450 · Nothing spent yet", "Shopping | ₹100 left | ₹0 of ₹100 · Nothing spent yet"]);
  expect(page()).toContain("₹550 leftof ₹550 in 2 budgets");
  // What has none stays under them.
  expect(document.querySelector(".unplanned")?.textContent).toContain("Transport₹120 spent");
  expect(told()).toContain("Set 2 budgets.");
  await press("Undo");
  expect(budgets()).toEqual([]);
});

it("says what was set when it stops halfway, and keeps the rest", async () => {
  await add(...THREE);
  await open();
  await press("Set budgets from what I spend");
  fails = '"category":"Shopping"';
  await press("Set 2 budgets");
  expect(document.querySelector(".mini-dialog")?.textContent).toContain("Not now. Set already: Food. The rest is still here.");
  fails = null;
  await press("Close");
  expect(told()).toContain("Set 1 budget.");
  expect(budgets()).toHaveLength(1);
});

it("adds one with the suggestion and carrying over, changes it, and removes it with a way back", async () => {
  await add(...THREE);
  await open();
  await press("Add a budget for Food");
  expect(document.querySelector(".mini-dialog")?.textContent).toContain("You spent about ₹500 a month in the last 3 full months.");
  await press("Save");
  expect(document.querySelector(".mini-dialog")?.textContent).toContain("Type how much it may be in a month.");
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true"); // from the button to the amount
  await press("Use this");
  await press(/^Move what is left/);
  await press("Save");
  expect(told()).toContain("Food has a budget of ₹500.");
  expect(budgets()).toEqual(["Food | ₹500 left | ₹0 of ₹500 · Nothing spent yet | ₹500 a month"]);
  await press("Next month");
  expect(budgets()).toEqual(["Food | ₹500 left | ₹0 of ₹500 · Planned | ₹500 a month, plus what is left in December"]);
  await press("This month");
  await press("Change the budget for Food");
  await press("Remove");
  expect(budgets()).toEqual([]);
  await press("Undo");
  expect(budgets()).toEqual(["Food | ₹500 left | ₹0 of ₹500 · Nothing spent yet | ₹500 a month"]);
});

it("shows a month that is over with the budgets it had, and nothing to change there", async () => {
  host.clock.set(new Date(2026, 10, 2, 10));
  await run("spending.limit.set.v1", { category: "Food", limit: 500, carryOver: true });
  host.clock.set(new Date(2026, 11, 20, 10));
  await add(...THREE, "380 groceries 2026-12-19");
  await run("spending.limit.set.v1", { category: "Food", limit: 600 });
  await open();
  expect(budgets()).toEqual(["Food | ₹120 left | ₹380 of ₹500 · Within budget | ₹600 a month, less ₹100 that November went over"]);
  await press("Previous month");
  expect(budgets()).toEqual(["Food | ₹100 over | ₹600 of ₹500 · Over budget | ₹500 a month"]);
  expect(all("button").map(nameOf).filter((n) => /budget for|Add a budget|Set/.test(n))).toEqual([]);
});

it("leads from a budget to its entries, and the month's bars say the same", async () => {
  await add("950 groceries 2026-12-05", "120 bus 2026-12-04");
  await run("spending.limit.set.v1", { category: "Food", limit: 1000 });
  await open();
  await press(/^Food₹50 left/);
  expect(control("Month").getAttribute("aria-selected")).toBe("true");
  expect(document.querySelector(".filter-line")?.textContent).toContain("1 entry, ₹950");
  expect(document.querySelector(".bar-limit")?.textContent).toBe("Nearly used, ₹50 left");
});

it("is one stop for Tab, with the arrow keys from budget to budget", async () => {
  await add("950 groceries 2026-12-05", "120 bus 2026-12-04");
  for (const category of ["Food", "Transport", "Fun"]) await run("spending.limit.set.v1", { category, limit: 1000 });
  await open();
  const stops = (): string[] => all(".budgets button").filter((b) => b.tabIndex === 0).map(nameOf);
  expect(stops()).toEqual([expect.stringMatching(/^Food/), "Change the budget for Food"]);
  all(".budget-main")[0]?.focus();
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.textContent).toMatch(/^Fun/);
  expect(stops()[1]).toBe("Change the budget for Fun");
});

it("says why when the budgets cannot be read, and reads them again", async () => {
  await add("120 bus");
  const whole = shell.call;
  shell.call = (action, input) => (action === "spending.budgets.v1" ? Promise.reject(new Error("Not now.")) : whole?.(action, input) ?? Promise.reject(new Error()));
  await open();
  expect(page()).toContain("Your budgets could not be readNot now.");
  shell.call = whole;
  await press("Try again");
  expect(page()).toContain("Decide what a month may cost");
});

it("keeps a budget as it was when only its carrying over changes, also one with more decimals than the currency has now", async () => {
  // Kept in dinars before: 12.505 typed in dollars would be 12,505.
  host.kv.set("book", { v: 1, currency: "USD", scale: 3, categories: [{ id: "food", name: "Food", limit: 12_505 }] });
  await add("5 lunch");
  await open();
  await press("Change the budget for Food");
  await press(/^Move what is left/);
  await press("Save");
  expect(told()).toContain("Food has a budget of $12.505.");
  expect(await run("spending.budgets.v1", {})).toMatchObject({ budgets: [{ category: "Food", limit: 12.505, carryOver: true }] });
});
