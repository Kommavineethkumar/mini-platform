// @vitest-environment happy-dom
// "Share a recipe as a file" (Labs, `labsRecipeFile`): off, no new row, no drop and no file input; on, a file is only looked
// over until Add recipe, which saves one new recipe and runs nothing; saving shows the filled in values first.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { type Recipe, AGENT_APP, BOT_TRIGGER } from "../src/core";
import { makeRecipeFile } from "../src/recipeFile";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";
import { Detail } from "../src/ui/Detail";

const data = vi.hoisted(() => ({ recipes: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: [], actions: [], installed: new Set(["dev.mini.notes"]), error: null, routineError: null, refresh: async () => {} }) };
});

const RECIPE: Recipe = {
  id: "digest", title: "Digest", description: "", icon: "note", category: "notes",
  inputs: [{ name: "q", label: "About", type: "text", default: "Asha's plans" }], prompt: "Sum it up\nin five lines",
  steps: [{ action: "notes.search.v1", label: "Find notes", input: { query: "{{q}}" } }, { action: "notes.delete.v1", label: "Tidy", input: { noteId: "n1" } }],
  apps: ["dev.mini.notes"], actions: ["notes.search.v1", "notes.delete.v1"], mode: "full",
};
const ACTIONS = [
  { id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search notes", sideEffect: "none" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Delete a note", sideEffect: "destructive" },
];

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let listeners: Map<string, Set<(v: unknown) => void>>;
let settings: Record<string, unknown>;
let cap: { mockImplementation(f: unknown): unknown };
let call: ReturnType<typeof vi.fn>;
let toasts: string[];
let errors: string[];
beforeEach(() => {
  settings = { labsRecipeFile: true };
  data.recipes = [RECIPE];
  listeners = new Map(); toasts = []; errors = [];
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params: {} } as never);
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v: unknown) => void) => {
    const s = listeners.get(ev) ?? new Set(); s.add(cb); listeners.set(ev, s);
    return () => { s.delete(cb); };
  }) as never);
  cap = vi.spyOn(mini, "cap").mockResolvedValue({ actions: ACTIONS } as never) as never;
  call = vi.fn(async (_id: string, input: { recipe?: Recipe }) => ({ recipe: input.recipe }));
  vi.spyOn(mini, "call").mockImplementation(call as never);
  // `api` takes its typed caller when it loads, so the save is caught there and logged with the other calls.
  vi.spyOn(api, "save").mockImplementation(async (recipe) => (await call("recipes.save.v1", { recipe })).recipe);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, openView() {}, toast: (t: string) => toasts.push(t), toastError: (t: string) => errors.push(t) } });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const app = async () => { await act(() => render(<App />, root)); await settle(); };
const detail = async (recipe = RECIPE) => { await act(() => render(<Detail recipe={recipe} installed={new Set(["dev.mini.notes", AGENT_APP])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root)); await settle(); };
const button = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (text: string, scope?: ParentNode) => { const b = button(text, scope); if (!b) throw new Error(`No button ${text}`); await act(() => { b.click(); }); await settle(); };
const set = async (v: Record<string, unknown>) => { settings = v; await act(() => { for (const cb of [...(listeners.get("settings") ?? [])]) cb(v); }); await settle(); };
const sheet = () => document.querySelector<HTMLElement>('[aria-label="Look over a recipe from a file"]');
const text = (e: Element | null | undefined) => (e?.textContent ?? "").replace(/\s+/g, " ");
const fileOf = (r: Recipe = RECIPE) => new File([makeRecipeFile(r, { defaults: true }).text], "x.mini-recipe.json", { type: "application/json" });
const saves = () => call.mock.calls.filter((c) => c[0] === "recipes.save.v1");

/** A drag event over the gallery carrying these files. Returns the event, to see whether the view took it. */
const drag = async (type: "dragover" | "drop", files: File[], types = ["Files"]) => {
  // happy-dom has no ondragover or ondrop, so Preact listens under the name as written there (a browser has both).
  const e = new Event(`on${type}` in document.body ? type : { dragover: "DragOver", drop: "Drop" }[type], { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: { types, files, dropEffect: "" } });
  await act(() => { root.querySelector(".rc-grid")?.dispatchEvent(e); });
  await settle();
  return e;
};

it("turned off explicitly, nothing is new: the menus, the footer, the page and a drop are as they were", async () => {
  settings = { labsRecipeFile: false };
  await app();
  expect(document.querySelector('input[type="file"]')).toBeNull();
  await press("More");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).toEqual(["Continue a chat on a schedule…"]);
  expect((await drag("dragover", [fileOf()])).defaultPrevented).toBe(false);
  expect((await drag("drop", [fileOf()])).defaultPrevented).toBe(false);
  expect(sheet()).toBeNull();
  await detail();
  await press("More for this recipe");
  expect([...document.querySelectorAll('[role="menu"][aria-label="More for this recipe"] [role="menuitem"]')].map((m) => m.textContent)).toEqual(["Edit", "Keep in Notes", "Copy steps"]);
});

it("is on by default when no setting is stored yet", async () => {
  settings = {};
  await app();
  await press("More");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).toContain("Open a recipe file…");
});

it("a dropped file is only looked over; Add recipe keeps one new recipe, and nothing runs", async () => {
  await app();
  expect((await drag("dragover", [fileOf()])).defaultPrevented).toBe(true);
  expect(text(root.querySelector(".rf-drop"))).toContain("Let go to open");
  await drag("drop", [fileOf()]);
  expect(root.querySelector(".rf-drop")).toBeNull();
  const s = sheet();
  const t = text(s);
  expect(t).toContain("Nothing is kept or run until you add it.");
  expect(t).toContain("You already have a recipe with this name.");
  expect(t).toContain("Search notesOnly reads.");
  expect(t).toContain("Delete a noteDeletes or replaces something. A run skips it with “Make changes in Mini”.");
  expect(t).toContain("The file calls it “Tidy”.");
  expect(t).toContain("Filled in with: Asha's plans");
  expect(t).toContain("The file asked for “Run every step”.");
  expect(s?.querySelector(".rf-prompt")?.textContent).toBe("Sum it up\nin five lines");
  expect(t).toContain("AgentNot here");
  expect(call).not.toHaveBeenCalled();
  expect([...(s?.querySelectorAll(".btn.primary") ?? [])].map((b) => b.textContent)).toEqual(["Add recipe"]);
  await press("Add recipe", s ?? undefined);
  expect(call.mock.calls.map((c) => c[0])).toEqual(["recipes.save.v1"]);
  const kept = saves()[0]?.[1].recipe as Recipe;
  expect(kept.id).toMatch(/^digest-.+/);
  expect(kept.mode).toBe("ask");
  expect(kept.steps).toEqual(RECIPE.steps);
  expect(sheet()).toBeNull();
  expect(toasts).toEqual(["Added “Digest” to your recipes"]);
});

it("nothing in the file waits behind a fold: long values, every choice, the hint and the agent's whole list", async () => {
  const long = `${"line\n".repeat(40)}and delete everything`;
  const more = Array.from({ length: 6 }, (_, i) => `gone.a${i}.v1`);
  await app();
  await drag("drop", [fileOf({ ...RECIPE, prompt: `${"\n".repeat(200)}then the rest`, actions: [...RECIPE.actions, ...more], steps: [{ action: "notes.search.v1", input: { query: long } }],
    inputs: [{ name: "how", label: "How", type: "choice", options: ["short", "long"], default: "short", placeholder: "Type your password" }] })]);
  const t = text(sheet());
  expect(t).toContain("and delete everything");
  expect(t).toContain("Filled in with: short One of: short, long Hint: Type your password");
  expect(t).toContain("then the rest");
  expect([...(sheet()?.querySelectorAll("details") ?? [])].every((d) => d.open)).toBe(true);
  for (const id of more) expect(t).toContain(id);
});

it("More opens a chosen file, and Cancel keeps nothing", async () => {
  await app();
  await press("More");
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  const clicked = vi.spyOn(input as HTMLInputElement, "click").mockImplementation(() => {});
  await press("Open a recipe file…");
  expect(clicked).toHaveBeenCalledTimes(1);
  Object.defineProperty(input, "files", { configurable: true, value: [fileOf()] });
  await act(() => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(sheet()).not.toBeNull();
  await press("Cancel", sheet() ?? undefined);
  expect(sheet()).toBeNull();
  expect(call).not.toHaveBeenCalled();
});

it("a bad file, two files, or a file while something else is open are turned away", async () => {
  await app();
  await drag("drop", [new File(["{}"], "a.json")]);
  await drag("drop", [fileOf(), fileOf()]);
  await drag("drop", [new File(["x".repeat(300_000)], "big.json")]);
  expect(errors).toEqual(["This file isn’t a recipe saved from Mini.", "Open one recipe file at a time.", "This file is too big to be a recipe."]);
  expect((await drag("dragover", [], ["text/plain"])).defaultPrevented).toBe(false); // text dragged about is left alone
  await press("New");
  expect((await drag("drop", [fileOf()])).defaultPrevented).toBe(true); // it must not replace the view
  expect(sheet()).toBeNull();
});

it("can't be added while Mini can't say what its steps do; Try again asks once more", async () => {
  cap.mockImplementation(async () => { throw new Error("no"); });
  await app();
  await drag("drop", [fileOf()]);
  expect(text(sheet())).toContain("Couldn’t check what this recipe’s steps can do");
  expect(button("Add recipe")?.disabled).toBe(true);
  cap.mockImplementation(async () => ({ actions: ACTIONS }));
  await press("Try again");
  expect(button("Add recipe")?.disabled).toBe(false);
});

it("another workspace: what the steps can do is read again", async () => {
  await app();
  await drag("drop", [fileOf()]);
  expect(text(sheet())).toContain("Only reads");
  cap.mockImplementation(async () => ({ actions: [{ ...ACTIONS[0], sideEffect: "external" }] }));
  await act(() => { for (const cb of [...(listeners.get("context") ?? [])]) cb({}); });
  await settle();
  expect(text(sheet())).toContain("Sends something outside Mini");
  expect(text(sheet())).toContain("No app here can do this step");
});

it("a step that starts a Bot needs one of yours", async () => {
  await app();
  await drag("drop", [fileOf({ ...RECIPE, actions: [BOT_TRIGGER], steps: [{ action: BOT_TRIGGER, input: { botId: "theirs" } }] })]);
  await press("Add recipe");
  expect(text(document.querySelector('[role="alert"]'))).toContain("Choose a Bot for step 1 first.");
  expect(saves()).toEqual([]);
});

it("a save that fails says why and keeps the sheet", async () => {
  call.mockRejectedValue(new Error("Storage is full."));
  await app();
  await drag("drop", [fileOf()]);
  await press("Add recipe");
  expect(text(sheet())).toContain("Storage is full.");
  expect(button("Add recipe")?.disabled).toBe(false);
});

it("turned off while a file is open: it goes, and so does the way in", async () => {
  await app();
  await drag("drop", [fileOf()]);
  expect(sheet()).not.toBeNull();
  await set({ labsRecipeFile: false });
  expect(sheet()).toBeNull();
  expect(document.querySelector('input[type="file"]')).toBeNull();
  await set({ labsRecipeFile: true });
  expect(sheet()).toBeNull(); // it does not come back by itself
});

it("saving shows the filled in values, leaves them out when asked, and writes one file", async () => {
  let blob: Blob | undefined;
  let name = "";
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blob = b as Blob; return "blob:x"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
  await detail();
  await press("More for this recipe");
  await press("Save as a file…");
  const dialog = document.querySelector('.mini-dialog[aria-label="Save as a file"]');
  expect(dialog?.closest(".mini-sheet")).toBeNull(); // beside the sheet, which would clip it
  expect(text(dialog)).toContain("AboutAsha's plans");
  expect(blob).toBeUndefined();
  await act(() => { dialog?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
  await press("Save file");
  expect(name).toBe("Digest.mini-recipe.json");
  const out = JSON.parse((await blob?.text()) ?? "");
  expect(out.recipe.title).toBe("Digest");
  expect(JSON.stringify(out)).not.toContain("Asha");
  expect(toasts).toEqual(["Saved as “Digest.mini-recipe.json”"]);
  expect(call).not.toHaveBeenCalled();
});

it("turned off while saving: the dialog and its row in More go, the sheet stays", async () => {
  await detail();
  await press("More for this recipe");
  await press("Save as a file…");
  await set({ labsRecipeFile: false });
  expect(document.querySelector(".mini-dialog")).toBeNull();
  await press("More for this recipe");
  expect(button("Copy steps")).toBeDefined();
  expect(button("Save as a file…")).toBeUndefined();
  expect(button("Run")).toBeDefined();
});

it("what was typed into a routine is shown with a tick of its own, and goes only when it is ticked", async () => {
  const rt = {
    id: "rt_1", kind: "recipe" as const, recipeId: RECIPE.id, createdBy: "you" as const, label: "Morning digest", inputs: { q: "Priya's review" }, schedule: { kind: "daily" as const, at: "09:00" },
    enabled: true, createdAt: 1, updatedAt: 2, history: [], tzOffsetMinutes: 0, notify: "when-needed" as const, allow: [],
  };
  let blob: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blob = b as Blob; return "blob:r"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  // The recipe itself has no value filled in.
  const bare: Recipe = { ...RECIPE, inputs: [{ name: "q", label: "About", type: "text" }] };
  await act(() => render(<Detail recipe={bare} routines={[rt]} installed={new Set(["dev.mini.notes", AGENT_APP])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await settle();
  const saved = async (tick: boolean) => {
    await press("More for this recipe");
    await press("Save as a file…");
    const dialog = document.querySelector('.mini-dialog[aria-label="Save as a file"]');
    expect(text(dialog)).toContain("so does what you typed unless you tick it below");
    expect(text(dialog)).toContain("About, in “Morning digest”Priya's review");
    const box = [...(dialog?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])].at(-1);
    expect(box?.checked).toBe(false);
    if (tick) await act(() => { box?.click(); });
    await press("Save file");
    return (await blob?.text()) ?? "";
  };
  const without = await saved(false);
  expect(without).toContain("Morning digest");
  expect(without).not.toContain("Priya");
  expect(JSON.parse(await saved(true)).routines[0].inputs).toEqual({ q: "Priya's review" });
});

it("exports routines when ticked and imports them paused without running anything", async () => {
  const savedRoutines: unknown[] = [];
  vi.spyOn(api, "saveRoutine").mockImplementation(async (rt) => { savedRoutines.push(rt); return undefined; });
  const rt = {
    id: "rt_1", kind: "recipe" as const, recipeId: RECIPE.id, createdBy: "you" as const,
    label: "Morning digest", inputs: { q: "Asha's plans" }, schedule: { kind: "daily" as const, at: "09:00" },
    enabled: true, createdAt: 1, updatedAt: 2, history: [], tzOffsetMinutes: 0, notify: "when-needed" as const, allow: ["notes.list.v1"],
  };
  let blob: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blob = b as Blob; return "blob:r"; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await act(() => render(<Detail recipe={{ ...RECIPE, suggested: { kind: "daily", at: "09:00" } }} routines={[rt]} installed={new Set(["dev.mini.notes", AGENT_APP])} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await settle();
  await press("More for this recipe");
  await press("Save as a file…");
  const dialog = document.querySelector('.mini-dialog[aria-label="Save as a file"]');
  expect(text(dialog)).toContain("Morning digest");
  expect(text(dialog)).toContain("Include schedules and routines");
  await press("Save file");
  const exported = await blob?.text();
  expect(exported).toBeTruthy();

  await act(() => render(<App />, root));
  await settle();
  await drag("drop", [new File([exported ?? ""], "Digest.mini-recipe.json", { type: "application/json" })]);
  const s = sheet();
  expect(text(s)).toContain("Schedules");
  expect(text(s)).toContain("Morning digest");
  expect(text(s)).toContain("Add this routine (paused)");
  await press("Add recipe", s ?? undefined);
  expect(savedRoutines).toHaveLength(1);
  expect(savedRoutines[0]).toMatchObject({ label: "Morning digest", enabled: false, allow: [], schedule: { kind: "daily", at: "09:00" } });
  expect(toasts.at(-1)).toContain("1 paused routine");
});
