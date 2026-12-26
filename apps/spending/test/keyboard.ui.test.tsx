// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>),
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, title: [] as unknown[],
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { f(shell.params); return () => {}; },
    },
  };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement;
const TODAY = new Date(2026, 11, 20, 10);

const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: keyof typeof worker, input: object): Promise<unknown> => host.run(worker, action, input as never);
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const found = all(q).filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  const [first] = found;
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<HTMLInputElement> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); });
  return f;
}
const key = async (k: string, on: Element | null = document.activeElement): Promise<void> => { await act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const LINE = "Amount and what it was for";
const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  host = createTestHost({ manifest, now: TODAY, kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear();
  boxes();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const at = (): string => nameOf(document.activeElement as HTMLElement);

describe("a button that goes once it is pressed", () => {
  it("hands the keyboard to the first category that More brought", async () => {
    for (let i = 0; i < 6; i++) await run("spending.category.save.v1" as keyof typeof worker, { name: `Extra ${i}` });
    await open();
    await type(LINE, "80 lunch");
    await press("More categories", ".entry-panel button");
    expect(document.activeElement?.closest(".entry-panel")).not.toBeNull();
    expect(at()).toMatch(/^Extra|Other/);
  });
  it("goes on to the other arrow at the last month, and stays in the bar after This month", async () => {
    await run("spending.add.v1", { amount: 80, what: "lunch", date: "2026-11-03" });
    await run("spending.add.v1", { amount: 90, what: "lunch", date: "2026-12-03" });
    await open();
    await press("Previous month");
    expect(at()).toBe("Next month");
    await press("This month");
    expect(document.activeElement?.closest(".month-bar")).not.toBeNull();
  });
  it("goes to the entries when the filter is taken off", async () => {
    await run("spending.add.v1", { amount: 90, what: "lunch", category: "Food" });
    await open();
    await press(/^Food/, ".bar");
    await press("Show all categories");
    expect(document.activeElement?.closest(".list")).not.toBeNull();
  });
});

it("shows the Delete key beside Delete in an entry's menu", async () => {
  await run("spending.add.v1", { amount: 90, what: "lunch" });
  await open();
  await press("More for lunch");
  expect(all('[role=menuitem][aria-keyshortcuts="Delete"]')).toHaveLength(1);
});

it("leaves search open for an Escape that only ends a composition", async () => {
  await run("spending.add.v1", { amount: 90, what: "lunch" });
  await open();
  await press("Search all months");
  const box = control("Search all months", "input");
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })); });
  expect(box.isConnected).toBe(true);
  await key("Escape", box);
  expect(box.isConnected).toBe(false);
});

it("the categories of a month are one stop for Tab, and the arrows pass over the empty ones", async () => {
  for (const [amount, what] of [[500, "rent"], [80, "lunch"], [30, "taxi"]] as const) await run("spending.add.v1", { amount, what, date: "2026-12-03" });
  await open();
  const bars = () => all<HTMLButtonElement>(".bars button").filter((b) => !b.disabled);
  expect(bars().length).toBeGreaterThan(1);
  expect(bars().filter((b) => b.tabIndex === 0)).toEqual([bars()[0]]);
  bars()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(bars()[1]);
  await key("End");
  expect(document.activeElement).toBe(bars().at(-1));
  expect(bars().filter((b) => b.tabIndex === 0)).toEqual([bars().at(-1)]);
  await key("Home");
  expect(document.activeElement).toBe(bars()[0]);
});
