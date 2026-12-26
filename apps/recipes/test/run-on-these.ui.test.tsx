// @vitest-environment happy-dom
// "Run a recipe on these" in the view: the choice, the ticked list, a preview for each, the runs, and all of it undone in one go.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RunOutput, type RunRecord } from "../src/core";
import { withUndone } from "../src/runDid";
import { App } from "../src/ui/App";
import { api } from "../src/ui/api";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], actions: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: [], actions: data.actions, installed: new Set(["dev.mini.notes", "dev.mini.files"]), catalogue: "checked", error: null, routineError: null, refresh: async () => {} }) };
});
const base = { icon: "copy", category: "other", prompt: "", mode: "ask", apps: ["dev.mini.files"] } as const;
const COPY: Recipe = { ...base, id: "copy", title: "Copy a file", description: "Copies one.", apps: ["dev.mini.files"], actions: ["files.copy.v1"], steps: [{ action: "files.copy.v1", label: "Copy it", input: { path: "{{file}}" } }], inputs: [{ name: "file", label: "File", type: "path", required: true }] };
const ALL: Recipe = { ...COPY, id: "all", title: "Copy them all", inputs: [{ name: "files", label: "Files", type: "path", multiline: true, required: true }] };
const ASKS: Recipe = { ...COPY, id: "asks", title: "Send a file", steps: [{ action: "files.copy.v1", label: "Send it", ask: true }] };
data.actions = [{ id: "files.copy.v1", appId: "dev.mini.files", title: "Copy", sideEffect: "local" }, { id: "files.trash.v1", appId: "dev.mini.files", title: "Trash", sideEffect: "destructive" }];
const files = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "file", path: `docs/${i}.md`, title: `${i}.md` }));

let root: HTMLElement, store: Map<string, unknown>, oldUi: PropertyDescriptor | undefined, order: string[];
beforeEach(() => {
  data.recipes = [COPY, ALL, ASKS]; store = new Map(); order = [];
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "call").mockRejectedValue(new Error("none") as never);
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: [] } as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => store.get(k) ?? null) as never);
  (vi.spyOn(mini.kv as { getPrefix: () => unknown }, "getPrefix")).mockImplementation((async (p: string) => [...store].filter(([key]) => key.startsWith(p)).map(([key, value]) => ({ key, value }))) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  vi.spyOn(api, "actions").mockResolvedValue(data.actions as never);
  vi.spyOn(api, "run").mockImplementation(async (id, inputs, _h, _c, _t, list) => {
    if (inputs.file === "docs/1.md") throw new Error("It is gone.");
    const run: RunOutput = { id: `run_${list?.n ?? "x"}`, recipeId: id, at: Date.now(), durationMs: 1, via: "manual", status: "ok", summary: "1/1 steps done", ...(list ? { list } : {}),
      steps: [{ action: "files.copy.v1", label: "Copy it", status: "ok", ms: 1, output: { path: "x" }, undo: { action: "files.trash.v1", input: { path: `${inputs.file} copy` } } }] };
    if (list) store.set(KEY.listRuns + id, [run, ...((store.get(KEY.listRuns + id) ?? []) as RunRecord[])]);
    return run;
  });
  vi.spyOn(api, "undoRun").mockImplementation(async (run, steps, confirmed) => {
    order.push(`${run.id} ${steps} ${confirmed}`);
    store.set(KEY.listRuns + run.recipeId, (store.get(KEY.listRuns + run.recipeId) as RunRecord[]).map((r) => (r.id === run.id ? withUndone(r, steps, [], 1) : r)));
    return { undone: steps, left: [], text: "" };
  });
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {}, openView() {} } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(() => render(null, root)); root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async (forThings: unknown) => {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: { forThings } } as never);
  await act(() => render(<App />, root)); await settle();
};
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t || b.getAttribute("aria-label") === t);
const press = async (t: string) => { const b = button(t) ?? [...document.querySelectorAll<HTMLElement>(".pk-row")].find((r) => r.querySelector(".pk-t")?.textContent === t); if (!b) throw new Error(`Missing ${t}`); await act(() => { b.click(); }); await settle(); };
const words = () => [...document.querySelectorAll(".rlist-word")].map((w) => w.textContent);
const ticks = () => [...document.querySelectorAll<HTMLInputElement>('.pkl input[type="checkbox"]')];

it("says what was left out, offers what takes all of them, and names what takes only one at a time", async () => {
  await open({ things: files(3), left: [{ why: "closed", n: 1 }] });
  expect(document.body.textContent).toContain("Run a recipe on 3 files");
  expect(document.body.textContent).toContain("1 may hold passwords or keys, so it was left out.");
  expect([...document.querySelectorAll(".pk-row")].map((r) => [r.querySelector(".pk-t")?.textContent, r.querySelector(".pk-d")?.textContent])).toEqual([["Copy them all", "Takes all of them in one run"], ["Copy a file", "Runs 3 times, once for each"]]);
  expect(document.querySelector(".pk-one")?.textContent).toContain("Send a file. “Send it” asks you first");
});

it("runs once for each ticked one, goes on past a failure, and undoes the whole of it after one question, the last first", async () => {
  await open({ things: files(4) });
  await press("Copy a file");
  expect(ticks()).toHaveLength(4);
  await act(() => { ticks()[2]?.click(); });
  await press("Test run");
  expect(document.querySelector(".pr-line")?.textContent).toBe("Would make 3 copies. Nothing has changed yet.");
  expect(document.querySelector(".pkl")?.textContent).toContain("0.mdWould make 1 copy.");
  expect(api.run).not.toHaveBeenCalled();
  await press("Run on 3 files");
  expect(vi.mocked(api.run).mock.calls.map((c) => c[1])).toEqual([{ file: "docs/0.md" }, { file: "docs/1.md" }, { file: "docs/3.md" }]);
  expect(words()).toEqual(["Done", "Failed", "Done"]);
  expect(document.querySelector(".rlist-rows")?.textContent).toContain("0.md");
  await press("Undo all 2");
  expect(document.body.textContent).toContain("Undoing deletes something for “3.md”, “0.md”.");
  expect(api.undoRun).not.toHaveBeenCalled();
  await press("Undo all 2");
  expect(order).toEqual(["run_2 0 0", "run_0 0 0"]);
  expect(words()).toEqual(["Undone", "Failed", "Undone"]);
  expect(button("Undo all 2")).toBeUndefined();
});

it("one that takes several gets the ticked ones in one run", async () => {
  await open({ things: files(3) });
  await press("Copy them all");
  await act(() => { ticks()[0]?.click(); });
  await press("Run");
  expect(vi.mocked(api.run).mock.calls.map((c) => c.slice(0, 2))).toEqual([["all", { files: "docs/1.md\ndocs/2.md" }]]);
});

it("a mix nothing takes together goes on with one kind of them", async () => {
  await open({ things: [...files(2), { kind: "folder", path: "docs", title: "docs" }] });
  expect(document.body.textContent).toContain("No recipe takes 2 files and 1 folder together yet");
  await press("Use only the 2 files");
  expect(document.querySelectorAll(".pk-row")).toHaveLength(2);
});

it("the last list can be looked at and undone after the sheet was closed", async () => {
  await open({ things: files(1) });
  await press("Copy a file"); await press("Run on 1 file"); await press("Close");
  await act(() => render(null, root));
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: { recipeId: "copy" } } as never);
  await act(() => render(<App />, root)); await settle();
  await press("See it or undo it");
  expect(words()).toEqual(["Done"]);
  expect(button("Undo it")).toBeTruthy();
  await press("Back");
  expect(button("Run")).toBeTruthy();
});
