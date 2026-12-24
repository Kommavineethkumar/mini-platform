// @vitest-environment happy-dom
// One recipe after another, as the sheets show it.
import { mini } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Recipe, Routine } from "../src/core";
import { FINISHED } from "../src/events";
import { type RoutineRow, api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import { Editor } from "../src/ui/Editor";
import { RoutineSheet } from "../src/ui/RoutineSheet";

const make = (id: string, title: string, o: object = {}) => ({ id, title, description: "", icon: "folder", category: "other", mode: "ask", apps: [], prompt: "", actions: ["files.list.v1"], steps: [{ action: "files.list.v1", input: {} }], inputs: [{ name: "folder", label: "Folder", type: "folder", required: true }], ...o }) as unknown as Recipe;
const tidy = make("tidy", "Tidy a folder"), list = make("list", "List it"), plain = make("plain", "Say hello", { inputs: [] });
const recipes = [tidy, list, plain];
const row = (id: string, recipeId: string, o: object = {}) => ({ id, recipeId, label: id, inputs: {}, schedule: { kind: "event" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o }) as unknown as RoutineRow;
let root: HTMLElement;
const toast = vi.fn();
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); toast.mockClear(); });

async function show(ui: preact.ComponentChild) {
  vi.spyOn(mini, "call").mockResolvedValue({ bots: [], conversations: [], entries: [], folders: [] } as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast, setTitle() {} } });
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(ui, root); await new Promise((r) => setTimeout(r, 0)); });
}
const press = async (name: string) => { const b = [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((x) => x.textContent?.trim() === name || x.getAttribute("aria-label") === name); if (!b) throw new Error(`No “${name}”`); await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const choose = async (value: string) => { const s = [...root.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.value === value)); if (!s) throw new Error(`No choice ${value}`); await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const box = (label: string) => [...root.querySelectorAll("label")].find((l) => l.textContent?.includes(label))?.querySelector<HTMLInputElement>("input[type=checkbox]");
const alert = () => root.querySelector('[role="alert"]')?.textContent;

it("picks what to run after, only if it worked, with the folder of the first one", async () => {
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({} as never);
  await show(<RoutineSheet recipe={list} recipes={recipes} routines={[]} actions={[]} installed={new Set()} onSaved={vi.fn()} onClose={vi.fn()} />);
  await press("When something happens");
  await press("Another recipe has finished");
  expect(root.textContent).not.toContain(FINISHED);
  expect(box("Use the folder the first one worked on")).toBeFalsy(); // nothing is picked yet
  await press("Save");
  expect(alert()).toBe("Choose which recipe or routine it runs after.");
  await choose("r:tidy");
  expect(box("Only if it worked")?.checked).toBe(true);
  expect(box("Use the folder the first one worked on")?.checked).toBe(true);
  await press("Save");
  expect(save.mock.calls[0]?.[0]).toMatchObject({ schedule: { kind: "event" }, triggerOnEvent: FINISHED, after: { recipeId: "tidy", title: "Tidy a folder" }, eventInputs: { folder: "folder" }, cooldownSec: 10 } satisfies Partial<Routine>);
  expect(toast).toHaveBeenLastCalledWith("Routine saved. It runs after “Tidy a folder”");
});

it("offers no folder from a recipe that has none", async () => {
  await show(<RoutineSheet recipe={list} recipes={recipes} actions={[]} installed={new Set()} start={{ event: FINISHED, after: { recipeId: "plain", title: "Say hello" } }} onSaved={vi.fn()} onClose={vi.fn()} />);
  expect(root.textContent).not.toContain("Use the folder");
  await choose("r:tidy");
  expect(box("Use the folder the first one worked on")?.checked).toBe(true);
});

it("refuses a circle at save, and against what is saved by then", async () => {
  const other = row("Listing", "list", { triggerOnEvent: FINISHED, after: { recipeId: "plain", title: "Say hello" } });
  const set = vi.fn();
  await show(<RoutineSheet recipe={plain} recipes={recipes} routines={[other]} actions={[]} installed={new Set()} start={{ event: FINISHED, after: { recipeId: "list", title: "List it" } }} onSaved={vi.fn()} onClose={vi.fn()} />);
  await press("Save");
  expect(alert()).toBe("“List it” already runs after “Say hello”, so the two would start each other and never stop. Pick something else to wait for.");
  vi.spyOn(api, "routines").mockResolvedValue([other]); vi.spyOn(api, "list").mockResolvedValue(recipes); vi.spyOn(mini, "cap").mockImplementation(set);
  await expect(api.saveRoutine(row("x", "plain", { triggerOnEvent: FINISHED, after: { recipeId: "list", title: "List it" } }))).rejects.toThrow("already runs after");
  expect(set).not.toHaveBeenCalled();
});

it("shows what follows in the first recipe's sheet, and keeps “Then do…” under More", async () => {
  const onThen = vi.fn(), onOpen = vi.fn();
  const routines = [row("Listing", "list", { triggerOnEvent: FINISHED, after: { recipeId: "tidy", title: "" } }), row("Friday", "tidy", { schedule: { kind: "daily", at: "09:00" } }), row("Hello", "plain", { enabled: false, triggerOnEvent: FINISHED, after: { routineId: "Friday", title: "" } })];
  await show(<Detail recipe={tidy} allRoutines={routines} onThen={onThen} onOpenRoutine={onOpen} installed={new Set()} onClose={vi.fn()} onEdit={vi.fn()} onRoutine={vi.fn()} />);
  expect([...root.querySelectorAll(".rc-then li")].map((l) => l.textContent)).toEqual(["Then: Listing", "Then: Hello · paused · only after the routine “Friday”"]);
  await act(() => root.querySelector<HTMLElement>(".rc-then button")?.click());
  expect(onOpen).toHaveBeenCalledWith(routines[0]);
  expect(root.textContent).not.toContain("Then do…");
  await press("More for this recipe"); await press("Then do…");
  expect(onThen).toHaveBeenCalled();
});

it("says what follows when the first one is renamed or deleted", async () => {
  await show(<Editor recipe={tidy} actions={[]} routines={[row("Listing", "list", { triggerOnEvent: FINISHED, after: { recipeId: "tidy", title: "" } })]} onSaved={vi.fn()} onClose={vi.fn()} />);
  expect(root.textContent).not.toContain("runs after it");
  const title = root.querySelector<HTMLInputElement>("input") as HTMLInputElement;
  await act(async () => { title.value = "Tidy up"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.textContent).toContain("“Listing” still runs after it, under its new name.");
  await press("Delete recipe");
  expect(document.body.textContent).toContain("“Listing” runs after it. It stays, but won’t start until you pick something else to wait for.");
});
