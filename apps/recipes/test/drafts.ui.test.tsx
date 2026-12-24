// @vitest-environment happy-dom
// Unsaved work in Recipes: a recipe being written has a row in Mini's sidebar and comes back after its view is gone, and a
// row's press, the plus or a hand-off never takes the place of unsaved work.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { SidebarEntry } from "@mini/types";
import { BUILTIN, KEY, type RunOutput } from "../src/core";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { draftKeeper, type KeptDraft } from "../src/ui/drafts";

vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: [], actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});

const URL_RECIPE = "summarise-page";
const OTHER = "watch-page";
/** One whose schedule is set in the routine form ("Watch a web page" has a sheet of its own). */
const ROUTINE = "daily-standup";
const store = new Map<string, unknown>();
const rows = new Map<string, SidebarEntry>();
const openView = vi.fn();
const toast = vi.fn();
const old = { ui: Object.getOwnPropertyDescriptor(mini, "ui"), sidebar: Object.getOwnPropertyDescriptor(mini, "sidebar") };
type Fn = (a: { id?: string }) => unknown;

beforeEach(() => {
  store.clear(); rows.clear(); openView.mockClear(); toast.mockClear();
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => store.get(k)) as never);
  vi.spyOn(mini.kv, "set").mockImplementation(async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); });
  vi.spyOn(mini.kv, "delete").mockImplementation(async (k) => { store.delete(k); });
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, toastError: toast, openView } });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (old.ui) Object.defineProperty(mini, "ui", old.ui);
  if (old.sidebar) Object.defineProperty(mini, "sidebar", old.sidebar);
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 180)); });

/** A main view of Recipes as the shell opens it, over the rows and storage all views share. */
async function view(instance: string, params: Record<string, unknown> = {}) {
  const on = new Map<string, Fn[]>();
  const events = new Map<string, (a: unknown) => void>();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance, slot: "full-page", params });
  vi.spyOn(mini, "on").mockImplementation(((e: string, cb: never) => { events.set(e, cb); return () => {}; }) as never);
  Object.defineProperty(mini, "sidebar", { configurable: true, value: {
    list: async () => [...rows.values()],
    upsert: async (list: SidebarEntry[]) => { for (const e of list) rows.set(e.id, e); return list.length; },
    remove: async (ids: string[]) => { for (const id of ids) rows.delete(id); return ids.length; },
    on: (c: string, fn: Fn) => { on.set(c, [...(on.get(c) ?? []), fn]); return () => on.set(c, (on.get(c) ?? []).filter((x) => x !== fn)); },
  } });
  const root = document.body.appendChild(document.createElement("div"));
  await act(() => render(<App />, root));
  await settle();
  const field = (label: string) => {
    const id = [...root.querySelectorAll("label")].find((l) => l.textContent === label)?.getAttribute("for");
    return root.querySelector<HTMLInputElement>(`[id="${id}"]`);
  };
  return {
    root, field,
    async type(label: string, value: string) {
      const input = field(label);
      if (!input) throw new Error(`no field ${label}`);
      await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await settle();
    },
    async press(text: string) {
      const b = [...document.querySelectorAll("button")].filter((x) => x.textContent === text || x.getAttribute("aria-label") === text).at(-1);
      if (!b) throw new Error(`no button ${text}`);
      await act(async () => { b.click(); });
      await settle();
    },
    /** As the SDK: every listener hears it, the first answer counts. */
    async ask(c: string, id?: string) {
      let out: unknown;
      await act(async () => { for (const fn of on.get(c) ?? []) { const r = await fn({ id }); if (out === undefined) out = r; } });
      await settle();
      return out;
    },
    async handOff(args: Record<string, unknown>) { await act(async () => { events.get("command")?.({ name: "view.params", args }); }); await settle(); },
    async gone() { await act(() => render(null, root)); root.remove(); await settle(); },
  };
}
const draftRow = () => [...rows.values()].find((r) => r.id.startsWith("draft:"));

describe("a recipe being written", () => {
  it("has a row while it is not saved, and comes back in another view after its own is gone", async () => {
    const a = await view("v1");
    expect(await a.ask("create")).toEqual({ ok: true });
    expect(draftRow()).toBeUndefined(); // nothing written yet
    await a.type("Description", "What to cook");
    expect(draftRow()).toMatchObject({ title: "New recipe", subtitle: "Not saved yet", ownerInstance: "v1" });
    await a.type("Title", "Weekly menu");
    const row = draftRow();
    expect(row).toMatchObject({ title: "Weekly menu" });
    expect(row?.state?.loading).toBeUndefined();
    await a.gone();
    const id = row?.id ?? "";
    expect(rows.has(id)).toBe(true);

    const b = await view("v2");
    expect(await b.ask("activate", id)).toEqual({ opened: true });
    expect([b.field("Title")?.value, b.field("Description")?.value]).toEqual(["Weekly menu", "What to cook"]);
    expect(draftRow()).toMatchObject({ id, ownerInstance: "v2" });
    await b.type("What should the agent do?", "Plan seven dinners.");
    const save = vi.spyOn(api, "save").mockImplementation(async (r) => ({ ...r, id: "weekly-menu" }));
    await b.press("Save");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ title: "Weekly menu", description: "What to cook" }));
    expect(draftRow()).toBeUndefined();
    expect([...store.keys()].filter((k) => k.startsWith(KEY.draft))).toEqual([]);
    await b.gone();
  });

  it("opens in a view started for it, and an edit goes on from what was kept", async () => {
    const a = await view("v1", { recipeId: OTHER });
    await a.press("More for this recipe"); await a.press("Edit");
    await a.type("Title", "Watch it");
    expect(draftRow()).toMatchObject({ id: `draft:${OTHER}`, title: "Watch it" });
    await a.gone();
    const b = await view("v2", { draft: OTHER });
    expect(b.field("Title")?.value).toBe("Watch it");
    await b.gone();
    const c = await view("v3", { recipeId: OTHER });
    await c.press("More for this recipe"); await c.press("Edit");
    expect(c.field("Title")?.value).toBe("Watch it");
    await c.press("Cancel"); // discards it
    expect(draftRow()).toBeUndefined();
    expect(store.has(KEY.draft + OTHER)).toBe(false);
    await c.gone();
  });

  it("asks before a close of its row discards it", async () => {
    const a = await view("v1", { edit: "new" });
    await a.type("Title", "Weekly menu");
    const id = draftRow()?.id ?? "";
    expect(await a.ask("close", id)).toEqual({ closed: false });
    expect(document.body.textContent).toContain("Discard this new recipe?");
    await a.press("Keep writing");
    expect(a.field("Title")?.value).toBe("Weekly menu");
    expect(rows.has(id)).toBe(true);
    await a.ask("close", id);
    await a.press("Discard recipe");
    expect(a.field("Title")).toBeNull();
    expect(rows.has(id)).toBe(false);
    await a.gone();
  });

  it("keeps a draft no view shows when its row is closed, and lets a row with no draft go", async () => {
    const a = await view("v1", { edit: "new" });
    await a.type("Title", "Weekly menu");
    await a.gone();
    const id = draftRow()?.id ?? "";
    rows.set("draft:new:gone", { id: "draft:new:gone", kind: "item", title: "Gone" });
    const b = await view("v2");
    expect(await b.ask("close", id)).toEqual({ closed: false });
    expect(toast).toHaveBeenCalledWith("“Weekly menu” is not saved yet. Open it to save or discard it.");
    expect(rows.has(id)).toBe(true);
    expect(await b.ask("activate", "draft:new:gone")).toEqual({ opened: false });
    expect(rows.has("draft:new:gone")).toBe(false);
    await b.gone();
  });
});

describe("a view that holds unsaved work is not taken over", () => {
  it("by a row, the plus or a hand-off, while a recipe is written", async () => {
    const a = await view("v1", { edit: "new" });
    expect(await a.ask("activate", `recipe:${OTHER}`)).toEqual({ opened: true }); // nothing written: opens here
    await a.ask("create");
    await a.type("Title", "Weekly menu");
    expect(await a.ask("activate", `recipe:${OTHER}`)).toEqual({ another: { recipeId: OTHER } });
    expect(await a.ask("activate", "draft:new:d_2")).toEqual({ another: { draft: "new:d_2" } });
    expect(await a.ask("activate", draftRow()?.id)).toEqual({ opened: true });
    expect(await a.ask("create")).toEqual({ another: { edit: "new" } });
    await a.handOff({ recipeId: OTHER, inputs: { url: "https://example.com" } });
    expect(openView).toHaveBeenCalledWith({ view: "main", params: { recipeId: OTHER, inputs: { url: "https://example.com" } }, newInstance: true });
    expect(a.field("Title")?.value).toBe("Weekly menu");
    await a.gone();
  });

  it("while run inputs are typed or a run goes on, and is free again after", async () => {
    const a = await view("v1", { recipeId: URL_RECIPE, inputs: { url: "https://example.com/given" } });
    expect(await a.ask("activate", `recipe:${OTHER}`)).toEqual({ opened: true });
    await a.ask("activate", `recipe:${URL_RECIPE}`);
    const url = () => a.root.querySelector<HTMLInputElement>('input[type="url"]');
    const type = (v: string) => act(() => { const i = url(); if (i) { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); } });
    await type("https://example.com/typed");
    expect(await a.ask("activate", `recipe:${OTHER}`)).toEqual({ another: { recipeId: OTHER } });
    expect(await a.ask("activate", `recipe:${URL_RECIPE}`)).toEqual({ opened: true });
    expect(url()?.value).toBe("https://example.com/typed");
    expect(draftRow()).toBeUndefined();
    await type("");
    expect(await a.ask("activate", `recipe:${OTHER}`)).toEqual({ opened: true });
    await a.gone();

    const b = await view("v2", { recipeId: URL_RECIPE, inputs: { url: "https://example.com" } });
    let end = (_: RunOutput) => {};
    vi.spyOn(api, "actions").mockResolvedValue([]);
    vi.spyOn(api, "run").mockImplementation(() => new Promise((r) => { end = r; }));
    await b.press("Run");
    expect(await b.ask("activate", `recipe:${OTHER}`)).toEqual({ another: { recipeId: OTHER } });
    await act(async () => { end({ id: "r", recipeId: URL_RECIPE, at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Done", steps: [] }); });
    expect(await b.ask("activate", `recipe:${OTHER}`)).toEqual({ opened: true });
    await b.gone();
  });

  it("while a routine's form is changed", async () => {
    vi.spyOn(mini, "settings", "get").mockReturnValue({});
    const a = await view("v1", { recipeId: ROUTINE });
    await a.press("Make it a routine");
    expect(await a.ask("activate", `recipe:${ROUTINE}`)).toEqual({ opened: true }); // as it opened: nothing to lose
    await a.press("Make it a routine");
    await a.type("Name", "Every morning");
    expect(await a.ask("activate", `recipe:${URL_RECIPE}`)).toEqual({ another: { recipeId: URL_RECIPE } });
    expect(a.field("Name")?.value).toBe("Every morning");
    await a.gone();
  });
});

describe("draftKeeper", () => {
  const draft = (title: string): KeptDraft => ({ title, at: 1, form: { title, description: "", icon: "wand", category: "other", mode: "ask", prompt: "", picked: [], inputs: [], steps: [] } });
  it("writes the last words once, reads after what is still to be written, and drops for good", async () => {
    const set = vi.fn(async (k: string, v: unknown) => { store.set(k, v); });
    const k = draftKeeper(() => ({ get: async (key: string) => store.get(key), set, delete: async (key: string) => { store.delete(key); } }) as never, 10_000);
    k.keep("a", draft("A"));
    k.keep("a", draft("A2"));
    expect((await k.read("a"))?.title).toBe("A2");
    expect(set).toHaveBeenCalledTimes(1);
    k.keep("a", draft("A3"));
    await k.drop("a");
    await k.flush();
    expect(await k.read("a")).toBeUndefined();
    store.set(`${KEY.draft}bad`, { title: "x" });
    expect(await k.read("bad")).toBeUndefined();
  });
  it("tells storage that can't be read from a draft that is not there", async () => {
    const k = draftKeeper(() => { throw new Error("offline"); });
    k.keep("a", draft("A"));
    await expect(k.read("a")).rejects.toThrow("offline");
  });
});
