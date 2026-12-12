// @vitest-environment happy-dom
// The bar knows the pane, a dry run in the Recipes pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`,
// Recipes draws what running a recipe or a routine, or pausing one, would do from what the view already holds, outlines the
// card or row it touches, tells the shell what it drew, takes it away when asked, and calls, runs and stores nothing for it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe } from "../src/core";
import { App } from "../src/ui/App";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;

const sweep: Recipe = {
  id: "inbox-sweep", title: "Inbox sweep", description: "Tidy the inbox.", icon: "wand", category: "other", inputs: [], prompt: "Sum it up",
  steps: [{ action: "notes.search.v1", label: "Find notes" }, { action: "mail.send.v1", label: "Mail the team", ask: true }],
  apps: [], actions: ["notes.*", "mail.*"], mode: "full",
};
const routineRow = {
  id: "r1", label: "Morning sweep", recipeId: "inbox-sweep", enabled: true, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0,
  inputs: {}, allow: [], notify: "none", createdAt: 0, updatedAt: 0, history: [], host: { id: "r1", nextAt: null, runs: 0, describe: "Daily 09:00", enabled: true },
};
const data = vi.hoisted(() => ({ routines: [] as unknown[], recipes: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return {
    ...actual,
    useData: () => ({
      recipes: data.recipes, routines: data.routines, installed: new Set(["dev.mini.notes"]), error: null, routineError: null, refresh: async () => {},
      actions: [{ id: "notes.search.v1", appId: "dev.mini.notes", title: "Search", sideEffect: "none" }, { id: "mail.send.v1", appId: "dev.mini.mail", title: "Send", sideEffect: "external" }],
    }),
  };
});

const bar = { handler: null as Handler | null, off: vi.fn() };
let root: HTMLDivElement;
let oldUi: PropertyDescriptor | undefined;
let oldBar: PropertyDescriptor | undefined;

beforeEach(() => {
  data.recipes = [sweep];
  data.routines = [routineRow];
  bar.handler = null; bar.off.mockClear();
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  oldBar = Object.getOwnPropertyDescriptor(mini, "bar");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  Object.defineProperty(mini, "bar", { configurable: true, value: { onPreview: (h: Handler) => { bar.handler = h; return () => { bar.off(); if (bar.handler === h) bar.handler = null; }; } } });
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: {} });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root)); root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  if (oldBar) Object.defineProperty(mini, "bar", oldBar); else delete (mini as { bar?: unknown }).bar;
  vi.restoreAllMocks();
});

const ask = async (action: string, input: Record<string, string | number | boolean> = {}) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector(".bar-dry");
/** Mount and let the view's own start-up reads and writes settle, so what follows counts only the dry run's. */
const mount = async () => {
  await act(() => render(<App />, root));
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};

it("draws a recipe's steps and outlines its card, answers the bar, and takes it away, calling nothing", async () => {
  const call = vi.spyOn(mini, "call").mockResolvedValue({} as never);
  await mount();
  expect(bar.handler).toBeTypeOf("function");
  const calls = call.mock.calls.length;
  const kvWrites = vi.mocked(mini.kv.set).mock.calls.length;
  const drawn = await ask("recipes.run.v1", { id: "inbox-sweep" });
  expect(drawn?.label).toBe("“Inbox sweep” would run 1 step, skip 1, then answer with its prompt");
  expect(strip()?.textContent).toContain("“Inbox sweep” would run. Nothing has run yet.");
  const rows = [...root.querySelectorAll(".bar-dry-steps li")].map((li) => li.textContent);
  expect(rows).toEqual(["RunsFind notes: would run, reading only", "SkippedMail the team: skipped: it asks you first, and the bar can't say yes to it"]);
  expect(root.querySelector(".rc-card.dry-mark")?.textContent).toContain("Inbox sweep");
  expect(root.querySelector(".rc")?.classList.contains("dry")).toBe(true);
  // Nothing in the strip can be pressed.
  expect(strip()?.querySelector("button, a, input, [tabindex]")).toBeNull();
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(root.querySelector(".dry-mark")).toBeNull();
  expect(call.mock.calls.length).toBe(calls);
  expect(vi.mocked(mini.kv.set).mock.calls.length).toBe(kvWrites);
});

it("draws pausing a routine on its row in the Routines tab, and draws nothing for an action it does not dry-run", async () => {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  const call = vi.spyOn(mini, "call").mockResolvedValue({} as never);
  await mount();
  const calls = call.mock.calls.length;
  const drawn = await ask("recipes.routine.pause.v1", { id: "r1" });
  expect(drawn?.label).toMatch(/^“Morning sweep” would stop running on its schedule, so the run due /);
  expect(strip()?.textContent).toContain("“Morning sweep” would pause. Nothing has run yet.");
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can turn it back on, if it has not changed since.");
  expect(root.querySelector(".rc-row.dry-mark")?.textContent).toContain("Morning sweep");
  expect(await ask("recipes.list.v1")).toBeNull();
  // A new ask replaces nothing it did not draw: the pause strip stays until its own end.
  expect(strip()).not.toBeNull();
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(call.mock.calls.length).toBe(calls);
});

it("stops listening when the view goes", async () => {
  await act(() => render(<App />, root));
  expect(bar.handler).not.toBeNull();
  await act(() => render(null, root));
  expect(bar.off).toHaveBeenCalledTimes(1);
  expect(bar.handler).toBeNull();
});
