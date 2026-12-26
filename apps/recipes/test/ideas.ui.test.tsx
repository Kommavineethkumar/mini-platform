// @vitest-environment happy-dom
// "Ideas from what you repeat" in the Recipes tab (Labs, `labsRecipeIdeas`): off, nothing is read, kept or shown; on, the log
// is read once a day, an idea opens the editor filled in with nothing saved, and "Not this one" is remembered and undone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe } from "../src/core";
import { App } from "../src/ui/App";
import { IDEAS_KEY } from "../src/ui/Ideas";
import { api } from "../src/ui/api";
import { Editor } from "../src/ui/Editor";
import { ideaForm } from "../src/ideas";

const text = (k: string) => ({ type: "object", properties: { [k]: { type: "string" } }, required: [k] });
const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local", input: text("text") },
  { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board", title: "Create a team board task", sideEffect: "external", input: text("title") },
  { id: "focus.session.start.v1", appId: "dev.mini.focus", appName: "Focus", title: "Session Start", sideEffect: "local", input: { type: "object", properties: {} } },
];
const data = vi.hoisted(() => ({ recipes: [] as unknown[], actions: [] as unknown[], catalogue: "checked", refresh: vi.fn(async () => {}) }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: [], actions: data.actions, installed: new Set(), error: null, routineError: null, refresh: data.refresh, catalogue: data.catalogue }) };
});

const NOON = new Date(2026, 11, 15, 12).getTime();
const HERE = { workspace: "w1" };
const row = (daysAgo: number, h: number, m: number, action: string, o: object = {}) => ({
  id: `${daysAgo}${h}${m}`, at: new Date(2026, 11, 15 - daysAgo, h, m).getTime(), kind: "action.invoke", action, appId: action.startsWith("notes") ? "dev.mini.notes" : "x", summary: "You: SECRET WORDS", result: "ok", detail: { private: "SECRET WORDS" }, actor: { kind: "user" }, context: HERE, ...o,
});
const HABIT = [1, 3, 5].flatMap((d) => [row(d, 6 + d * 2, 0, "notes.create.v1"), row(d, 6 + d * 2, 2, "teamboard.task.create.v1")]);
const EVENINGS = [1, 2, 4, 6].map((d) => row(d, 20, d, "focus.session.start.v1"));

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let listeners: Map<string, Set<(v: unknown) => void>>;
let settings: Record<string, unknown>;
let context: Record<string, unknown>;
let kv: Map<string, unknown>;
let log: unknown[];
let cap: { mock: { calls: unknown[][] } };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  settings = { labsRecipeIdeas: true }; context = HERE; kv = new Map(); log = [...HABIT];
  data.recipes = BUILTIN; data.actions = ACTIONS; data.catalogue = "checked";
  listeners = new Map();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: {} });
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "context", "get").mockImplementation(() => context as never);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => {
    const s = listeners.get(ev) ?? new Set(); s.add(cb); listeners.set(ev, s);
    return () => { s.delete(cb); };
  }) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => structuredClone(kv.get(k) ?? null)) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }) as never);
  vi.spyOn(mini.kv, "delete").mockImplementation((async (k: string) => { kv.delete(k); }) as never);
  cap = vi.spyOn(mini, "cap").mockImplementation((async (_c: string, _op: string, a: { actor?: string }) => ({ items: a?.actor === "user" ? log : [] })) as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {}, openView() {} } });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks(); vi.useRealTimers();
});
const settle = () => act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
const show = async () => { await act(() => render(<App />, root)); await settle(); };
const again = async () => { await act(() => render(null, root)); await show(); };
const emit = async (ev: string, v: unknown) => { await act(() => { for (const cb of [...(listeners.get(ev) ?? [])]) cb(v); }); await settle(); };
const fold = () => root.querySelector<HTMLDetailsElement>("details.ri");
const lines = () => [...root.querySelectorAll(".ri-line")].map((e) => e.textContent);
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "").startsWith(name));
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No button ${name}`); await act(() => { b.click(); }); await settle(); };
const reads = () => cap.mock.calls.filter(([c]) => c === "activity.read");
const PAIR = "You often create a note, then create a team board task";

it("off, nothing is read, kept or shown", async () => {
  settings = {};
  kv.set(IDEAS_KEY, { day: 1, place: "w1|", ideas: [], skipped: [], open: true });
  await show();
  expect(fold()).toBeNull();
  expect(reads()).toEqual([]);
  expect(vi.mocked(mini.kv.get).mock.calls.some(([k]) => k === IDEAS_KEY)).toBe(false);
  expect(vi.mocked(mini.kv.set).mock.calls.some(([k]) => k === IDEAS_KEY)).toBe(false);
});

it("on, a closed fold holds the habit in plain words, and nothing from the log is shown or kept", async () => {
  await show();
  expect(fold()?.open).toBe(false);
  expect(fold()?.querySelector("summary")?.textContent).toBe("Ideas from what you repeat 1");
  expect(lines()).toEqual([PAIR]);
  expect(root.textContent).not.toContain("SECRET");
  expect(JSON.stringify([...kv])).not.toContain("SECRET");
  expect(root.textContent).not.toContain("notes.create.v1");
});

it("reads the log once a day, over at most two weeks, and only the person's rows and a few presses in apps", async () => {
  await show();
  const first = reads().length;
  expect(first).toBe(4);
  for (const [, op, a] of reads()) { expect(op).toBe("list"); expect((a as { since: number }).since).toBe(NOON - 14 * 86_400_000); expect(["user", "app"]).toContain((a as { actor: string }).actor); }
  await again();
  expect(lines()).toEqual([PAIR]);
  expect(reads()).toHaveLength(first);
  vi.setSystemTime(NOON + 86_400_000);
  await again();
  expect(reads()).toHaveLength(first * 2);
});

it("shows nothing when nothing repeats, when the log can't be read, and while the actions are not known", async () => {
  log = HABIT.slice(0, 2);
  await show();
  expect(fold()).toBeNull();
  kv.clear();
  vi.mocked(mini.cap).mockRejectedValue(new Error("no"));
  await again();
  expect(fold()).toBeNull();
  expect(kv.has(IDEAS_KEY)).toBe(false);
  expect(root.querySelector(".rc-grid")).toBeTruthy();
  data.catalogue = "unavailable";
  const n = reads().length;
  await again();
  expect(reads()).toHaveLength(n);
});

it("Make a recipe opens the editor filled in; nothing is saved, kept as a draft or run until Save", async () => {
  const save = vi.spyOn(api, "save").mockImplementation(async (r) => r);
  const run = vi.spyOn(api, "run");
  await show();
  await press("Make a recipe");
  const editor = document.querySelector<HTMLElement>('[aria-label="Recipe editor"]') as HTMLElement;
  expect(editor.querySelector<HTMLInputElement>("input")?.value).toBe("Create a note, then create a team board task");
  const note = editor.querySelector('[role="note"]')?.textContent;
  expect(note).toContain("Nothing is saved or run until you press Save.");
  expect(note).toContain("Text for step 1, create a note");
  expect(note).toContain("Step 2 sends data out, so it is set to ask you first on every run. For that the recipe is set to “Run every step”");
  expect([...editor.querySelectorAll("details")].find((d) => d.textContent?.startsWith("More options"))?.open).toBe(true);
  expect([...kv.keys()].filter((k) => k !== "device")).toEqual([IDEAS_KEY]);
  expect(save).not.toHaveBeenCalled();
  await press("Save");
  expect(save).toHaveBeenCalledTimes(1);
  const saved = save.mock.calls[0]?.[0] as Recipe;
  expect(saved.steps).toMatchObject([{ action: "notes.create.v1", input: { text: "{{text}}" } }, { action: "teamboard.task.create.v1", ask: true }]);
  expect(run).not.toHaveBeenCalled();
});

it("the filled-in form is no unsaved work of the person's until they change it, and then all of it is", async () => {
  const { form, note } = ideaForm({ id: "a", kind: "time", actions: ["focus.session.start.v1"], times: 4, days: 4, minute: 0 }, ACTIONS as never);
  const onDraft = vi.fn(), onHeld = vi.fn();
  await act(() => render(<Editor draft={form} idea={note} actions={ACTIONS as never} onClose={() => {}} onSaved={() => {}} onDraft={onDraft} onHeld={onHeld} />, root)); await settle();
  expect(onDraft.mock.calls.every(([f]) => f === null)).toBe(true);
  expect(onHeld).toHaveBeenLastCalledWith(false);
  const title = document.querySelector<HTMLInputElement>('[aria-label="Recipe editor"] input') as HTMLInputElement;
  await act(() => { title.value = "Mine"; title.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
  expect(onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Mine", steps: form.steps }));
  expect(onHeld).toHaveBeenLastCalledWith(true);
});

it("closing the editor leaves everything as it was, and an idea goes once a recipe does it", async () => {
  await show();
  await press("Make a recipe");
  await press("Cancel");
  expect(document.querySelector('[aria-label="Recipe editor"]')).toBeNull();
  expect(lines()).toEqual([PAIR]);
  data.recipes = [...BUILTIN, { ...BUILTIN[0], id: "mine", builtin: false, steps: [{ action: "notes.create.v1" }, { action: "teamboard.task.create.v1" }] }];
  await act(() => render(<App />, root)); await settle();
  expect(fold()).toBeNull();
});

it("Not this one is remembered, can be undone at once, and the keyboard stays with it", async () => {
  log = [...HABIT, ...EVENINGS];
  await show();
  expect(lines()).toEqual(["You often start a focus block at about 20:00", PAIR]);
  await press("Not this one: You often create");
  expect(lines()).toHaveLength(1);
  expect(document.activeElement?.getAttribute("aria-label")).toBe(`Undo: ${PAIR}`);
  await press("Undo");
  expect(lines()).toHaveLength(2);
  expect(document.activeElement?.getAttribute("aria-label")).toBe(`Make a recipe: ${PAIR}`);
  await again();
  expect(lines()).toHaveLength(2);
  await press("Not this one: You often create");
  await again();
  expect(lines()).toEqual(["You often start a focus block at about 20:00"]);
  vi.setSystemTime(NOON + 86_400_000);
  await again();
  expect(lines()).toEqual(["You often start a focus block at about 20:00"]); // still put away after the next look
});

it("the fold is remembered open, and makes way for a search or a category", async () => {
  await show();
  await act(() => { const f = fold() as HTMLDetailsElement; f.open = true; f.dispatchEvent(new Event("toggle")); }); await settle();
  await again();
  expect(fold()?.open).toBe(true);
  const search = root.querySelector<HTMLInputElement>(".rc-search input") as HTMLInputElement;
  await act(() => { search.value = "note"; search.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
  expect(fold()).toBeNull();
});

it("turned off while it shows, it goes; turned on, it comes back, without another read", async () => {
  await show();
  const n = reads().length;
  settings = {}; await emit("settings", settings);
  expect(fold()).toBeNull();
  settings = { labsRecipeIdeas: true }; await emit("settings", settings);
  expect(lines()).toEqual([PAIR]);
  expect(reads()).toHaveLength(n);
});

it("what was found in one workspace is not shown in another", async () => {
  await show();
  context = { workspace: "w2" }; await emit("context", context);
  expect(fold()).toBeNull();
  context = HERE; await emit("context", context);
  expect(lines()).toEqual([PAIR]);
});
