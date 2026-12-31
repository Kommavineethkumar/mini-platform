// @vitest-environment happy-dom
// A cost and Spending on the page: the press that writes it there, the way back, and what shows without Spending.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), apps: [] as object[], listeners: new Map<string, Set<Listener>>(), setTitle: vi.fn(), view: { params: {} as Record<string, unknown> }, linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.vehicles" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, onActive: () => () => {}, typed: () => ({ call }), call, request: () => Promise.resolve(shell.apps),
    shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); }, activeInterval: () => () => {},
  } };
});
import { App } from "../src/App";
import { spendingBeside } from "./neighbour";

let host: ReturnType<typeof createTestHost>, spending: ReturnType<typeof spendingBeside>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <T = { id: string }>(action: string, input: unknown) => host.run<T>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.replace(/\u00a0/g, " ").trim() ?? "";
const top = (): ParentNode => [...document.querySelectorAll('[role="dialog"]')].pop() ?? document;
function button(name: string, at: ParentNode = document): HTMLElement {
  const all = [...at.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=radio]")], hit = all.find((b) => nameOf(b) === name) ?? all.find((b) => nameOf(b).includes(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string, at: ParentNode = document) => { const b = button(name, at); await act(async () => { b.focus(); b.click(); }); await settle(); };
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,select")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label)) || i.getAttribute("aria-label") === label).pop();
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) { const el = field(label); await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }); return el; }
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
const rows = () => [...root.querySelectorAll("li")].map((li) => (li.textContent ?? "").replace(/\u00a0/g, " "));
const mount = async (params = {}) => { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); };

function start(currency = "INR") { spending = spendingBeside(currency); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), actions: spending.actions }); }
beforeEach(() => {
  start(); shell.apps = [{ id: "dev.mini.spending", enabled: true }];
  restore = host.clock.install();
  shell.call = (a, i) => host.run(worker, a, i); shell.listeners.clear(); shell.setTitle.mockClear(); shell.linkable.length = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("a cost and Spending", () => {
  const swift = () => run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
  const has = (name: string) => [...top().querySelectorAll("button")].some((b) => nameOf(b) === name);
  it("is written with one press in the fill-up, says so, and is taken out again", async () => {
    await swift(); await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 });
    await mount();
    expect(rows()[0]).not.toContain("in Spending");
    await press("30 L"); await press("Write in Spending", top());
    expect(await spending.rows()).toEqual(["2026-12-24 Fuel 3000 Transport"]);
    expect(top().textContent).toContain("In Spending");
    expect(has("Write in Spending")).toBe(false);
    expect(document.activeElement?.textContent).toBe("Take out of Spending");
    expect(rows()[0]).toContain("1,000 km · in Spending");
    await press("Take out of Spending", top());
    expect(await spending.rows()).toEqual([]);
    expect(has("Write in Spending")).toBe(true);
  });
  it("is offered right after a fill-up is added, with Undo", async () => {
    await swift(); await mount();
    await press("Add fill-up"); await type("Odometer", "1000"); await type("Litres", "30"); await type("Cost", "3000"); await press("Add fill-up", top());
    await press("Write in Spending");
    expect(text()).toContain("Written in Spending: Fuel, ₹3,000");
    expect(rows()[0]).toContain("in Spending");
    const all = [...document.querySelectorAll("button")].filter((b) => nameOf(b) === "Undo");
    await act(async () => { all.pop()?.click(); }); await settle();
    expect(await spending.rows()).toEqual([]);
    expect(rows()).toHaveLength(1);
  });
  it("follows a change on the page and its Undo, and says so", async () => {
    await swift(); const { id } = await run("vehicles.work.v1", { what: "Brakes", cost: 900 }); await run("vehicles.spending.set.v1", { id });
    await mount();
    await press("Brakes"); await type("Cost", "950"); await press("Save changes", top());
    expect(text()).toContain("Changed: Brakes. Spending is changed too.");
    expect(await spending.rows()).toEqual(["2026-12-24 Brakes 950 Transport"]);
    await press("Undo");
    expect(await spending.rows()).toEqual(["2026-12-24 Brakes 900 Transport"]);
  });
  it("shows nothing about it while Spending is away, or there is no cost", async () => {
    await swift(); await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 }); await run("vehicles.work.v1", { what: "Wash" });
    shell.apps = [{ id: "dev.mini.spending", enabled: false }];
    await mount(); await press("30 L");
    expect(text()).not.toContain("Spending");
    await press("Cancel", top());
    shell.apps = [{ id: "dev.mini.spending", enabled: true }];
    await act(async () => { for (const fn of shell.listeners.get("visibility") ?? []) fn(true); }); await settle(90);
    await press("Wash");
    expect(has("Write in Spending")).toBe(false);
    await press("Cancel", top()); await press("30 L");
    expect(has("Write in Spending")).toBe(true);
  });
  it("says why not when Spending keeps another currency", async () => {
    restore(); start("USD"); restore = host.clock.install();
    await swift(); await run("vehicles.fill.v1", { odometer: 1000, amount: 30, cost: 3000 });
    await mount(); await press("30 L");
    expect(text()).toContain("Spending is in US dollars and Swift is in Indian rupees, so nothing can be written there.");
    expect(has("Write in Spending")).toBe(false);
  });
});
