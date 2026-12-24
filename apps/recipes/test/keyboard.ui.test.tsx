// @vitest-environment happy-dom
// Recipes without a mouse: the gallery is one Tab stop, and focus stays with the search, the run, the event and the routines.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, KNOWN_EVENTS, type Recipe, type RunOutput } from "../src/core";
import { type DeletedRoutine, type RoutineRow, api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { Detail } from "../src/ui/Detail";
import { EventTrigger } from "../src/ui/parts";

const data = vi.hoisted(() => ({ routines: [] as unknown[], redraw: () => {} }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => { data.redraw(); } }) };
});

const need = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`no ${what}`); return value; };
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const focused = () => document.activeElement as HTMLElement;
const named = (name: string) => need([...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
/** Focus a control and press it, as Enter does. */
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = (name: string) => act(async () => { focused().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });

let root: HTMLElement;
let oldUi: PropertyDescriptor;
beforeEach(() => {
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: [] } as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  oldUi = need(Object.getOwnPropertyDescriptor(mini, "ui"), "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
  data.routines = []; data.redraw = () => {};
});
async function open(tab: "recipes" | "routines") {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab } });
  await act(() => render(<App />, root));
}

it("makes the recipe gallery one Tab stop that the arrow keys walk as it is laid out", async () => {
  await open("recipes");
  const cards = [...root.querySelectorAll<HTMLElement>(".rc-card")];
  expect(cards.length).toBeGreaterThan(3);
  for (const [i, card] of cards.entries()) {
    const box = { left: (i % 2) * 300, top: Math.floor(i / 2) * 150, width: 280, height: 130 };
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => box } as DOMRect);
  }
  expect(cards.filter((card) => card.tabIndex === 0)).toEqual([cards[0]]);
  cards[0]?.focus();
  await key("ArrowRight");
  expect(focused()).toBe(cards[1]);
  await key("ArrowDown");
  expect(focused()).toBe(cards[3]);
  expect(cards.filter((card) => card.tabIndex === 0)).toEqual([cards[3]]);
  await key("Enter");
  expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toContain("Recipe ");
});

it("returns to the search field when a search is cleared", async () => {
  await open("recipes");
  const field = need(root.querySelector<HTMLInputElement>(".rc-search input"), "search");
  const search = (text: string) => act(async () => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await search(need(BUILTIN[0], "recipe").title);
  await press(named("Clear search"));
  expect(field.value).toBe("");
  expect(focused()).toBe(field);
  await search("nothing is called this");
  await press(need([...root.querySelectorAll<HTMLElement>(".btn")].find((b) => b.textContent?.trim() === "Clear search"), "Clear search"));
  expect(focused()).toBe(field);
});

it("puts focus on the question a run asks, back on Run when it is cancelled, and on what the run gave when it ends", async () => {
  const recipe: Recipe = { id: "tidy", title: "Tidy", description: "", icon: "wand", category: "notes", inputs: [], prompt: "", steps: [{ action: "notes.tidy.v1", label: "Tidy the list", input: {}, ask: true }], apps: [], actions: ["notes.tidy.v1"], mode: "ask" };
  const out: RunOutput = { id: "r", recipeId: "tidy", at: 0, durationMs: 0, via: "manual", status: "ok", summary: "Done", steps: [] };
  vi.mocked(mini.cap).mockResolvedValue({ actions: [{ id: "notes.tidy.v1", title: "Tidy the list", appId: "dev.mini.notes", sideEffect: "local" }] } as never);
  const run = vi.spyOn(api, "run").mockResolvedValue(out);
  await act(() => render(<Detail recipe={recipe} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await press(named("Run"));
  expect(focused().className).toBe("rc-ask");
  await press(named("Cancel"));
  expect(focused()).toBe(named("Run"));
  await press(named("Run"));
  await press(named("Run it too"));
  await vi.waitFor(() => expect(run).toHaveBeenCalled());
  await settle();
  expect(focused().getAttribute("aria-label")).toBe("What the run gave");
  expect(focused().textContent).toContain("Done");
});

it("returns from the event picker to its button, or to the name it asks for", async () => {
  const draw = (value: string) => act(() => render(<EventTrigger value={value} onChange={(next) => void draw(next)} />, root));
  await draw("");
  await press(named("Choose an event"));
  await press(need(root.querySelector<HTMLElement>(".rc-evt-opt"), "event"));
  expect(KNOWN_EVENTS).toContain(root.querySelector(".rc-evt-what")?.getAttribute("title"));
  expect(focused()).toBe(named("Change"));
  await press(focused());
  await press(named("Another event…"));
  expect(focused().tagName).toBe("INPUT");
  expect((focused() as HTMLInputElement).placeholder).toBe("app.thing.happened");
});

it("moves to the next routine after one is deleted, and to Browse recipes after the last", async () => {
  const row = (id: string) => ({ id, recipeId: BUILTIN[0]?.id, label: id, inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [] }) as unknown as RoutineRow;
  data.routines = [row("One"), row("Two")];
  data.redraw = () => { render(<App />, root); };
  vi.spyOn(api, "deleteRoutine").mockImplementation(async (r) => { data.routines = data.routines.filter((x) => (x as RoutineRow).id !== r.id); return { routine: r } as unknown as DeletedRoutine; });
  await open("routines");
  for (const [name, next] of [["One", "Show history of Two"], ["Two", "Browse recipes"]] as const) {
    await press(named(`More for ${name}`));
    await press(named("Delete…"));
    await press(named("Delete routine"));
    await settle();
    expect(focused()).toBe(named(next));
  }
});
