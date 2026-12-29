// @vitest-environment happy-dom
// Making a recipe without typing a template, an id or JSON: steps picked by what they do, what they find shown under them while
// nothing is changed, and "Make it my own" on a ready-made one.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import { Editor, type RecipeForm } from "../src/ui/Editor";

const APPS = join(__dirname, "../..");
const ACTIONS: ActionInfo[] = readdirSync(APPS).flatMap((dir) => {
  let m: { id: string; name: string; actions?: ActionInfo[] };
  try { m = JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")); } catch { return []; }
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }));
});
/** The apps the shorter tests pick from: a list of every app's actions takes seconds to draw and search in happy-dom. */
const FEW = ACTIONS.filter((a) => ["dev.mini.platform", "dev.mini.recipes", "dev.mini.notes", "dev.mini.browser"].includes(a.appId));
let root: HTMLElement;
let calls: string[];
let save: { mock: { calls: [Recipe][] } };
let preview = true;
beforeEach(() => {
  calls = []; preview = true;
  vi.spyOn(mini, "settings", "get").mockImplementation(() => ({ labsPractice: preview }) as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  vi.spyOn(mini, "call").mockImplementation((async (id: string) => {
    calls.push(id);
    if (id === "notes.todos.ticked.v1") return { todos: [{ id: "1", noteId: "n", note: "Home", text: "Call the plumber" }], more: false };
    if (id === "recipes.text.list.v1") return { text: "- Call the plumber (in Home)", count: 1, shown: 1 };
    throw new Error(`called ${id}`);
  }) as never);
  save = vi.spyOn(api, "save").mockImplementation(async (r) => r) as never;
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const open = async (o: { recipe?: Recipe; copyOf?: Recipe; onDraft?: (f: RecipeForm | null) => void } = {}, actions = FEW) => { await act(() => render(<Editor {...o} actions={actions} onClose={() => {}} onSaved={() => {}} />, root)); await wait(); };
const all = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const press = async (label: string) => {
  const b = all<HTMLElement>("button, [role=menuitem]").find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label || x.querySelector(".pk-t")?.textContent === label);
  if (!b) throw new Error(`no button ${label}`);
  await act(() => { b.focus(); b.click(); });
  await wait();
};
const type = async (sel: string, value: string) => { const el = all<HTMLInputElement>(sel)[0]; if (!el) throw new Error(sel); await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const alerts = () => all('[role="alert"]').map((x) => x.textContent);

it("makes “list the to-dos I finished in a note and tell me” from five presses and a name", { timeout: 20_000 }, async () => {
  await open({}, ACTIONS);
  await press("Save");
  expect(alerts()).toEqual(["Give the recipe a title."]);
  await type('[aria-label="Recipe editor"] input', "Done this week");
  await press("Save");
  expect(alerts()).toEqual(["Add a step, or write below what the agent should do."]);
  expect(document.activeElement?.textContent).toBe("Add a step");
  await press("Add a step");
  await type(".rc-pick input", "finished todos");
  await press("Find the to-dos I finished");
  await press("Write them in a new note");
  await press("Tell me when it is done");
  expect(all("[data-step]")).toHaveLength(4);
  await wait(420);
  const finds = all("[data-step]").map((c) => c.querySelector(".rc-finds")?.textContent ?? "");
  expect(finds[0]).toContain("It finds 1 now");
  expect(finds[0]).toContain("Call the plumber");
  expect(finds[2]).toContain("How it would look. Nothing is changed yet.");
  expect(finds[2]).toContain("- Call the plumber (in Home)");
  // Only what was checked to read was called, and once each.
  expect(calls).toEqual(["notes.todos.ticked.v1", "recipes.text.list.v1"]);
  await type('[data-step][aria-label^="Step 4"] .rc-tok textarea', "This week is written up.");
  await wait(420);
  expect(calls.filter((c) => c === "notes.todos.ticked.v1")).toHaveLength(1);
  expect(document.querySelector('[aria-label="Recipe editor"]')?.textContent).not.toMatch(/\{\{|\.v1/);
  await press("Save");
  const r = save.mock.calls[0]?.[0];
  expect(r?.actions).toEqual(["notes.todos.ticked.v1", "recipes.text.list.v1", "notes.create.v1", "platform.notify.v1"]);
  expect(r?.steps[0]?.input).toEqual({ since: "{{weekAgoMs}}" });
});

it("reads nothing when a recipe is opened to change, until it is asked to, and never with previews off", async () => {
  const mine: Recipe = { ...(BUILTIN[0] as Recipe), id: "mine", builtin: undefined, inputs: [], prompt: "", actions: ["notes.todos.ticked.v1"], steps: [{ action: "notes.todos.ticked.v1", input: { since: "{{weekAgoMs}}" } }] };
  await open({ recipe: mine });
  await wait(420);
  expect(calls).toEqual([]);
  await press("Show what they find");
  await wait(420);
  expect(calls).toEqual(["notes.todos.ticked.v1"]);
  await act(() => render(null, root));
  preview = false;
  await open({ recipe: mine });
  expect(document.body.textContent).not.toContain("Show what they find");
});

it("what a step was allowed for goes with it, and a step that would be left out says so where it is", async () => {
  await open();
  await type('[aria-label="Recipe editor"] input', "Web");
  await press("Add a step");
  await press("Search the web");
  expect(document.querySelector(".rc-stands")?.textContent).toBe("A run leaves this step out, because it sends something outside Mini. Choose “Run every step” to let it run.");
  await press("Another step…").catch(() => press("Add a step"));
  await press("Find my open to-dos");
  await act(() => all(".rc-step-h")[0]?.click());
  await press("Remove step 1");
  expect(document.querySelector(".rc-stands")).toBeNull();
  await press("Save");
  expect(save.mock.calls[0]?.[0].actions).toEqual(["notes.todos.open.v1"]);
});

it("puts a list in a text as words, with the step that writes it added before", async () => {
  await open();
  await type('[aria-label="Recipe editor"] input', "Mine");
  await press("Add a step");
  await press("Find the to-dos I finished");
  await press("Another step…");
  await press("Write a new note");
  await press("Insert into Text");
  await press("The to-dos from step 1, as a list");
  await press("Save");
  expect(alerts()).toEqual([]);
  expect(save.mock.calls[0]?.[0].steps.map((s) => [s.action, s.input])).toEqual([
    ["notes.todos.ticked.v1", { since: "{{weekAgoMs}}" }],
    ["recipes.text.list.v1", { items: "{{steps.0.output.todos}}", line: "- {{item.text}} (in {{item.note}})" }],
    ["notes.create.v1", { text: "{{steps.1.output.text}}" }],
  ]);
});

it("Make it my own opens a copy with a name to change; the ready-made one and drafts are left alone", async () => {
  const week = BUILTIN.find((r) => r.id === "weekly-wrap-up") as Recipe;
  const own = vi.fn();
  await act(() => render(<Detail recipe={week} installed={new Set()} actions={ACTIONS} onOwn={own} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await press("Make it my own");
  expect(own).toHaveBeenCalledTimes(1);
  await act(() => render(null, root));
  const drafts: unknown[] = [];
  await open({ copyOf: week, onDraft: (f) => drafts.push(f) }, ACTIONS);
  expect(document.querySelector('[aria-label="Recipe editor"]')?.textContent).toContain("A copy of “My week in one note”, which stays as it is.");
  expect(all<HTMLInputElement>('[aria-label="Recipe editor"] input')[0]?.value).toBe("My week in one note (my copy)");
  expect(drafts).toEqual([null]);
  await press("Save");
  const r = save.mock.calls[0]?.[0];
  expect(r).toMatchObject({ id: "my-week-in-one-note-my-copy", steps: week.steps, suggested: week.suggested, actions: week.actions });
  expect(r?.builtin).toBeUndefined();
});
