// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.

import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, params: {} as Record<string, unknown>, listeners: new Map<string, Set<(e: unknown) => void>>(), refuse: null as string | null, copied: "",
  apps: [] as unknown, notes: [] as { text: string }[], opened: [] as unknown[], handoff: undefined as unknown, answer: null as Promise<void> | null,
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    if (action === "notes.create.v1") { await h.answer; h.notes.push(input as { text: string }); return { id: `n_${h.notes.length}` }; }
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: { call, typed: () => ({ call }), on, onViewParams: (fn: (p: unknown, handoff?: unknown) => void) => { fn(h.params, h.handoff); return on("params", fn); }, context: { workspace: "local:ws_1" }, request: async () => h.apps, ui: { setTitle: (_name: string, state?: string) => { h.title = state; }, openView: (o: unknown) => { h.opened.push(o); } } } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
async function open(params: Record<string, unknown> = {}): Promise<void> { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const run = <T = unknown>(action: string, input: unknown): Promise<T> => h.host.run<T>(worker, action, input);
const add = async (name: string, ingredients: string[] = ["2 onions"], over = {}): Promise<string> => (await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name, ingredients, steps: ["Chop.", "Fry for 10 minutes.", "Eat."], ...over })).dish.id;

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  boxes();
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  Object.assign(h, { title: "", params: {}, refuse: null, copied: "", apps: [], notes: [], opened: [], handoff: undefined, answer: null }); h.listeners.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); vi.restoreAllMocks(); });

const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select, [role=option]")];
const fits = (e: Element, name: string | RegExp): boolean => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e)));
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => fits(e, name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
/** A key as the browser gives it: Enter presses the button that has the focus, and sends the form of a field. */
const key = async (k: string, init: KeyboardEventInit = {}): Promise<void> => {
  const at = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    if (!at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })) || k !== "Enter") return;
    if (at.tagName === "BUTTON") at.click();
    if (at.tagName === "INPUT") at.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
};
it("goes from dish to dish with the arrows, with one stop for Tab in the list", async () => {
  for (const name of ["Apple pie", "Bread", "Curry"]) await add(name);
  await open();
  const rows = [...document.querySelectorAll<HTMLElement>(".rows li")].map((li) => [...li.querySelectorAll<HTMLElement>("button")]);
  expect(rows.map((r) => r.map((b) => b.tabIndex))).toEqual([[0, 0], [-1, -1], [-1, -1]]);
  rows[0]?.[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows[1]?.[0]);
  expect(rows.map((r) => r.map((b) => b.tabIndex))).toEqual([[-1, -1], [0, 0], [-1, -1]]);
  await key("End");
  expect(document.activeElement).toBe(rows[2]?.[0]);
});

it("says which keys turn the steps while cooking", async () => {
  await open({ dish: await add("Bread"), cook: true });
  expect(find("Next step").title).toMatch(/^Next step \(.+\)$/);
  expect(find("Back").title).toMatch(/^Step before \(.+\)$/);
});
