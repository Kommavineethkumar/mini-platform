// @vitest-environment happy-dom
// "Start a recipe when something happens" (Labs, `labsWhen`) on screen: off, the routine's sheet and the Routines tab are as
// they were; on, what starts it is chosen, its inputs are filled from it, and saving keeps the routine and has the worker
// register it, or leaves nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type RunRecord } from "../src/core";
import type { When } from "../src/when";
import type { RoutineRow } from "../src/ui/api";
import { App } from "../src/ui/App";
import { RoutineSheet } from "../src/ui/RoutineSheet";
import { refill } from "../src/ui/When";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: data.recipes, routines: data.routines, actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});

const recipe: Recipe = {
  id: "review", title: "Review a file", description: "", icon: "code", category: "other", prompt: "Review {{path}}", steps: [], apps: [], actions: [], mode: "read",
  inputs: [{ name: "path", label: "File", type: "path", required: true }, { name: "about", label: "About", type: "text" }, { name: "how", label: "How", type: "choice", options: ["short", "long"], default: "short" }],
};
const FOLDERS: Record<string, string[]> = { "": ["Money", ".git"], Money: ["Money/Invoices"], "Money/Invoices": [] };

let root: HTMLElement;
let settings: Record<string, unknown>;
let kv: Map<string, unknown>;
let log: string[];
let armFails: Error | null;
let files: (path: string) => unknown;
let oldUi: PropertyDescriptor | undefined;
const toast = vi.fn();
const onSaved = vi.fn();
beforeEach(() => {
  settings = { labsWhen: true };
  kv = new Map(); log = []; armFails = null;
  files = (path) => ({ path, entries: [...(FOLDERS[path] ?? []).map((p) => ({ path: p, name: p.split("/").pop(), kind: "dir", hidden: p.startsWith(".") })), { path: "a.txt", name: "a.txt", kind: "file" }] });
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { log.push(`keep ${k}`); kv.set(k, v); }) as never);
  vi.spyOn(mini.kv, "delete").mockImplementation((async (k: string) => { log.push(`drop ${k}`); kv.delete(k); }) as never);
  vi.spyOn(mini, "cap").mockImplementation((async (c: string, op: string, a: { id?: string }) => { log.push(`${c}.${op} ${a.id ?? ""}`.trim()); return { schedule: { id: a.id, nextAt: 1 }, actions: [] }; }) as never);
  vi.spyOn(mini, "call").mockImplementation((async (action: string, input: { id?: string; path?: string }) => {
    if (action === "files.list.v1") return files(input.path ?? "");
    if (action !== "recipes.routine.arm.v1") return { bots: [], conversations: [] };
    log.push(`arm ${input.id}`);
    if (armFails && kv.has(`${KEY.routine}${input.id}`)) { const e = armFails; armFails = null; throw e; }
    return { armed: true };
  }) as never);
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, openView: vi.fn() } });
  root = document.createElement("div"); document.body.append(root);
  toast.mockClear(); onSaved.mockClear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks(); data.routines = []; data.recipes = [];
});
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const row = (when: When | undefined, o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt_a", recipeId: "review", label: "Read invoices", inputs: { path: "{{event.path}}", how: "short" }, schedule: when ? { kind: "event" } : { kind: "daily", at: "09:00" }, ...(when ? { when } : {}),
  tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
} as RoutineRow);
const sheet = async (routine?: RoutineRow, r = recipe) => { await act(() => render(<RoutineSheet recipe={r} routine={routine} actions={[]} installed={new Set()} onSaved={onSaved} onClose={vi.fn()} />, root)); await settle(); };
const nameOf = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No button ${name}`); await act(() => { b.focus(); b.click(); }); await settle(); };
const pick = async (label: string) => { const i = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.querySelector<HTMLInputElement>("input"); if (!i) throw new Error(`No choice ${label}`); await act(() => { i.click(); }); await settle(); };
const sentence = () => document.querySelector('[aria-label="What this routine does"]')?.textContent?.replace(/\s+/g, " ");
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const saved = () => [...kv].filter(([k]) => k.startsWith(KEY.routine)).map(([, v]) => v as RoutineRow)[0];

it("with the lab off the sheet is as it was", async () => {
  settings = {};
  await sheet();
  expect(button("When something happens")).toBeUndefined();
  expect(sentence()).toBeUndefined();
  expect(dialog()).toContain("on a schedule while Mini is open");
});

it("a file in a folder: choose the folder by walking, the file fills the one path input, and it reads as a sentence", async () => {
  await sheet();
  await press("When something happens");
  expect([...document.querySelectorAll('[aria-label="What starts it"] input')]).toHaveLength(4);
  expect(sentence()).toBe("When a file arrives in a folder you chooseDo Review a file");
  // what belongs to a time is gone
  for (const gone of ["Next runs", "Time zone:", "Run missed check-in", "Wait for Focus", "Use a custom schedule", "Event trigger"]) expect(dialog()).not.toContain(gone);
  expect(dialog()).toContain("Files that arrive while Mini is closed do not start it.");
  await press("Save");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Choose a folder.");
  expect(button(".git")).toBeUndefined();
  await press("Money"); await press("Invoices");
  expect(dialog()).toContain("No folders inside Invoices.");
  await press("Up one folder"); await press("Invoices");
  await press("Use Invoices");
  expect(document.activeElement?.textContent).toBe("Change");
  // filled by itself, in words
  expect(document.querySelector(".wh-filled")?.textContent).toBe("The file that arrived");
  expect(button("Run now")).toBeUndefined(); // there would be no file to run on
  await press("Use for About: Its name");
  await press("Save");
  expect(saved()).toMatchObject({ schedule: { kind: "event" }, when: { on: "file", folder: "Money/Invoices" }, inputs: { path: "{{event.path}}", about: "{{event.name}}", how: "short" }, enabled: true });
  expect(saved()).not.toHaveProperty("respectFocus");
  expect(log.filter((l) => l !== "actions.invoke.list")).toEqual([`keep ${KEY.routine}${saved()?.id}`, `arm ${saved()?.id}`]);
  expect(toast).toHaveBeenCalledWith("Routine saved · When a file arrives in Invoices");
});

it("a filled input is cleared with its button, and the cursor stays there", async () => {
  await sheet(row({ on: "file", folder: "" }));
  expect(dialog()).toContain("The workspace folder");
  await press("Clear File");
  expect(document.activeElement?.tagName).toBe("INPUT");
  expect(button("Run now")).toBeTruthy();
  await press("Save");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("File is required.");
  await press("Use for File: The file that arrived");
  expect(nameOf(document.activeElement as Element)).toBe("Clear File");
});

it("an event: how long before, what it offers, and back to a time lets go of it", async () => {
  await sheet();
  await press("When something happens");
  await pick("An event is about to start");
  expect(sentence()).toContain("an event starts in 10 minutes");
  // a file's path means nothing here
  expect(document.querySelector(".wh-filled")).toBeNull();
  expect(button("Use for File: The file that arrived")).toBeUndefined();
  expect(button("Use for About: Who is coming")).toBeUndefined();
  await press("More to use for About");
  await press("Use for About: Who is coming");
  expect(document.querySelector(".wh-filled")?.textContent).toBe("Who is coming");
  await press("At a time");
  expect(document.querySelector(".wh-filled")).toBeNull();
  expect(dialog()).toContain("Next runs:");
  expect(sentence()).toContain("Weekdays 08:30");
});

it("a download says private tabs are left out; an app's event comes from the picker, without the download", async () => {
  await sheet();
  await press("When something happens");
  await pick("A download finishes");
  expect(dialog()).toContain("Never for private tabs.");
  await pick("Something happens in an app");
  expect(dialog()).toContain("Nothing chosen yet");
  expect(dialog()).not.toContain("browser.download.finished");
  await press("A task is given to a botteamboard.task.assigned");
  expect(sentence()).toContain("a task is given to a bot");
});

it("says plainly when there is no folder to choose from", async () => {
  files = () => { throw Object.assign(new Error("no folder is available for this app"), { code: "forbidden", detail: { detail: { reason: "no_workspace_folder" } } }); };
  await sheet();
  await press("When something happens");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("This workspace has no folder yet. Choose one in Files, then come back here.");
  expect(button("Open Files")).toBeTruthy();
  files = () => { throw Object.assign(new Error("No installed app provides files.list.v1."), { code: "not_found" }); };
  await press("Close the folder list"); await press("Choose a folder");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Files is not installed here, so there is no folder to choose from.");
});

it("one the host refuses leaves nothing behind, and an edit goes back to what it was", async () => {
  armFails = new Error("There is no folder Money.");
  await sheet();
  await press("When something happens"); await press("Money"); await press("Use Money"); await press("Save");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("There is no folder Money.");
  expect(saved()).toBeUndefined();
  expect(onSaved).not.toHaveBeenCalled();

  await act(() => render(null, root));
  const timed = row(undefined, { inputs: { path: "a.txt", how: "short" } });
  kv.set(`${KEY.routine}rt_a`, timed); log = [];
  armFails = new Error("There is no folder Money.");
  await sheet(timed);
  await press("When something happens"); await press("Money"); await press("Use Money"); await press("Save");
  expect(kv.get(`${KEY.routine}rt_a`)).toEqual(timed);
  expect(log.at(-1)).toBe("schedule.set rt_a"); // the time it had is back with the host
});

it("a routine made so stays, and can be changed, with the lab off again", async () => {
  settings = {};
  await sheet(row({ on: "file", folder: "Money", match: "*.pdf" }));
  expect(sentence()).toContain("a PDF arrives in Money");
  expect(document.querySelector<HTMLDetailsElement>("details.rc-more")?.open).toBe(true); // it holds "Only files named"
  await press("At a time");
  expect(sentence()).toContain("Weekdays 08:30");
});

it("only a file of its own goes in by itself: not over typed words, and not when there are two to choose from", () => {
  expect(refill(recipe, { path: "", about: "" }, "file").path).toBe("{{event.path}}");
  expect(refill(recipe, { path: "mine.txt" }, "file").path).toBe("mine.txt");
  const two = { ...recipe, inputs: [...recipe.inputs, { name: "other", label: "Other", type: "path" as const }] };
  expect(refill(two, { path: "", other: "" }, "file")).toEqual({ path: "", other: "" });
  expect(refill(recipe, { path: "{{event.path}}", about: "{{event.name}}" }, "download")).toEqual({ path: "", about: "{{event.name}}" });
});

const rec = (o: Partial<RunRecord>): RunRecord => ({ id: "r1", recipeId: "review", at: 1_700_000_000_000, durationMs: 1, via: "event", status: "ok", summary: "Done", steps: [], ...o });
it("the Routines tab says what it waits for, no next run, and why each run started", async () => {
  data.recipes = [recipe];
  data.routines = [row({ on: "file", folder: "Money/Invoices", match: "*.pdf" }, {
    host: { id: "rt_a", nextAt: Date.now() + 60_000, runs: 3, describe: "Calendar schedule", enabled: true },
    history: [rec({ why: { kind: "event", text: "Because a.pdf arrived in Invoices" } }), rec({ id: "r2" }), rec({ id: "r3", via: "manual" })],
  })];
  await act(() => render(<App />, root)); await settle();
  const when = document.getElementById("routine-rt_a-when")?.textContent;
  expect(when).toBe("When a PDF arrives in InvoicesReview a file");
  await press("Show history of Read invoices");
  const lines = [...document.querySelectorAll(".rc-hist .sum")].map((s) => s.textContent);
  expect(lines).toEqual(["DoneBecause a.pdf arrived in Invoices", "Done · started by an event", "Done · run by hand"]);
  await press("More for Read invoices");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).not.toContain("Skip runs…");
});

it("the empty tab says a routine can wait for something, only with the lab on", async () => {
  data.recipes = [recipe];
  await act(() => render(<App />, root)); await settle();
  expect(document.querySelector(".mini-empty")?.textContent).toContain("start when something happens");
  expect(document.querySelectorAll(".rc-tab .btn.primary")).toHaveLength(1);
  await act(() => render(null, root));
  settings = {};
  await act(() => render(<App />, root)); await settle();
  expect(document.querySelector(".mini-empty")?.textContent).not.toContain("something happens");
});
