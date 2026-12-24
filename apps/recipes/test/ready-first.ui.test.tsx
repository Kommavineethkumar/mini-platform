// @vitest-environment happy-dom
// A recipe before it runs: what it still needs with one press to get it, and what it leaves behind.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN } from "../src/core";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  const { BUILTIN: all, AGENT_APP: agent } = await import("../src/core");
  const apps = [...new Set([agent, ...all.flatMap((r) => r.apps)])];
  const actions = [
    { id: "platform.model.list.v1", appId: "dev.mini.platform", title: "", sideEffect: "none" },
    { id: "schedule.events.list.v1", appId: "dev.mini.schedule", title: "", sideEffect: "none" },
    { id: "notes.todos.dated.v1", appId: "dev.mini.notes", title: "", sideEffect: "none" },
    { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create note", sideEffect: "local" },
    { id: "browser.navigate.v1", appId: "dev.mini.browser", title: "Open a page", sideEffect: "local", handler: "ui" },
    { id: "browser.page.compare.v1", appId: "dev.mini.browser", title: "Compare", sideEffect: "local", handler: "ui" },
  ];
  return { ...actual, useData: () => ({ recipes: all, routines: [], actions, catalogue: "checked", installed: new Set(apps), error: null, routineError: null, refresh: async () => {} }) };
});

const root = document.createElement("div");
const openView = vi.fn();
let models: unknown[] = [];
async function start() {
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: {} } as never);
  vi.spyOn(mini, "onActive").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(mini, "call").mockImplementation((async (id: string) => { if (id !== "platform.model.list.v1") throw new Error(id); return { models }; }) as never);
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, openView } });
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); openView.mockClear(); models = []; });

const cards = () => [...root.querySelectorAll<HTMLElement>(".rc-card")];
const button = (text: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === text); if (!b) throw new Error(`No ${text}`); return b; };
const openCard = (title: string) => act(async () => { cards().find((c) => c.querySelector(".title")?.textContent === title)?.click(); });
const sheet = () => document.querySelector('[role="dialog"][aria-label^="Recipe "]')?.textContent ?? "";
/** The cards in sight whose recipe has a part for the Agent (some wait under a group's own fold). */
const withAgent = () => cards().filter((c) => BUILTIN.some((r) => r.prompt.trim() && r.title === c.querySelector(".title")?.textContent)).length;
const saying = (text: string) => cards().filter((c) => c.querySelector(".meta")?.textContent === text).length;

it("without a model, says so on the card, and gets one in one press from the recipe", async () => {
  await start();
  expect(withAgent()).toBeGreaterThan(0);
  expect([saying("Needs a model"), saying("Uses the Agent")]).toEqual([withAgent(), 0]);
  await openCard("Summarise this page into a note");
  expect(button("Run").classList.contains("primary")).toBe(false);
  await act(async () => button("Connect a model").click());
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "models" } });
});

it("with a model, nothing is asked for", async () => {
  models = [{ id: "m" }];
  await start();
  expect([saying("Needs a model"), saying("Uses the Agent")]).toEqual([0, withAgent()]);
  await openCard("Summarise this page into a note");
  expect(sheet()).not.toContain("Needs a model");
  expect(button("Run").classList.contains("primary")).toBe(true);
});

it("says what it leaves behind before it runs, and opens the note after", async () => {
  await start();
  vi.spyOn(api, "actions").mockResolvedValue(["schedule.events.list.v1", "notes.todos.dated.v1", "notes.create.v1"].map((id) => ({ id, appId: "x", title: id, sideEffect: "local" as const })));
  vi.spyOn(api, "run").mockResolvedValue({ id: "r1", recipeId: "plan-tomorrow", at: 1, durationMs: 1, via: "manual", status: "ok", summary: "3/3 steps done", steps: [{ action: "notes.create.v1", label: "Write the note", status: "ok", output: { id: "n_7", note: { id: "n_7", title: "Plan for Friday" } }, ms: 1 }] });
  await openCard("Plan tomorrow");
  expect(sheet()).toContain("What it leaves behindA new note in Notes.");
  await act(async () => button("Run").click());
  await vi.waitFor(() => button("Open"));
  await act(async () => button("Open").click());
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_7" } });
});

it("a recipe that reads a page offers to open the Browser beside it", async () => {
  await start();
  await openCard("Watch a web page");
  expect(sheet()).toContain("Keep the Browser open while it runs");
  await act(async () => button("Open the Browser").click());
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", slot: "pane" });
});
