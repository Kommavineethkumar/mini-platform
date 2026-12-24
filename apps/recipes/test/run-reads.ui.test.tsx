// @vitest-environment happy-dom
// After Run: what it wrote is there to read, a second note of the same name can be let go, a missing answer is said at its own
// field with the keyboard there, and Enter runs it once.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RunRecord } from "../src/core";
import { Detail } from "../src/ui/Detail";
import { api } from "../src/ui/api";

const RECIPE: Recipe = {
  id: "today", title: "Today", description: "", icon: "note", category: "notes", inputs: [{ name: "q", label: "About", type: "text", required: true }], prompt: "",
  steps: [{ action: "notes.create.v1", label: "Write the note", input: { text: "{{q}}" } }], apps: ["dev.mini.notes"], actions: ["notes.create.v1"], mode: "ask",
};
const ACTIONS = [{ id: "notes.create.v1", appId: "dev.mini.notes", title: "Create", sideEffect: "local" }, { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete", sideEffect: "destructive" }];
const made = (id: string, at: number): RunRecord => ({
  id, recipeId: "today", at, durationMs: 1, via: "manual", status: "ok", summary: "1/1 steps done",
  steps: [{ action: "notes.create.v1", label: "Write the note", status: "ok", ms: 1, output: { note: { id: `n_${id}`, title: "Thursday", text: "Thursday\n\n## Due\n- Call the plumber" } }, undo: { action: "notes.delete.v1", input: { id: `n_${id}` } }, made: { name: "Thursday", open: { app: "dev.mini.notes", params: { noteId: `n_${id}` } } } }],
});

let root: HTMLElement, trashed: string[], recent: RunRecord[], oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
  recent = [];
  trashed = [];
  vi.spyOn(mini, "call").mockImplementation((async (action: string, input: { id: string }) => {
    if (action !== "notes.get.v1" || trashed.includes(input.id)) throw new Error("That note is in Trash.");
    return { note: { id: input.id } };
  }) as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "on").mockReturnValue(() => {});
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: ACTIONS } as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => (k === KEY.recent ? recent : null)) as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, openView() {} } });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });
const ticks = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
/** Three times: a part that has just come reads what is kept, then asks Notes, each after the one before. */
const settle = async () => { await ticks(); await ticks(); await ticks(); };
const show = async (r = RECIPE) => { await act(() => render(<Detail recipe={r} actions={ACTIONS as never} installed={new Set(["dev.mini.notes"])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(() => { b.click(); }); await settle(); };
const field = () => { const i = document.querySelector<HTMLInputElement>('.mini-sheet input[type="text"]'); if (!i) throw new Error("No field"); return i; };
const type = async (v: string) => { const i = field(); await act(() => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const enter = async () => { await act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };

it("a missing answer is said at its field, with the keyboard there, until it is filled in", async () => {
  const run = vi.spyOn(api, "run");
  await show();
  await press("Run");
  expect(run).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Fill this in first.");
  expect(document.activeElement).toBe(field());
  await type("rent");
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("Enter runs it, and a second Enter on the same words does not run it again", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(made("new", Date.now()) as never);
  await show();
  await type("rent");
  await enter();
  expect(run).toHaveBeenCalledTimes(1);
  await enter();
  expect(run).toHaveBeenCalledTimes(1);
  expect(document.activeElement?.classList.contains("rc-outcome")).toBe(true);
  await type("water");
  await enter();
  expect(run).toHaveBeenCalledTimes(2);
});

it("shows what it wrote, without the title again", async () => {
  vi.spyOn(api, "run").mockResolvedValue(made("new", Date.now()) as never);
  await show(); await type("rent"); await press("Run");
  const paper = document.querySelector(".wrote");
  expect(paper?.getAttribute("aria-label")).toBe("What it wrote in Thursday");
  expect([...paper?.querySelectorAll("[data-line]") ?? []].map((l) => l.textContent)).toEqual(["Due", "Call the plumber"]);
  expect(button("Keep only the new one")).toBeUndefined(); // it is the only one
});

it("lets go of the older note of the same name, and says when it stays", async () => {
  const now = Date.now(), old = made("old", now - 1);
  recent = [old];
  vi.spyOn(api, "run").mockResolvedValue(made("new", now) as never);
  const undo = vi.spyOn(api, "undoRun").mockResolvedValue({ undone: [0], left: [], text: "" });
  await show(); await type("rent"); await press("Run");
  await press("Keep only the new one");
  expect(undo).toHaveBeenCalledWith(old, [0], [0]);
  expect(document.querySelector(".keep1")?.textContent).toBe("The older note is in Trash in Notes.");
  undo.mockRejectedValue(new Error("Notes is not open."));
  await type("water"); await press("Run");
  await press("Keep only the new one");
  expect(document.querySelector(".keep1")?.textContent).toBe("The older note stays. Notes is not open.");
});

it("goes through several one after the other, and does not name one that is in Trash already", async () => {
  const now = Date.now(), olds = ["a", "b", "c"].map((id, i) => made(id, now - 1 - i));
  recent = olds;
  trashed = ["n_b"];
  vi.spyOn(api, "run").mockResolvedValue(made("new", now) as never);
  let going = 0, most = 0;
  const undo = vi.spyOn(api, "undoRun").mockImplementation(async () => { most = Math.max(most, ++going); await Promise.resolve(); going--; return { undone: [0], left: [], text: "" }; });
  await show(); await type("rent"); await press("Run");
  await press("Keep only the new one");
  expect(undo.mock.calls.map(([r]) => r.id)).toEqual(["a", "c"]);
  expect(most).toBe(1); // each marks its run in the same kept list
  expect(document.querySelector(".keep1")?.textContent).toBe("2 older notes are in Trash in Notes.");
});
