// @vitest-environment happy-dom
// "What did the shop come to?" under the shopping list: the real page and worker, with the real Spending beside them.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { gotKey, lineKey } from "../src/shared";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { createTeam } from "./teamRoom";

const team = createTeam();
const h = vi.hoisted(() => ({ host: null as unknown as TestHost, collab: undefined as unknown, apps: [] as unknown[], calls: [] as string[] }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => { h.calls.push(action); return JSON.parse(JSON.stringify(await h.host.run(worker, action, input))); };
  return { mini: {
    call, typed: () => ({ call }), on: () => () => {}, cap: async () => ({}), context: { workspace: "acc/ws" }, onViewParams: () => () => {}, request: async () => h.apps, ui: { setTitle: () => {} },
    kv: { get: async (key: string) => h.host.kv.get(key) }, get collab() { return h.collab; }, shared: { show: () => {}, did: () => {}, linkable: () => {}, onOpen: () => () => {} },
  } };
});
import { App } from "../src/App";

const ASK = "What did the shop come to?", TOTAL = "Total (€)";
let root: HTMLElement, restore: () => void, spending: ReturnType<typeof spendingBeside>;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input")];
const has = (name: string): boolean => controls().some((e) => nameOf(e) === name);
function find(name: string): HTMLElement {
  const hit = controls().find((e) => nameOf(e) === name && !e.hidden) ?? controls().find((e) => nameOf(e).startsWith(name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string, times = 1): Promise<void> => { const e = find(name); await act(async () => { e.focus(); for (let i = 0; i < times; i++) e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
const text = (): string => document.body.textContent ?? "";
const run = (action: string, input: unknown): Promise<unknown> => h.host.run(worker, action, input);
async function open(): Promise<void> { await act(async () => { render(<App />, root); }); await settle(); await press("Shopping"); }

beforeEach(async () => {
  spending = spendingBeside();
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), actions: spending.actions }); restore = h.host.clock.install();
  Object.assign(h, { collab: undefined, apps: [{ id: "dev.mini.spending", enabled: true }], calls: [] });
  root = document.createElement("div"); document.body.append(root);
  await run("cookbook.shopping.add.v1", { text: "milk\nbread" });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); });

it("asks once something is ticked, writes the total once for two presses, and Undo takes it out and asks again", async () => {
  await open();
  expect(has(ASK)).toBe(false);
  await press("Milk");
  expect(h.calls).not.toContain("cookbook.spending.state.v1");
  await press(ASK);
  expect(document.activeElement).toBe(find(TOTAL));
  await write(TOTAL, "12,50");
  await press("Add to Spending", 2);
  expect(await spending.rows()).toEqual(["2026-12-24 Groceries 12.5 EUR Food"]);
  expect(h.calls.filter((c) => c === "cookbook.spending.set.v1")).toHaveLength(1);
  expect(text()).toContain("€12.50 for groceries is in Spending.");
  expect([has(TOTAL), has(ASK)]).toEqual([false, false]);
  expect(nameOf(document.activeElement ?? document.body)).toBe("Add something to buy");
  await press("Undo");
  expect(await spending.rows()).toEqual([]);
  expect(has(ASK)).toBe(true);
});
it("asks again for what is ticked after a total was added", async () => {
  await open(); await press("Milk"); await press(ASK); await write(TOTAL, "3"); await press("Add to Spending");
  expect(has(ASK)).toBe(false);
  await press("Bread");
  expect(has(ASK)).toBe(true);
});
it("says beside the field that a total cannot be read, and writes nothing", async () => {
  await open(); await press("Milk"); await press(ASK);
  for (const [typed, says] of [["", "Type the amount as a number"], ["a lot", "Type the amount as a number"], ["0", "Type an amount above 0."], ["1.255,5,5", "Type the amount as a number"]] as const) {
    await write(TOTAL, typed); await press("Add to Spending");
    expect(text(), typed).toContain(says);
  }
  expect([find(TOTAL).getAttribute("aria-invalid"), await spending.rows()]).toEqual(["true", []]);
});
it("goes by what the things cost before, as a help and not as the total", async () => {
  const { groups } = await run("cookbook.shopping.list.v1", {}) as { groups: { items: { id: string; name: string }[] }[] }, milk = groups.flatMap((g) => g.items).find((i) => i.name === "Milk");
  await run("cookbook.shopping.change.v1", { id: milk?.id, cost: 2, currency: "EUR" });
  await open(); await press("Milk"); await press(ASK);
  expect(text()).toMatch(/About €2(\.00)?, going by the costs on the list\./);
  expect((find(TOTAL) as HTMLInputElement).value).toBe("");
});
it("offers nothing without Spending, and says so when it went away since", async () => {
  h.apps = [{ id: "dev.mini.spending", enabled: false }];
  await open(); await press("Milk");
  expect(has(ASK)).toBe(false);
  await act(async () => { render(null, root); });
  h.apps = [{ id: "dev.mini.spending" }];
  await open(); spending.app.on = false; await press(ASK);
  expect(text()).toContain("Spending is not installed here, or it is turned off.");
  spending.app.on = true; await press(ASK); await write(TOTAL, "9"); spending.app.on = false; await press("Add to Spending");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Spending is not installed here, or it is turned off.");
  spending.app.on = true; await press("Add to Spending");
  expect(await spending.rows()).toEqual(["2026-12-24 Groceries 9 EUR Food"]);
});
it("asks on a team's list only for what the person got, and tells the team nothing", async () => {
  team.reset(); team.say(team.scope()); h.collab = team.collab;
  const thing = (name: string) => ({ name, group: "veg", at: 1, parts: [{ text: name.toLowerCase(), who: { id: "asha", name: "Asha" } }] });
  team.put("shopping", "asha", lineKey("l1"), thing("Leeks")); team.put("shopping", "asha", lineKey("l2"), thing("Onions")); team.put("shopping", "asha", gotKey("l1"), { name: "Asha" });
  await open(); await press("Flat 4");
  expect([text().includes("Asha got it"), has(ASK)]).toEqual([true, false]);
  await press("Onions");
  const was = JSON.stringify(team.all("shopping"));
  await press(ASK); await write(TOTAL, "7"); await press("Add to Spending");
  expect(await spending.rows()).toEqual(["2026-12-24 Groceries 7 EUR Food"]);
  expect([JSON.stringify(team.all("shopping")), has(ASK)]).toEqual([was, false]);
});
