// @vitest-environment happy-dom
// Flow TAB-30, the views' side: a recipe's row in Mini's sidebar opens that recipe, and a row left saying Running by a
// run that never ended is set right when a view opens.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { SidebarEntry } from "@mini/types";
import { BUILTIN } from "../src/core";
import { RUNNING_STALE_MS } from "../src/sidebar";
import { App } from "../src/ui/App";
import { api } from "../src/ui/api";
import { Sidebar } from "../src/ui/Sidebar";
import { settledRows } from "../src/ui/sidebarRows";

const refresh = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: [], actions: [], installed: new Set(), error: null, routineError: null, refresh }) };
});

const NOW = 50_000_000;
const stale: SidebarEntry = { id: "recipe:standup", kind: "item", title: "Standup", subtitle: "Running", lastActiveAt: NOW - RUNNING_STALE_MS, state: { loading: true, unread: true } };
const live: SidebarEntry = { id: "recipe:watch-page", kind: "item", title: "Watch a page", subtitle: "Running", lastActiveAt: NOW - 1000, state: { loading: true } };
const done: SidebarEntry = { id: "recipe:explain-terminal-error", kind: "item", title: "Explain", subtitle: "Ran", lastActiveAt: NOW - RUNNING_STALE_MS * 2 };

describe("settledRows (pure)", () => {
  it("returns only the running rows too old to be live, without the spinner or the word Running", () => {
    expect(settledRows([stale, live, done, { ...stale, id: "n_1" }], NOW)).toEqual([
      { id: "recipe:standup", kind: "item", title: "Standup", lastActiveAt: NOW - RUNNING_STALE_MS, state: { unread: true } },
    ]);
    expect(settledRows([{ ...stale, state: { loading: true } }], NOW)[0]).not.toHaveProperty("state");
    expect(settledRows([live, done], NOW)).toEqual([]);
  });
});

/** Mount a view with a fake `mini.sidebar`; returns its activate handler and what it upserted. */
async function mount(view: "main" | "sidebar", rows: SidebarEntry[] = []) {
  const handlers = new Map<string, (a: { id: string }) => unknown>();
  const upsert = vi.fn(async (_e: SidebarEntry[]) => 1);
  const openView = vi.fn(async () => ({}));
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: view, instance: "test", slot: view === "main" ? "full-page" : "sidebar-panel", params: {} });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const ui = Object.getOwnPropertyDescriptor(mini, "ui");
  const bar = Object.getOwnPropertyDescriptor(mini, "sidebar");
  if (!ui || !bar) throw new Error("mini.ui and mini.sidebar are own properties");
  const old = { ui, sidebar: bar };
  const toast = vi.fn();
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError() {}, openView } });
  Object.defineProperty(mini, "sidebar", { configurable: true, value: { on: (c: string, fn: never) => { handlers.set(c, fn); return () => handlers.delete(c); }, list: async () => rows, upsert, set: vi.fn(), remove: vi.fn() } });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(view === "main" ? <App /> : <Sidebar />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return {
    root, upsert, openView, toast, handlers,
    activate: async (id: string) => { let out: unknown; await act(async () => { out = await handlers.get("activate")?.({ id }); }); return out; },
    close: async () => { await act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", old.ui); Object.defineProperty(mini, "sidebar", old.sidebar); },
  };
}

afterEach(() => { vi.restoreAllMocks(); refresh.mockClear(); });

describe("Recipes answers its sidebar rows", () => {
  it("the main view opens the recipe a row names, and leaves other ids alone", async () => {
    const v = await mount("main");
    const recipe = BUILTIN[0];
    if (!recipe) throw new Error("no built-in recipe");
    expect(await v.activate(`recipe:${recipe.id}`)).toEqual({ opened: true });
    expect(refresh).toHaveBeenCalled();
    expect(v.root.textContent).toContain(recipe.title);
    expect(await v.activate("n_1")).toEqual({ opened: false });
    await v.close();
    expect(v.handlers.has("activate")).toBe(false); // unsubscribed when the view closes
  });

  it("the sidebar panel hands the recipe to the main view", async () => {
    const v = await mount("sidebar");
    expect(await v.activate("recipe:watch-page")).toEqual({ opened: true });
    expect(v.openView).toHaveBeenCalledWith({ view: "main", params: { recipeId: "watch-page" } });
    await v.close();
  });

  it("a view that opens sets a stale Running row right, and only that row", async () => {
    const v = await mount("main", [stale, live, done]);
    expect(v.upsert).toHaveBeenCalledTimes(1);
    expect(v.upsert.mock.calls[0]?.[0]).toEqual([{ id: "recipe:standup", kind: "item", title: "Standup", lastActiveAt: NOW - RUNNING_STALE_MS, state: { unread: true } }]);
    await v.close();
    const quiet = await mount("sidebar", [live, done]);
    expect(quiet.upsert).not.toHaveBeenCalled();
    await quiet.close();
  });
});

it("does not open a late recipe handoff in the newly selected workspace", async () => {
  const ctx = { workspace: "local:old" };
  vi.spyOn(mini, "context", "get").mockImplementation(() => ctx);
  let finish!: () => void;
  const out: Awaited<ReturnType<typeof api.run>> = { id: "fixture", recipeId: "team-board-standup", at: NOW, durationMs: 1, via: "manual", status: "handoff", steps: [], summary: "Prepared", handoff: { app: "dev.mini.agent", view: "main", params: { prompt: "fixture" } } };
  const run = vi.spyOn(api, "run").mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(out); })).mockResolvedValue(out);
  const v = await mount("sidebar");
  try {
    const control = v.root.querySelector<HTMLButtonElement>('[aria-label="Run Board standup"]');
    if (!control) throw new Error("Run Board standup button missing");
    await act(() => control.click());
    expect(run).toHaveBeenCalledTimes(1);
    ctx.workspace = "local:new";
    await act(async () => { finish(); });
    expect(v.openView).not.toHaveBeenCalled();
    expect(v.toast).not.toHaveBeenCalled();
    await act(async () => control.click());
    expect(v.openView).toHaveBeenCalledTimes(1);
  } finally { await v.close(); }
});
