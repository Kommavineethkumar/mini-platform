// @vitest-environment happy-dom
// "Run a recipe on this" from another app, end to end in the view: the picker, the note and folder inputs, Make one, and an
// open view that holds unsaved work. After a run, what it gave comes into view.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, RunOutput } from "../src/core";
import { App } from "../src/ui/App";
import { InputsForm } from "../src/ui/Detail";
import { api } from "../src/ui/api";

const data = vi.hoisted(() => ({ recipes: [] as unknown[] }));
const refresh = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: [], actions: [], installed: new Set(["dev.mini.notes", "dev.mini.files", "dev.mini.agent"]), catalogue: "checked", error: null, routineError: null, refresh }) };
});

const base = { description: "", icon: "note", category: "notes", steps: [], apps: [], actions: [], mode: "ask" } as const;
const SUM: Recipe = { ...base, id: "sum", title: "Sum up a note", description: "Five lines.", prompt: "Read {{note}}", steps: [], apps: [], actions: [], inputs: [{ name: "note", label: "Note", type: "note", required: true }] };
const TIDY: Recipe = { ...base, id: "tidy", title: "Tidy a folder", prompt: "Look in {{where}}", steps: [], apps: [], actions: [], inputs: [{ name: "where", label: "Folder", type: "folder" }] };
const NOTES = [{ id: "n_1", title: "Launch plan" }, { id: "n_2", title: "Groceries" }];
const FOLDERS: Record<string, string[]> = { "": ["docs", "src"], docs: ["docs/plans"], "docs/plans": [] };
const FOR_NOTE = { forThing: { kind: "note", id: "n_1", title: "Launch plan" } };

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
let command: ((c: { name: string; args?: unknown }) => void) | undefined;
const openView = vi.fn();
const call = vi.fn();
beforeEach(() => {
  data.recipes = [SUM, TIDY];
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
  call.mockImplementation(async (action: string, input: { query?: string; path?: string; id?: string }) => {
    if (action === "notes.list.v1") return { notes: NOTES };
    if (action === "notes.search.v1") return { notes: NOTES.filter((n) => n.title.toLowerCase().includes(input.query ?? "")) };
    if (action === "notes.get.v1" && input.id === "n_7") return { note: { id: "n_7", title: "An older note" } };
    if (action === "files.list.v1") return { entries: [...(FOLDERS[input.path ?? ""] ?? []).map((path) => ({ path, kind: "dir" })), { path: "a.md", kind: "file" }] };
    throw new Error(`No ${action}`);
  });
  vi.spyOn(mini, "call").mockImplementation(call as never);
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: [] } as never);
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError() {}, openView } });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks(); vi.clearAllMocks();
});
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async (params: Record<string, unknown>) => {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "t", slot: "full-page", params } as never);
  await act(() => render(<App />, root));
  await settle();
};
const say = async (args: Record<string, unknown>) => { await act(() => command?.({ name: "view.params", args })); await settle(); };
const sheet = (label: string) => document.querySelector<HTMLElement>(`.mini-sheet[aria-label="${label}"]`);
const button = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (b: HTMLElement | undefined | null, what = "") => { if (!b) throw new Error(`Nothing to press ${what}`); await act(() => { b.click(); }); await settle(); };
const field = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label); return document.getElementById(l?.getAttribute("for") ?? ""); };

it("offers only the recipes that take the thing, and choosing one opens it filled in, with nothing run", async () => {
  const run = vi.spyOn(api, "run");
  await open(FOR_NOTE);
  const pick = sheet("Choose a recipe");
  expect(pick?.querySelector(".dh")?.textContent).toContain("Run a recipe on “Launch plan”");
  expect([...(pick?.querySelectorAll(".pk-row") ?? [])].map((r) => r.querySelector(".pk-t")?.textContent)).toEqual(["Sum up a note"]);
  await press(pick?.querySelector<HTMLElement>(".pk-row"));
  expect(sheet("Recipe Sum up a note")).toBeTruthy();
  expect(field("Note")?.textContent).toBe("Launch plan");
  expect(sheet("Recipe Sum up a note")?.querySelector('input:not([type="checkbox"])')).toBeNull(); // no field that shows the id
  expect(run).not.toHaveBeenCalled();
});

it("comes to a view that is already open, and leaves one that holds unsaved work alone", async () => {
  await open({});
  await say({ forThing: { kind: "song", id: "x", title: "Nope" } });
  expect(sheet("Choose a recipe")).toBeNull();
  await say({ params: { forThing: { kind: "folder", path: "docs/plans", title: "plans" } } });
  await press(sheet("Choose a recipe")?.querySelector<HTMLElement>(".pk-row"));
  expect(field("Folder (optional)")?.textContent).toBe("docs/plans");
  await press(button("Clear Folder (optional)"));
  await say(FOR_NOTE);
  expect(openView).toHaveBeenCalledWith({ view: "main", params: FOR_NOTE, newInstance: true });
  expect(sheet("Recipe Tidy a folder")).toBeTruthy();
});

it("none fits yet: Make one starts a recipe with that input, and once saved it opens on the same thing", async () => {
  data.recipes = [TIDY];
  await open(FOR_NOTE);
  expect(sheet("Choose a recipe")?.textContent).toContain("No recipe takes a note yet");
  await press(button("Make one"));
  const editor = sheet("Recipe editor");
  expect(editor?.querySelector("textarea")?.value).toBe("Read the note [Note].");
  const types = [...(editor?.querySelectorAll("select") ?? [])].find((s) => s.value === "note");
  expect([...(types?.options ?? [])].map((o) => o.textContent)).toEqual(["Some text", "A day", "One of my notes", "A folder", "One of a few choices", "A web address", "A file", "A task on the Board", "An event on my Schedule"]);
  const title = field("Title") as HTMLInputElement;
  await act(() => { title.value = "Mine"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  vi.spyOn(api, "save").mockImplementation(async (r) => { data.recipes = [r, TIDY]; return r; });
  await press(button("Save"));
  expect(sheet("Recipe Mine")).toBeTruthy();
  expect(field("Note")?.textContent).toBe("Launch plan");
});

it("an event no recipe takes yet: it says so, and offers to make one that does", async () => {
  await open({ forThing: { kind: "event", id: "e_1", title: "Standup" } });
  expect(sheet("Choose a recipe")?.textContent).toContain("No recipe takes an event yet");
  expect(sheet("Choose a recipe")?.textContent).toContain("Make one that starts from an event.");
  expect(button("Make one")).toBeDefined();
});

const inputs = async (recipe: Recipe, value: Record<string, string>) => {
  let now = value;
  const draw = () => render(<InputsForm recipe={recipe} values={now} onChange={(v) => { now = v; draw(); }} />, root);
  await act(draw);
  await settle();
  return () => now;
};

it("an input of several lines is a box that keeps them", async () => {
  const now = await inputs({ ...SUM, inputs: [{ name: "pages", label: "Web pages", type: "text", multiline: true, required: true }] }, { pages: "" });
  const box = document.querySelector<HTMLTextAreaElement>("textarea");
  expect(document.querySelector(`label[for="${box?.id}"]`)?.textContent).toBe("Web pages");
  await act(() => { if (box) { box.value = "a.example\nb.example"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(now()).toEqual({ pages: "a.example\nb.example" });
});

it("a note is searched by its words and kept as its id; one further back is asked for by name", async () => {
  const now = await inputs(SUM, { note: "n_7" });
  expect(field("Note")?.textContent).toBe("An older note");
  await press(field("Note"));
  const q = document.querySelector<HTMLInputElement>('input[placeholder="Search notes"]');
  await act(() => { if (q) { q.value = "groc"; q.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { await new Promise((r) => setTimeout(r, 230)); });
  expect([...document.querySelectorAll(".tf-row .tf-t")].map((r) => r.textContent)).toEqual(["Groceries"]);
  await press(document.querySelector<HTMLElement>(".tf-row"));
  expect(now()).toEqual({ note: "n_2" });
  expect(field("Note")?.textContent).toBe("Groceries");
  expect(document.querySelector(".tf-row")).toBeNull();
});

it("a folder is found by going into it, one level at a time", async () => {
  const now = await inputs(TIDY, { where: "" });
  await press(field("Folder (optional)"));
  const row = (t: string) => [...document.querySelectorAll<HTMLElement>(".tf-row")].find((r) => r.textContent === t);
  expect(row("Use the whole workspace")).toBeTruthy();
  await press(row("docs"));
  expect(row("Back to the workspace")).toBeTruthy();
  await press(row("plans"));
  expect(document.body.textContent).toContain("No folders in here.");
  await press(row("Use “plans”"));
  expect(now()).toEqual({ where: "docs/plans" });
});

it("without Notes or Files the inputs are plain text fields that say what to type", async () => {
  call.mockRejectedValue(Object.assign(new Error("No app provides it"), { code: "not_found" }));
  const both: Recipe = { ...SUM, inputs: [...SUM.inputs, ...TIDY.inputs] };
  const now = await inputs(both, { note: "", where: "" });
  const note = field("Note") as HTMLInputElement, folder = field("Folder (optional)") as HTMLInputElement;
  expect([note.tagName, folder.tagName]).toEqual(["INPUT", "INPUT"]);
  expect(root.textContent).toContain("Your notes can’t be listed here.");
  await act(() => { folder.value = "docs"; folder.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(now()).toEqual({ note: "", where: "docs" });
});

it("what a run gave comes into view with the steps folded above it, and moves without gliding when less motion is asked for", async () => {
  const seen: unknown[] = [];
  const old = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element, o?: unknown) { seen.push([this.className, o]); };
  try {
    document.documentElement.dataset.motion = "reduced";
    const out: RunOutput = { id: "r", recipeId: "sum", at: 1, durationMs: 1, via: "manual", status: "ok", summary: "Done", steps: [], text: "Five lines" };
    vi.spyOn(api, "run").mockResolvedValue(out);
    await open({ recipeId: "sum", inputs: { note: "n_1" } });
    expect(document.querySelector(".rc-does")).toBeNull();
    await press(button("Run"));
    expect(seen.at(-1)).toEqual(["rc-outcome", { block: "start", behavior: "auto" }]);
    const does = document.querySelector(".rc-does")?.closest("details");
    expect(does?.open).toBe(false);
    expect(does?.querySelector("summary")?.textContent).toBe("What it does");
    expect([...document.querySelectorAll(".mini-sheet .btn.primary")].map((b) => b.textContent)).toEqual(["Run"]);
  } finally { Element.prototype.scrollIntoView = old; delete document.documentElement.dataset.motion; }
});
