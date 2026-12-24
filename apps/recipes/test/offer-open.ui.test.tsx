// @vitest-environment happy-dom
// A link that opens a recipe's new-routine sheet filled in (`{recipeId, inputs, routine}`): what is in it, and that nothing is saved until Save.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Routine } from "../src/core";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: [], actions: [], installed: new Set(), error: null, routineError: null, refresh: vi.fn(async () => {}) }) };
});
let root: HTMLElement;
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

async function open(params: Record<string, unknown>) {
  let command: ((c: { name: string; args?: unknown }) => void) | undefined;
  const openView = vi.fn();
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params });
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, openView } });
  vi.spyOn(mini, "call").mockResolvedValue({ entries: [] } as never);
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({} as never);
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); });
  return { save, openView, link: (p: Record<string, unknown>) => act(async () => { command?.({ name: "view.params", args: p }); }) };
}
const sheet = () => root.querySelector<HTMLElement>('[role="dialog"]');
const press = (name: string) => act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)?.click(); });
const nameField = () => [...root.querySelectorAll<HTMLInputElement>("input")].find((i) => root.querySelector(`label[for="${i.id}"]`)?.textContent === "Name");

it("opens the new-routine sheet with the schedule and inputs, and saves only on Save", async () => {
  const t = await open({ recipeId: "tidy-folder", inputs: { folder: "Downloads" }, routine: { label: "Tidy Downloads", schedule: { kind: "days", at: "18:30", days: [6] } } });
  expect(sheet()?.textContent).toContain("New routine");
  expect(nameField()?.value).toBe("Tidy Downloads");
  expect(sheet()?.textContent).toContain("Downloads");
  expect(t.save).not.toHaveBeenCalled();
  await press("Save");
  expect(t.save.mock.calls[0]?.[0] as Routine).toMatchObject({ recipeId: "tidy-folder", label: "Tidy Downloads", inputs: { folder: "Downloads", by: "Kind" }, schedule: { kind: "days", at: "18:30", days: [6] }, enabled: true });
});

it("opens it waiting for what happens, with the answer taken from there", async () => {
  const t = await open({ recipeId: "daily-log", routine: { event: "teamboard.task.done", eventInputs: { text: "title" } } });
  expect(sheet()?.textContent).toContain("Board · A task is done");
  expect(sheet()?.textContent).toContain("Use what the task is called");
  await press("Save");
  expect(t.save.mock.calls[0]?.[0] as Routine).toMatchObject({ schedule: { kind: "event" }, triggerOnEvent: "teamboard.task.done", eventInputs: { text: "title" }, cooldownSec: 60 });
});

it("shows a second link in the same view, unless the person has changed the first", async () => {
  const t = await open({ recipeId: "tidy-folder", inputs: { folder: "Downloads" }, routine: { schedule: { kind: "daily", at: "09:00" } } });
  await t.link({ recipeId: "weekly-wrap-up", routine: { schedule: { kind: "days", at: "17:00", days: [5] } } });
  expect(nameField()?.value).toBe("My week in one note");
  expect(t.openView).not.toHaveBeenCalled();
  const name = nameField();
  await act(async () => { if (name) { name.value = "Mine"; name.dispatchEvent(new Event("input", { bubbles: true })); } });
  await t.link({ recipeId: "daily-log", routine: { event: "teamboard.task.done" } });
  expect(nameField()?.value).toBe("Mine");
  expect(t.openView).toHaveBeenCalledWith(expect.objectContaining({ newInstance: true, params: expect.objectContaining({ recipeId: "daily-log" }) }));
});

it("opens the recipe itself, filled in, when the link says nothing of when", async () => {
  await open({ recipeId: "tidy-folder", inputs: { folder: "Downloads" } });
  expect(sheet()?.textContent).toContain("Downloads");
  expect(sheet()?.textContent).not.toContain("New routine");
});
