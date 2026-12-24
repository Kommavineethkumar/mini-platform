// @vitest-environment happy-dom
// What a screen reader is told in the view: facts without the drawn dots, errors that belong to their field, and one short line for
// what happens without the focus moving. The real view on the real worker, as in ui.test.tsx.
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

beforeEach(() => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  Object.assign(h, { title: "", params: {}, refuse: null, copied: "", apps: [], notes: [], opened: [], handoff: undefined, answer: null }); h.listeners.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select, [role=option]")];
const fits = (e: Element, name: string | RegExp): boolean => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e)));
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => fits(e, name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string | RegExp): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** What is read out: nothing that is hidden from a screen reader. */
const heard = (e: Element | null | undefined): string => {
  if (!e) return "";
  const c = e.cloneNode(true) as HTMLElement;
  for (const x of c.querySelectorAll("[aria-hidden=true]")) x.remove();
  return (c.getAttribute("aria-label") ?? c.textContent ?? "").replace(/\s+/g, " ").trim();
};
const described = (e: Element | null): string => (e?.getAttribute("aria-describedby") ?? "").split(" ").map((id) => heard(document.getElementById(id))).join(" ");
const said = (): string[] => [...document.querySelectorAll('[role="status"], h1[aria-live]')].map(heard).filter(Boolean);

it("a dish's facts are read with commas, and a search says once how many it found", async () => {
  for (const n of ["Paneer", "Dal", "Soup", "Pie", "Rice", "Pasta"]) await add(n, ["2 onions"], n === "Dal" ? { minutes: 35, tags: ["quick"] } : {});
  await open();
  expect(said()).toEqual([]);
  expect(heard(find(/^Dal/))).toBe("Dal35 minutes, Serves 4, quick");
  await write("Search by name, ingredient or tag", "pa");
  expect(said()).toEqual(["2 dishes found"]);
});

it("changed amounts are said: the list is for another number of people", async () => {
  await open({ dish: await add("Dal") });
  expect(said()).toEqual([]);
  await press("Increase");
  expect(said()).toEqual(["Ingredients are for 5 now"]);
  await press("Back to 4");
  expect(said()).toEqual(["Ingredients are for 4 now"]);
});

it("a thing ticked off is said once, and what is wrong in a form belongs to its field", async () => {
  await run("cookbook.shopping.add.v1", { text: "2 onions, rice" });
  await open({ tab: "shopping" });
  await press(/^Onions/);
  expect(said()).toEqual(["Ticked Onions. 1 thing left."]);
  await press(/^What Rice is for/);
  expect(document.querySelector(".item-more ul")?.getAttribute("role")).toBe("list");
  await press("Change");
  await write("Name", "");
  await press("Save");
  expect(find("Name").getAttribute("aria-invalid")).toBe("true");
  expect(described(find("Name"))).toBe("Give it a name.");
});

it("planning without a dish is an error of the box to type in", async () => {
  await open({ tab: "week" });
  await press("Plan something for today");
  await press("Choose");
  const box = find("A dish, or a few words of your own");
  expect(box.getAttribute("aria-invalid")).toBe("true");
  expect(described(box)).toBe("Choose a dish, or type a few words of your own.");
});

it("what is always at home says what was added and removed", async () => {
  await open({ tab: "shopping" });
  await press("More");
  await press("Always at home");
  await write("Add something you always have", "saffron");
  await act(async () => { find("Add something you always have").closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect(said()).toEqual(["Added: Saffron"]);
  await press("Remove Saffron");
  expect(said()).toEqual(["Removed: Saffron"]);
});
