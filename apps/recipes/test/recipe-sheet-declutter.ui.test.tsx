// @vitest-environment happy-dom
// The recipe sheet at rest: steps in plain words with the app tiles beside them, the existing "Get" row when an app has no listed actions,
// and the agent's prompt with the background choice folded under "More options" (still in the DOM, so still reachable).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { AGENT_APP, type Recipe } from "../src/core";
import { Detail } from "../src/ui/Detail";

const NOTES = "dev.mini.notes";
const RECIPE: Recipe = {
  id: "note-it", title: "Note it", description: "", icon: "note", category: "notes", inputs: [],
  prompt: "Write a short note about today.",
  steps: [{ action: "notes.create.v1", label: "Create a note", input: {}, ask: true }],
  apps: [NOTES], actions: ["notes.create.v1", "notes.update.v1"], mode: "ask",
};

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: [] });
  oldUi = Object.getOwnPropertyDescriptor(mini, "ui");
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (oldUi) Object.defineProperty(mini, "ui", oldUi);
  vi.restoreAllMocks();
});

const show = async (installed: Set<string>) => {
  await act(() => render(<Detail recipe={RECIPE} installed={installed} catalogue="checked" onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await act(async () => { await Promise.resolve(); });
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Recipe Note it"]');
  if (!dialog) throw new Error("Missing the recipe sheet");
  return dialog;
};
const buttonTexts = (scope: ParentNode) => [...scope.querySelectorAll("button")].map((b) => b.textContent?.trim());

it("with every app installed, shows no Get button and no Connected pill; the tiles carry the app names", async () => {
  const dialog = await show(new Set([NOTES, AGENT_APP]));
  expect(buttonTexts(dialog).some((t) => t?.startsWith("Get "))).toBe(false);
  expect(dialog.textContent).not.toContain("Connected");
  expect(dialog.querySelector('[aria-label="Apps this recipe uses"]')).toBeNull();
  expect(dialog.querySelector('.rc-tile[title="Notes"]')).toBeTruthy();
  // What it may do is said in words; the mode's name is in the title.
  expect(dialog.querySelector('[title="Make changes in Mini"]')?.textContent).toBe("Can change things in Mini. Sending something out or deleting waits for your OK.");
  expect(dialog.querySelector(".rc-mode")?.textContent).not.toContain("Make changes in Mini");
  // The footer keeps what most people came for, and every other action is one press away in More.
  expect(buttonTexts(dialog.querySelector(".df") ?? dialog)).toEqual(["", "Make it a routine", "Run"]);
  await act(() => { dialog.querySelector<HTMLButtonElement>('button[aria-label="More for this recipe"]')?.click(); });
  expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).toEqual(["Edit", "Keep in Notes", "Copy steps", "Save as a file…"]);
});

it("when no actions are listed for an app, offers Get without claiming it is uninstalled", async () => {
  const dialog = await show(new Set([AGENT_APP]));
  expect(buttonTexts(dialog)).toContain("Get Notes");
  expect(dialog.textContent).toContain("It needs Notes, which is not ready here.");
  expect(dialog.textContent).not.toContain("Install Notes to use this recipe.");
});

it("names each step in words, with the action id in its title, and counts the agent's actions", async () => {
  const dialog = await show(new Set([NOTES, AGENT_APP]));
  const steps = [...dialog.querySelectorAll(".rc-steps li")];
  expect(steps[0]?.textContent).not.toContain("notes.create.v1");
  expect(steps[0]?.textContent).toContain("asks you first");
  expect(steps[0]?.querySelector('[title="notes.create.v1"]')?.textContent).toBe("Create a note");
  expect(steps[1]?.textContent).toContain("Mini's agent does the rest, using only 2 actions");
  expect(steps[1]?.querySelector('[title="notes.create.v1, notes.update.v1"]')).toBeTruthy();
});

it("folds the prompt and the background choice under More options, and keeps them open once background is on", async () => {
  const dialog = await show(new Set([NOTES, AGENT_APP]));
  const more = dialog.querySelector<HTMLDetailsElement>("details.rc-more");
  if (!more) throw new Error("Missing More options");
  expect(more.open).toBe(false);
  expect(more.querySelector("summary")?.textContent).toBe("More options");
  expect(more.querySelector('[aria-label="Prompt preview"]')?.textContent).toContain("Write a short note about today.");
  const background = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]');
  expect(background && more.contains(background)).toBe(true);
  await act(() => { more.open = true; more.dispatchEvent(new Event("toggle")); });
  await act(() => { background?.click(); });
  expect(background?.checked).toBe(true);
  expect(more.open).toBe(true);
});
