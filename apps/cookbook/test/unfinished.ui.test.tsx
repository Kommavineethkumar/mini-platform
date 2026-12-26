// @vitest-environment happy-dom
// Mini closed halfway through writing a dish or cooking one: what was there is there again. `again()` loads the view afresh on the same store.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ host: null as unknown as TestHost, params: {} as Record<string, unknown>, listeners: new Map<string, Set<(e: unknown) => void>>(), full: false }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  const kv = {
    get: async (key: string) => h.host.kv.get(key), delete: async (key: string) => { h.host.kv.delete(key); },
    set: async (key: string, value: unknown) => { if (h.full) throw new Error("Mini could not save because the disk is full."); h.host.kv.set(key, JSON.parse(JSON.stringify(value))); },
  };
  return { mini: { call, kv, typed: () => ({ call }), on, onViewParams: (fn: (p: unknown) => void) => { fn(h.params); return on("params", fn); }, context: { workspace: "local:ws_1" }, request: async () => [], ui: { setTitle: () => {}, setViewState: () => {}, openView: () => {} } } };
});

// The app is loaded again and again here, and typing has to rest each time.
vi.setConfig({ testTimeout: 30_000 });
const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
/** What was half done when the window went: nothing is asked and nothing is cleaned up. */
async function again(params: Record<string, unknown> = {}): Promise<void> {
  const stored = new Map(h.host.kv);
  await act(async () => { render(null, root); }); await settle();
  h.host.kv.clear(); for (const [k, v] of stored) h.host.kv.set(k, v);
  h.listeners.clear(); h.params = params; vi.resetModules();
  const { App } = await import("../src/App");
  await act(async () => { render(<App />, root); }); await settle();
}
const rested = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 700)); }); };
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const all = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, textarea")];
const has = (name: string): boolean => all().some((e) => nameOf(e) === name);
const find = (name: string): HTMLInputElement => { const e = all().find((x) => nameOf(x) === name); if (!e) throw new Error(`No ${name} in ${all().map(nameOf).join(" | ")}`); return e as HTMLInputElement; };
const press = async (name: string): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** A row of the ⋯ menu of the screen. */
const choose = async (row: string): Promise<void> => { await press("More"); await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes(row))?.click(); }); await settle(); };
const text = (): string => document.body.textContent ?? "";
const add = async (): Promise<string> => (await h.host.run<{ dish: { id: string } }>(worker, "cookbook.dish.add.v1", { name: "Dal", ingredients: ["200 g lentils", "2 onions"], steps: ["Chop.", "Fry.", "Eat."] })).dish.id;
const open = (): string[] => [...h.host.kv.keys()].filter((k) => k.startsWith("open:"));

beforeEach(async () => { h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install(); h.full = false; await add(); });
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

it("brings back a dish that was being written, and lets go of it once it is saved", async () => {
  await again(); await press("Add dish"); await write("Name", "Khichdi"); await write("Ingredients, one on each line", "1 cup rice\n1 cup"); await rested();
  await again(); await press("Add dish");
  expect(find("Name").value).toBe("Khichdi"); expect(find("Ingredients, one on each line").value).toBe("1 cup rice\n1 cup");
  expect(text()).toContain("This is the dish you had begun. It is not saved yet.");
  await act(async () => { document.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
  expect(text()).toContain("Khichdi"); expect(open()).toEqual([]);
  await again(); await press("Add dish"); expect(find("Name").value).toBe("");
});
it("brings back a recipe that was pasted and not read yet", async () => {
  await again(); await choose("Paste a whole recipe"); await write("The whole recipe", "Rasam\nIngredients\n2 tomatoes"); await rested();
  await again(); await choose("Paste a whole recipe");
  expect(find("The whole recipe").value).toBe("Rasam\nIngredients\n2 tomatoes");
});
it("starts again on a press, and brings it back on another", async () => {
  await again(); await press("Add dish"); await write("Name", "Khichdi"); await rested();
  await again(); await press("Add dish"); await press("Start again");
  expect(find("Name").value).toBe(""); expect(text()).toContain("Started again."); await rested(); expect(open()).toEqual([]);
  await press("Bring it back"); expect(find("Name").value).toBe("Khichdi");
});
it("keeps nothing of a dish that was discarded", async () => {
  await again(); await press("Add dish"); await write("Name", "Khichdi"); await rested(); expect(open()).toEqual(["open:dish:new"]);
  await press("Cancel"); await press("Discard"); expect(open()).toEqual([]);
  await press("Add dish"); expect(find("Name").value).toBe("");
});
it("brings back changes to a dish, but not once the dish itself is another one", async () => {
  const dishes = (await h.host.run<{ dishes: { id: string }[] }>(worker, "cookbook.dishes.search.v1", {})).dishes, id = dishes[0]?.id ?? "";
  const edit = async (): Promise<void> => { await again({ dish: id }); await choose("Edit dish"); };
  await edit(); await write("Name", "Dal tadka"); await rested();
  await edit(); expect(find("Name").value).toBe("Dal tadka"); expect(text()).toContain("These are the changes you had begun.");
  await h.host.run(worker, "cookbook.dish.update.v1", { id, name: "Dal makhani" });
  await edit(); expect(find("Name").value).toBe("Dal makhani");
});
it("goes on as before when the disk is full", async () => {
  await again(); h.full = true; await press("Add dish"); await write("Name", "Khichdi"); await rested();
  expect(find("Name").value).toBe("Khichdi"); expect(open()).toEqual([]);
});
it("carries on cooking where it was", async () => {
  const id = (await h.host.run<{ dishes: { id: string }[] }>(worker, "cookbook.dishes.search.v1", {})).dishes[0]?.id ?? "";
  await again({ dish: id }); await press("Cook"); await press("200 g lentils"); await press("Next step");
  expect(text()).toContain("Step 2 of 3");
  await again({ dish: id }); await press("Carry on cooking");
  expect(text()).toContain("Step 2 of 3"); expect(text()).toContain("1 of 2 ticked");
  // Opened straight to cooking, as Schedule does.
  await again({ dish: id, cook: true }); expect(text()).toContain("Step 2 of 3");
  await press("Next step"); await press("Finish"); expect(open()).toEqual([]); expect(has("Cook")).toBe(true);
});
it("reads aloud the next time too, until it is turned off", async () => {
  const said: string[] = [], id = (await h.host.run<{ dish: { id: string } }>(worker, "cookbook.dish.add.v1", { name: "Rice", ingredients: ["1 cup salt"], steps: ["Chop.", "Fry."] })).dish.id;
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  vi.stubGlobal("speechSynthesis", { getVoices: () => [{ lang: "en-US", localService: true, default: true }], speak: (u: { text: string }) => { said.push(u.text); }, cancel: () => {} });
  try {
    await again({ dish: id, cook: true }); expect(said).toEqual([]); await press("Read the steps aloud"); expect(said).toEqual(["Step 1.", "Chop."]);
    said.length = 0; await again({ dish: id, cook: true }); expect(said).toEqual(["Step 1.", "Chop."]); await press("Read the steps aloud");
    said.length = 0; await again({ dish: id, cook: true }); expect(said).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});
