// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe } from "../src/core";
import { api } from "../src/ui/api";
import { Editor, type RecipeForm } from "../src/ui/Editor";
import type { EarlierVersion } from "../src/versions";

const recipe: Recipe = { id: "mine", title: "Mine", description: "", icon: "wand", category: "notes", mode: "ask", prompt: "New words", inputs: [], steps: [], apps: [], actions: [] };
const old: EarlierVersion = { recipe: { ...recipe, title: "Old", prompt: "Old words", mode: "read" }, replaced: { at: Date.now() - 1000, by: "agent" }, differs: ["title", "what the agent does", "mode"] };
let root: HTMLElement;
const onDraft = vi.fn<(f: RecipeForm | null) => void>();
const oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
beforeEach(() => { onDraft.mockReset(); Object.defineProperty(mini, "ui", { configurable: true, value: { toast() {} } }); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); if (oldUi) Object.defineProperty(mini, "ui", oldUi); vi.restoreAllMocks(); });
const wait = () => new Promise<void>((r) => setTimeout(r, 0));
const find = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim().startsWith(name));
const press = (name: string) => act(async () => { const b = find(name); if (!b) throw new Error(`no ${name}`); b.click(); await wait(); });
const words = () => ({ title: root.querySelector("input")?.value, prompt: root.querySelector("textarea")?.value });
const type = (v: string) => act(() => { const t = root.querySelector("textarea"); if (!t) throw new Error("no prompt"); t.value = v; t.dispatchEvent(new Event("input", { bubbles: true })); });
const show = async (versions: () => Promise<EarlierVersion[]>) => {
  vi.spyOn(api, "versions").mockImplementation(versions);
  await act(async () => { render(<Editor recipe={recipe} actions={[]} onClose={() => {}} onSaved={() => {}} onDraft={onDraft} />, root); await wait(); });
  await act(wait);
};

it("has no fold when there is no earlier version, or they can't be read", async () => {
  await show(async () => []);
  expect(root.textContent).not.toContain("Earlier versions");
  await act(() => render(null, root));
  await show(async () => { throw new Error("no storage"); });
  expect(root.textContent).not.toContain("Earlier versions");
});

it("Use this version puts its words in the editor without saving, and Save saves them", async () => {
  const save = vi.spyOn(api, "save").mockResolvedValue(recipe);
  await show(async () => [old]);
  expect(root.querySelector(".rd li")?.textContent).toMatch(/^Before the change today \d\d:\d\d by the agentDifferent from now: title, what the agent does and modeUse this version$/);
  await press("Use this version");
  expect(words()).toEqual({ title: "Old", prompt: "Old words" });
  expect(save).not.toHaveBeenCalled();
  expect(onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: "Old words" })); // held and kept like any other change
  expect(document.activeElement?.textContent).toContain("Save to use it from now on.");
  await press("Save");
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "mine", title: "Old", prompt: "Old words", mode: "read" }));
});

it("Go back brings back what was typed before, and the note goes once the version is changed by hand", async () => {
  await show(async () => [old]);
  await type("Half a sentence");
  await press("Use this version"); await press("Use this version"); // pressed again, it still goes back to the person's own words
  await press("Go back to what you had");
  expect(words()).toEqual({ title: "Mine", prompt: "Half a sentence" });
  expect(find("Go back")).toBeUndefined();
  expect(document.activeElement).toBe(root.querySelector("input"));
  await press("Use this version");
  await type("Old words, and more");
  expect(find("Go back")).toBeUndefined();
  expect(words().prompt).toBe("Old words, and more");
});
