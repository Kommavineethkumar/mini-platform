// @vitest-environment happy-dom
// "Go on with the rest" (src/listRest.ts): a list closed part way keeps the things that did not run, and goes on with them
// later without running any twice. The sheet here runs against the real worker, over one store.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RunOutput } from "../src/core";
import { LIST_RAN, type ListRest, backTo, readRest, restOfList } from "../src/listRest";
import { api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const LISTED = [{ id: "notes.create.v1", appId: "dev.mini.notes", title: "Create note", sideEffect: "local" as const }];
const RECIPE: Recipe = {
  id: "save", title: "Save", description: "", icon: "wand", category: "browser", prompt: "", createdAt: 1,
  inputs: [{ name: "what", label: "What", type: "text", required: true }, { name: "tag", label: "Tag", type: "text" }],
  steps: [{ action: "notes.create.v1", label: "Save a note", input: { text: "{{what}} {{tag}}" } }], apps: ["dev.mini.notes"], actions: ["notes.create.v1"], mode: "ask",
};
let f: ReturnType<typeof fakeCtx>, root: HTMLElement, project: string, hold: { at: string; go: () => void; gone: Promise<void> } | null, oldUi: PropertyDescriptor | undefined;
const saved = () => f.invoked.map((i) => String(i.input.text).trim());
const rest = () => readRest(f.store.get(KEY.listRest + RECIPE.id));
beforeEach(async () => {
  project = "p1"; hold = null;
  f = fakeCtx({ actions: LISTED, cas: true, invoke: async (_a, input) => { if (hold && String(input.text).startsWith(hold.at)) await hold.gone; if (String(input.text).startsWith("bad")) throw new Error("No."); return { id: "n", undo: { action: "notes.create.v1", input: {} } }; } });
  f.store.set(KEY.recipe + RECIPE.id, RECIPE);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "context", "get").mockImplementation(() => ({ workspace: "w1", project }) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => structuredClone(f.store.get(k)) ?? null) as never);
  (vi.spyOn(mini.kv as { getPrefix: () => unknown }, "getPrefix")).mockImplementation((async (p: string) => [...f.store].filter(([key]) => key.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) }))) as never);
  vi.spyOn(mini.kv, "set").mockImplementation(async (k, v) => { f.store.set(k, structuredClone(v)); });
  vi.spyOn(mini.kv, "delete").mockImplementation(async (k) => { f.store.delete(k); });
  vi.spyOn(api, "actions").mockResolvedValue(LISTED);
  vi.spyOn(api, "run").mockImplementation(async (id, inputs, _h, _c, fromTeam, list) => worker["recipes.run.v1"]({ id, inputs, ...(fromTeam?.length ? { fromTeam } : {}), ...(list ? { list } : {}) }, f.ctx) as Promise<RunOutput>);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {} } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });

const settle = () => act(async () => { for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 0)); });
const show = async (recipe = RECIPE) => { await act(() => render(<Detail recipe={recipe} installed={new Set(["dev.mini.notes"])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };
const gone = async () => { await act(() => render(null, root)); await settle(); };
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => { const b = button(t); if (!b) throw new Error(`Missing ${t}: ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
/** Holds the run of this thing until `go`. */
const holdAt = (at: string) => { let go = () => {}; const gone = new Promise<void>((ok) => { go = ok; }); hold = { at, go, gone }; return hold; };
const start = async (values: string[]) => {
  await show(); await press("Run for a list…");
  await act(() => { const a = root.querySelector("textarea"); if (!a) throw new Error("No field"); a.value = values.join("\n"); a.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(`Run ${values.length} times`);
};
const last = () => root.querySelector(".rlist-last")?.textContent ?? "";

it("goes on with the ones that did not run, once each, and says that the one going on may not have finished", async () => {
  const h = holdAt("c");
  await start(["a", "b", "c", "d", "e"]);
  expect(saved()).toEqual(["a", "b", "c"]);
  await gone(); // closed while c runs, and its run is never heard of again
  await show();
  expect(last()).toContain("Last list: 2 of 5 done");
  expect(last()).toContain("“c” had started when the list was closed, and may or may not have finished.");
  hold = null;
  await press("Go on with the rest");
  expect(saved()).toEqual(["a", "b", "c", "d", "e"]);
  expect(root.querySelector(".rlist-line")?.textContent).toContain("4 done, 1 may have run");
  expect(root.textContent).toContain("Look before you run it again.");
  // It finished after all: nothing is left, and nothing of the values is kept.
  h.go(); await settle(); await gone(); await show();
  expect(last()).toContain("Last list: 5 done");
  expect(button("Go on with the rest")).toBeUndefined();
  expect(f.store.has(KEY.listRest + RECIPE.id)).toBe(false);
});

it("runs the one that may have finished again only on the person's word", async () => {
  holdAt("b");
  await start(["a", "b", "c"]);
  await gone(); hold = null; await show();
  await press("See it or undo it");
  expect([...root.querySelectorAll(".rlist-word")].map((w) => w.textContent)).toEqual(["Done", "May have run", "Not run"]);
  expect(saved()).toEqual(["a", "b"]);
  await press("Run it again");
  expect(saved()).toEqual(["a", "b", "b"]);
  await press("Run the one left");
  expect(saved()).toEqual(["a", "b", "b", "c"]);
  expect(f.store.has(KEY.listRest + RECIPE.id)).toBe(false);
});

it("never runs a thing twice when two windows go on with the same list", async () => {
  holdAt("b");
  await start(["a", "b", "c", "d"]);
  const id = rest()?.id ?? "";
  // Another window takes c; this one comes to it after.
  await worker["recipes.run.v1"]({ id: RECIPE.id, inputs: { what: "c" }, list: { id, n: 2, name: "c" } }, f.ctx);
  await act(async () => hold?.go()); await settle();
  expect(saved()).toEqual(["a", "b", "c", "d"]);
  expect(root.textContent).toContain(LIST_RAN);
});

it("does not go on after the recipe changed, or in another project, and says why", async () => {
  holdAt("a");
  await start(["a", "b"]);
  await gone(); hold = null;
  await show({ ...RECIPE, mode: "full" });
  await press("Go on with the rest");
  expect(root.textContent).toContain("The recipe changed since, so the rest can’t go on.");
  await gone(); project = "p2"; await show();
  await press("Go on with the rest");
  expect(root.textContent).toContain("This list was started in another project.");
  expect(saved()).toEqual(["a"]);
});

it("keeps no value that holds a secret, says so, and lets go of all of it with the recipe", async () => {
  holdAt("a");
  await start(["a", "password=hunter22", "c"]);
  expect(JSON.stringify([...f.store.values()])).not.toContain("hunter22");
  await gone(); hold = null; await show();
  await press("Go on with the rest");
  expect(saved()).toEqual(["a", "c"]);
  expect(root.textContent).toContain("1 did not run and is not kept, because it is very long or looks like it holds a password or a key.");
  await worker["recipes.delete.v1"]({ id: RECIPE.id }, f.ctx);
  expect(f.store.has(KEY.listRest + RECIPE.id)).toBe(false);
});

it("a failed one can be tried again, and a new list takes the place of the rest", async () => {
  await start(["a", "bad"]);
  await press("Try the one that failed again");
  expect(saved()).toEqual(["a", "bad", "bad"]);
  await gone();
  holdAt("x"); await start(["x", "y"]);
  await gone(); hold = null; await show();
  expect(last()).toContain("Last list: 0 of 2 done");
  expect(rest()?.items.map((i) => i.value)).toEqual(["y"]);
});

describe("what is kept", () => {
  const o = { id: "l", at: 1, what: "w", place: "p", fromTeam: ["tag"] };
  it("keeps what is the same once, who it is from, and nothing of a list whose shared input is a secret", () => {
    const items = ["a", "b"].map((value) => ({ value, inputs: { what: value, tag: "work" } }));
    expect(restOfList(RECIPE, items, o)).toMatchObject({ of: 2, same: { tag: "work" }, items: [{ n: 0, inputs: { what: "a" } }, { n: 1, inputs: { what: "b" } }], lost: [], fromTeam: ["tag"] });
    const secret = restOfList({ ...RECIPE, inputs: [...RECIPE.inputs, { name: "door", label: "Door code", type: "text" }] }, items.map((i) => ({ ...i, inputs: { ...i.inputs, door: "4412" } })), o);
    expect(secret).toMatchObject({ same: {}, items: [], lost: [0, 1] });
    expect(JSON.stringify(secret)).not.toContain("4412");
    expect(restOfList(RECIPE, items.map((i) => ({ ...i, inputs: { ...i.inputs, what: "x".repeat(150_000) + i.value } })), o).lost).toEqual([1]);
  });
  it("reads nothing out of what is not one", () => {
    const good: ListRest = restOfList(RECIPE, [{ value: "a", inputs: { what: "a" } }], o);
    expect(readRest(good)).toEqual(good);
    for (const bad of [null, "x", {}, { ...good, v: 2 }, { ...good, items: [{ n: 0 }] }, { ...good, items: [{ n: 0, value: "a", inputs: { what: 1 } }] }, { ...good, lost: ["a"] }]) expect(readRest(bad)).toBeNull();
    expect(backTo(null, "x")).toBeNull();
  });
});
