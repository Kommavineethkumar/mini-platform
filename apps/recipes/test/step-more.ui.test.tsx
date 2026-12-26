// @vitest-environment happy-dom
// "More for this step" in the recipe editor (src/ui/StepMore.tsx): the lists and conditions are offered in words, "Something
// else…" shows the text, what is chosen is saved, and a recipe's steps say it in the sheet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, RecipeStep } from "../src/core";
import { type ActionInfo, api } from "../src/ui/api";
import { Editor } from "../src/ui/Editor";
import { StepsPreview, stepsText } from "../src/ui/parts";

const list = (...keys: string[]) => ({ type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "array" }])) });
const NOTHING = { type: "object", properties: {} };
const ACTIONS: ActionInfo[] = [
  { id: "notes.backup.v1", appId: "dev.mini.notes", appName: "Notes", title: "Back up notes as files", sideEffect: "none", input: NOTHING, output: list("files") },
  { id: "files.write.v1", appId: "dev.mini.files", appName: "Files", title: "Write a file", sideEffect: "local", input: NOTHING },
  { id: "mail.send.v1", appId: "dev.mini.mail", appName: "Mail", title: "Send mail", sideEffect: "external", input: NOTHING },
];
const EACH = "{{steps.0.output.files}}";
const recipe = (steps: RecipeStep[]): Recipe => ({ id: "fixture", title: "Fixture", description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps, apps: [], actions: ACTIONS.map((a) => a.id), mode: "full" });
const FIND: RecipeStep = { action: "notes.backup.v1", input: {} };

let root: HTMLElement;
let save: { mock: { calls: [Recipe][] } };
beforeEach(() => {
  vi.spyOn(mini, "settings", "get").mockImplementation(() => ({}));
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  save = vi.spyOn(api, "save").mockImplementation(async (r) => r) as never;
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const show = (steps: RecipeStep[]) => act(() => render(<Editor recipe={recipe(steps)} actions={ACTIONS} onClose={() => {}} onSaved={() => {}} />, root));
const control = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label); return l ? document.getElementById(l.htmlFor) as HTMLSelectElement | HTMLInputElement | null : null; };
const set = (label: string, v: string) => act(() => { const c = control(label); if (!c) throw new Error(`No ${label}`); c.value = v; c.dispatchEvent(new Event(c.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
const options = (label: string) => [...(control(label) as HTMLSelectElement).options].map((o) => o.textContent);
const press = (text: string) => act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === text)?.click(); await new Promise((r) => setTimeout(r, 0)); });
const folds = () => [...document.querySelectorAll("details")].filter((d) => d.querySelector("summary")?.textContent?.startsWith("More for this step"));

it("offers the lists of the steps before in words, folded, and neither for a first step with nothing to go by", async () => {
  await show([FIND, { action: "files.write.v1", input: {} }]);
  expect(folds().map((d) => [d.open, d.querySelector("summary")?.textContent])).toEqual([[false, "More for this step"], [false, "More for this step"]]);
  expect(control("Do step 1 only if…")).toBeNull();
  expect(options("Do step 2 for each…")).toEqual(["Do it once", "Each file step 1 finds", "Something else…"]);
  expect(options("Do step 2 only if…")).toEqual(["Always do it", "Step 1 found something", "Step 1 found nothing", "Something else…"]);
  await set("Do step 2 for each…", EACH);
  await set("Do step 2 only if…", `some ${EACH}`);
  expect(folds()[1]?.querySelector("summary")?.textContent).toBe("More for this step · For each file, only if there are any");
  expect(document.body.textContent).toContain("“Insert” in its fields offers each file. At most 50 in a run.");
  await press("Save");
  expect(save.mock.calls[0]?.[0].steps[1]).toEqual({ action: "files.write.v1", input: {}, each: EACH, when: { value: EACH, is: "some" } });
});

it("shows the text for anything else, and turns both off again", async () => {
  await show([FIND, { action: "files.write.v1", input: {}, each: "{{steps.0.output.parts}}", when: { value: "{{steps.0.output.count}}", is: "above", than: 3 } }]);
  expect(folds()[1]?.open).toBe(true);
  expect([control("The list to go through")?.value, control("What to look at")?.value, control("Do it if this")?.value, control("Number")?.value]).toEqual(["{{steps.0.output.parts}}", "{{steps.0.output.count}}", "above", "3"]);
  await set("Number", "");
  await press("Save");
  expect(document.querySelector("[role=alert]")?.textContent).toContain("Step 2 runs only above a number, so say which number.");
  await set("Do it if this", "none");
  await press("Save");
  expect(save.mock.calls[0]?.[0].steps[1]?.when).toEqual({ value: "{{steps.0.output.count}}", is: "none" });
  await set("Do step 2 for each…", "once");
  await set("Do step 2 only if…", "always");
  await press("Save");
  expect(save.mock.calls[1]?.[0].steps[1]).toEqual({ action: "files.write.v1", input: {} });
});

it("a step that sends things out is not saved with a list until it asks first", async () => {
  await show([FIND, { action: "mail.send.v1", input: {} }]);
  await set("Do step 2 for each…", EACH);
  expect(document.body.textContent).toContain("so turn on “Ask me first” above.");
  await press("Save");
  expect(save.mock.calls).toHaveLength(0);
  expect(document.querySelector("[role=alert]")?.textContent).toContain("Turn on “Ask me first, every run” for it.");
});

it("offers Recipes' own list step, and a recipe says in its steps what is done for each and when", async () => {
  await show([FIND]);
  expect(document.body.textContent).toContain("Turn a list into text");
  await act(() => render(null, root));
  const r = recipe([FIND, { action: "files.write.v1", label: "Write files", each: EACH, when: { value: EACH, is: "some" }, ask: true }]);
  await act(() => render(<StepsPreview recipe={r} />, root));
  expect(root.querySelectorAll("li")[1]?.textContent).toBe("2Write files · For each file, only if there are any · asks you first");
  expect(stepsText(r)).toContain("2. Write files, for each file, only if there are any (asks you first)");
});
