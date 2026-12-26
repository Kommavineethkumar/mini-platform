// @vitest-environment happy-dom
// Deleting your own recipe: the routines that run it are paused with a reason first, then the recipe goes; a refusal
// leaves a message. And the Bot list does not call the Agent when it is not installed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Editor } from "../src/ui/Editor";
import { mini } from "@mini/sdk";
import { KEY, type Recipe, type Routine } from "../src/core";
import { api, type RoutineRow } from "../src/ui/api";

const recipe = { id: "mine", title: "Mine", description: "", icon: "wand", category: "notes", mode: "ask", prompt: "x", inputs: [], steps: [], apps: [] } as unknown as Recipe;
const row = (id: string, o: Partial<RoutineRow> = {}): RoutineRow => ({
  id, kind: "recipe", recipeId: "mine", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [],
  enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
} as RoutineRow);

afterEach(() => vi.restoreAllMocks());

function host(deleted = true) {
  const kv = new Map<string, Routine>();
  const calls: string[] = [];
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k)) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: Routine) => { kv.set(k, v); }) as never);
  vi.spyOn(mini, "cap").mockImplementation((async (_c: string, op: string, a: { id: string }) => ({ schedule: { id: a.id, nextAt: 1, runs: 0, describe: "", enabled: false }, op })) as never);
  vi.spyOn(mini, "call").mockImplementation((async (id: string) => { calls.push(id); return { deleted }; }) as never);
  return { kv, calls };
}

describe("api.deleteRecipe", () => {
  it("pauses the running routines with the reason, then deletes", async () => {
    const h = host();
    const n = await api.deleteRecipe(recipe, [row("a"), row("b", { enabled: false }), row("c", { recipeId: "other" })]);
    expect(n).toBe(1);
    expect(h.kv.get(`${KEY.routine}a`)).toMatchObject({ enabled: false, pausedReason: 'The recipe "Mine" was deleted.' });
    expect(h.kv.has(`${KEY.routine}c`)).toBe(false);
    expect(h.calls).toEqual(["recipes.delete.v1"]);
  });
  it("says so when the recipe was already gone", async () => {
    host(false);
    await expect(api.deleteRecipe(recipe, [])).rejects.toThrow("already gone");
  });
});

describe("api.bots", () => {
  it("does not call the Agent when it is not installed", async () => {
    vi.spyOn(mini, "cap").mockResolvedValue({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes" }] } as never);
    const call = vi.spyOn(mini, "call");
    await expect(api.bots()).rejects.toThrow("Agent not available");
    expect(call).not.toHaveBeenCalled();
  });
});
it.each(["cancel", "delete"] as const)("does not repeat recipe deletion after %s", async action => {
  const root = document.body.appendChild(document.createElement("div"));
  const fixture = { ...recipe, actions: [] };
  let finish!: (value: number) => void;
  const response = new Promise<number>(resolve => { finish = resolve; });
  const remove = vi.spyOn(api, "deleteRecipe").mockReturnValue(response);
  const done = vi.fn();
  const originalUI = Object.getOwnPropertyDescriptor(mini, "ui") as PropertyDescriptor;
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast() {} } });
  const button = (scope: ParentNode, name: string) => [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement;
  try {
    await act(() => render(<Editor recipe={fixture} actions={[]} onClose={() => {}} onSaved={() => {}} onDeleted={done} />, root));
    await act(() => button(root, "Delete recipe").click());
    const dialog = root.querySelector('[role="dialog"][aria-label="Delete this recipe?"]') as Element;
    expect(dialog).toBeTruthy();
    const dialogButton = button(dialog, "Delete recipe");
    const cancel = button(dialog, "Cancel");
    await act(() => { if (action === "cancel") cancel.click(); dialogButton.click(); dialogButton.click(); });
    expect(remove).toHaveBeenCalledTimes(action === "cancel" ? 0 : 1);
    await act(async () => { finish(0); await response; });
    expect(done).toHaveBeenCalledTimes(action === "cancel" ? 0 : 1);
  } finally {
    finish(0);
    await act(() => render(null, root));
    root.remove();
    Object.defineProperty(mini, "ui", originalUI);
  }
});

it("retires the canceled recipe editor before a stale Save can fire", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const fixture = { ...recipe, actions: [] };
  const close = vi.fn(), saved = vi.fn();
  const save = vi.spyOn(api, "save").mockResolvedValue(fixture);
  const originalUI = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast() {} } });
  const button = (name: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
  };
  const show = (key: string) => act(() => render(<Editor key={key} recipe={fixture} actions={[]} onClose={close} onSaved={saved} />, root));
  try {
    await show("original");
    const cancel = button("Cancel"), staleSave = button("Save");
    await act(() => { cancel.click(); staleSave.click(); cancel.click(); });
    expect(save).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    await show("fresh");
    await act(() => { const currentSave = button("Save"); currentSave.click(); currentSave.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: fixture.id, title: fixture.title }));
    expect(saved).toHaveBeenCalledExactlyOnceWith(fixture);
  } finally {
    await act(() => render(null, root));
    root.remove();
    if (originalUI) Object.defineProperty(mini, "ui", originalUI);
  }
});

it("honors a lowered recipe mode when Save follows the selection before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const fixture: Recipe = { ...recipe, actions: [], mode: "full" };
  const save = vi.spyOn(api, "save").mockRejectedValue(new Error("Fixture stops after capturing mode"));
  try {
    await act(() => render(<Editor recipe={fixture} actions={[]} onClose={() => {}} onSaved={() => {}} />, root));
    const buttons = [...root.querySelectorAll("button")];
    const read = buttons.find(b => b.textContent?.trim() === "Look only");
    const commit = buttons.find(b => b.textContent?.trim() === "Save");
    if (!read || !commit) throw new Error("Missing Read or Save button");
    expect(read.disabled).toBe(false);
    await act(() => { read.click(); commit.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: fixture.id, mode: "read" }));
  } finally { await act(() => render(null, root)); root.remove(); }
});

it.each(["Title", "Description", "What should the agent do?"])("does not save a recipe while %s is being composed", async label => {
  const root = document.body.appendChild(document.createElement("div"));
  const fixture = { ...recipe, actions: [] };
  const save = vi.spyOn(api, "save").mockResolvedValue(fixture);
  const originalUI = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast() {} } });
  try {
    await act(() => render(<Editor recipe={fixture} actions={[]} onClose={() => {}} onSaved={() => {}} />, root));
    const fieldLabel = [...root.querySelectorAll("label")].find(l => l.textContent === label);
    const field = fieldLabel?.control;
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save");
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || !button) throw new Error("Missing Recipe editor controls");
    await act(() => {
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      field.value = "候補";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
    });
    expect(save).not.toHaveBeenCalled();
    await act(() => {
      field.value = "公開準備";
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await act(() => button.click());
    const key = label === "Title" ? "title" : label === "Description" ? "description" : "prompt";
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ [key]: "公開準備" }));
  } finally {
    await act(() => render(null, root));
    root.remove();
    if (originalUI) Object.defineProperty(mini, "ui", originalUI);
  }
});
