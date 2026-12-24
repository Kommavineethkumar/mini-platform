// @vitest-environment happy-dom
// "Keep in Notes" on a recipe: a copy the person makes, as a recipe note whose text reads back as the same recipe, opened in
// Notes. Offered only when Notes is there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { parseRecipeNote } from "@mini/sdk/runs";
import { BUILTIN } from "../src/core";
import { Detail } from "../src/ui/Detail";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

let root: HTMLElement;
const saved: Record<string, PropertyDescriptor | undefined> = {};
const openView = vi.fn();
const toast = vi.fn();
const call = vi.fn(async (_action: string, _input: { kind?: string; text: string }) => ({ id: "n_9", note: {} }));
beforeEach(() => {
  for (const k of ["ui", "call"]) saved[k] = Object.getOwnPropertyDescriptor(mini, k);
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast, openView } });
  Object.defineProperty(mini, "call", { configurable: true, value: call });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const [k, d] of Object.entries(saved)) if (d) Object.defineProperty(mini, k, d);
  vi.clearAllMocks();
});
const more = () => act(() => { document.querySelector<HTMLButtonElement>('button[aria-label="More for this recipe"]')?.click(); });
const byText = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const standup = must(BUILTIN.find((b) => b.id === "daily-standup"));

it("makes a recipe note that reads back as the recipe, and opens it in Notes", async () => {
  await act(() => render(<Detail recipe={standup} installed={new Set(["dev.mini.notes"])} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await more();
  await act(async () => { byText("Keep in Notes")?.click(); });
  expect(call).toHaveBeenCalledTimes(1);
  const [action, input] = must(call.mock.calls[0]);
  expect(action).toBe("notes.create.v1");
  expect(input.kind).toBe("recipe");
  const { recipe, problems } = parseRecipeNote(input.text);
  expect(problems).toEqual([]);
  expect(recipe.steps.map((s) => s.action)).toEqual(standup.steps.map((s) => s.action));
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_9" } });
  expect(toast).toHaveBeenCalledWith("Kept “Daily standup note” in Notes as a recipe note");
});

it("is not offered without Notes, and says why it failed", async () => {
  await act(() => render(<Detail recipe={standup} installed={new Set(["dev.mini.browser"])} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await more();
  expect(byText("Edit")).toBeDefined();
  expect(byText("Keep in Notes")).toBeUndefined();
  await act(() => render(null, root));
  call.mockRejectedValueOnce(Object.assign(new Error("A rule blocks notes.create.v1."), { code: "denied_by_rule" }));
  await act(() => render(<Detail recipe={standup} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await more();
  await act(async () => { byText("Keep in Notes")?.click(); });
  await act(async () => { await Promise.resolve(); });
  expect([...document.querySelectorAll(".rc-err")].map((e) => e.textContent)).toEqual(["A rule blocks notes.create.v1."]);
  expect(openView).not.toHaveBeenCalled();
});
