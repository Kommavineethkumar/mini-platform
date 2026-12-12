// @vitest-environment happy-dom
// A step that asks first (recorded from a top-bar press the person confirmed, in the shell's Recipes by doing): Run asks about it
// here, every time, before anything runs. Only a yes in this view hands Recipes the step's index; "Run without it" runs the rest.
// The editor keeps the mark, and the person can change it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, RunOutput } from "../src/core";
import { api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import { Sidebar } from "../src/ui/Sidebar";
import { StepsPreview } from "../src/ui/parts";

const RECIPE: Recipe = {
  id: "tidy", title: "Tidy and note", description: "", icon: "wand", category: "notes", inputs: [], prompt: "",
  steps: [{ action: "notes.tidy.v1", label: "Tidy the list", input: { list: "Groceries" }, ask: true }, { action: "notes.create.v1", label: "Create a note", input: {} }],
  apps: [], actions: ["notes.tidy.v1", "notes.create.v1"], mode: "ask",
};
const sidebarData = vi.hoisted(() => ({ recipes: [] as Recipe[] }));
vi.mock("../src/ui/parts", async load => ({
  ...await load<object>(),
  useData: () => ({ recipes: sidebarData.recipes, routines: [], installed: new Set(), error: null, routineError: null }),
}));
vi.mock("../src/ui/sidebarRows", () => ({ useSidebarRows: () => {} }));

const OUT: RunOutput = { id: "run1", recipeId: "tidy", at: 0, durationMs: 0, via: "manual", status: "ok", summary: "2/2 steps done", steps: [] };

let root: HTMLElement;
let oldUi: PropertyDescriptor | undefined;
beforeEach(() => {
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
const byText = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);

it("Run asks about the step first; only a yes here confirms it, and Run without it skips it", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  await act(() => render(<Detail recipe={RECIPE} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  expect(document.body.textContent).toContain("asks you first");
  await act(async () => { byText("Run")?.click(); });
  expect(run).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("This step asks you first");
  expect(document.body.textContent).toContain("Step 1: Tidy the list");
  await act(async () => { byText("Run it too")?.click(); });
  expect(run).toHaveBeenLastCalledWith("tidy", {}, false, [0]);
  expect(document.body.textContent).not.toContain("This step asks you first");
  // It asks again on the next run.
  await act(async () => { byText("Run")?.click(); });
  expect(run).toHaveBeenCalledTimes(1);
  await act(async () => { byText("Run without it")?.click(); });
  expect(run).toHaveBeenLastCalledWith("tidy", {}, false);
  await act(async () => { byText("Run")?.click(); });
  await act(async () => { byText("Cancel")?.click(); });
  expect(run).toHaveBeenCalledTimes(2);
});

it.each(["Run it too", "Run without it"])("blocks an old %s after cancelling the step review", async (choice) => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  await act(() => render(<Detail recipe={RECIPE} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  const click = (label: string) => {
    const control = byText(label);
    if (!control) throw new Error(`Missing control: ${label}`);
    control.click();
  };
  await act(() => click("Run"));
  await act(() => { click("Cancel"); click(choice); });
  expect(run).not.toHaveBeenCalled();

  await act(() => click("Run"));
  await act(() => { click(choice); click(choice); });
  if (choice === "Run it too") expect(run).toHaveBeenCalledExactlyOnceWith("tidy", {}, false, [0]);
  else expect(run).toHaveBeenCalledExactlyOnceWith("tidy", {}, false);
});

it("a recipe with no such step runs on the first press, as before", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const plain = { ...RECIPE, steps: RECIPE.steps.map(({ ask: _a, ...s }) => s) };
  await act(() => render(<Detail recipe={plain} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await act(async () => { byText("Run")?.click(); });
  expect(run).toHaveBeenLastCalledWith("tidy", {}, false);
});

it("the steps list marks the one that asks first", async () => {
  await act(() => render(<StepsPreview recipe={RECIPE} />, root));
  const items = [...root.querySelectorAll("li")].map((li) => li.textContent);
  expect(items[0]).toContain("asks you first");
  expect(items[1]).not.toContain("asks you first");
});

it("a saved recipe keeps the mark only as true, and lists which steps ask first", async () => {
  const { askSteps, validateRecipe } = await import("../src/core");
  const [first, second] = RECIPE.steps;
  const r = validateRecipe({ ...RECIPE, steps: [{ ...first, ask: true }, { ...second, ask: "yes" as never }] });
  expect(r.steps.map((s) => s.ask)).toEqual([true, undefined]);
  expect(askSteps(r)).toEqual([0]);
});

it("cannot start a direct recipe run from a sheet that just closed", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const plain = { ...RECIPE, steps: [] };
  const close = vi.fn();
  const show = () => render(<Detail recipe={plain} installed={new Set()} onClose={close} onEdit={() => {}} onRoutine={() => {}} />, root);
  await act(show);
  const runButton = byText("Run");
  const closeButton = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  if (!runButton || !closeButton) throw new Error("Missing recipe controls");
  await act(() => { closeButton.click(); runButton.click(); runButton.click(); });
  expect(close).toHaveBeenCalledTimes(1);
  expect(run).not.toHaveBeenCalled();
  await act(() => render(null, root));
  await act(show);
  const fresh = byText("Run");
  await act(() => { fresh?.click(); fresh?.click(); });
  expect(run).toHaveBeenCalledExactlyOnceWith("tidy", {}, false);
});

it("runs with the completed recipe input, never the unfinished composition", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const plain: Recipe = { ...RECIPE, steps: [], inputs: [{ name: "title", label: "Title", type: "text", required: true }] };
  await act(() => render(<Detail recipe={plain} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  const title = root.querySelector<HTMLInputElement>("input");
  const runButton = byText("Run");
  if (!title || !runButton) throw new Error("Missing recipe input controls");
  await act(() => {
    title.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    title.value = "ka";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    runButton.click();
  });
  expect(run).not.toHaveBeenCalled();
  await act(() => {
    title.value = "確認";
    title.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(run).not.toHaveBeenCalled();
    runButton.click();
    runButton.click();
  });
  expect(run).toHaveBeenCalledExactlyOnceWith("tidy", { title: "確認" }, false);
});

it("does not open Agent for a recipe result that arrived after its sheet closed", async () => {
  const openView = vi.fn();
  const toast = vi.fn();
  Object.defineProperty(mini, "ui", { configurable: true, value: { openView, toast } });
  const handoff = { app: "dev.mini.agent", view: "main", params: { prompt: "Fixture recipe handoff" } };
  const result: RunOutput = { ...OUT, handoff };
  let finish!: (out: RunOutput) => void;
  const held = new Promise<RunOutput>(resolve => { finish = resolve; });
  const run = vi.spyOn(api, "run").mockReturnValueOnce(held).mockResolvedValue(result);
  const close = vi.fn();
  const plain = { ...RECIPE, steps: [] };
  const show = () => render(<Detail recipe={plain} installed={new Set()} onClose={close} onEdit={() => {}} onRoutine={() => {}} />, root);
  try {
    await act(show);
    await act(() => byText("Run")?.click());
    expect(run).toHaveBeenCalledTimes(1);
    const closeControl = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    if (!closeControl) throw new Error("Missing recipe sheet Close button");
    await act(() => closeControl.click());
    expect(close).toHaveBeenCalledTimes(1);
    await act(async () => { finish(result); await held; });
    expect(openView).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);

    await act(() => render(null, root));
    await act(show);
    await act(() => byText("Run")?.click());
    expect(openView).toHaveBeenCalledExactlyOnceWith({ ...handoff, slot: "pane" });
    expect(toast).toHaveBeenCalledExactlyOnceWith("Sent to the agent");
  } finally { finish(result); }
});

it.each(["Run it too", "Run without it"])("requires fresh review when the input changes before %s", async (choice) => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const recipe: Recipe = { ...RECIPE, inputs: [{ name: "list", label: "List", type: "text", required: true, default: "Groceries" }] };
  await act(() => render(<Detail recipe={recipe} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  const field = root.querySelector<HTMLInputElement>("input");
  if (!field) throw new Error("Missing recipe input");
  await act(() => byText("Run")?.click());
  const confirm = byText(choice);
  if (!confirm) throw new Error("Missing step confirmation");
  await act(() => {
    field.value = "Release checklist";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    confirm.click();
  });
  expect(run).not.toHaveBeenCalled();
  expect(root.textContent).toContain("The recipe or its run settings changed. Review the run again.");
  expect(byText(choice)).toBeUndefined();
  await act(() => byText("Run")?.click());
  await act(() => byText(choice)?.click());
  if (choice === "Run it too") expect(run).toHaveBeenCalledExactlyOnceWith("tidy", { list: "Release checklist" }, false, [0]);
  else expect(run).toHaveBeenCalledExactlyOnceWith("tidy", { list: "Release checklist" }, false);
});

it.each([true, false])("opens review instead of starting a partial sidebar run when a step asks first (%s)", async asks => {
  const recipe = asks ? RECIPE : { ...RECIPE, steps: RECIPE.steps.map(({ ask: _ask, ...step }) => step) };
  sidebarData.recipes = [recipe];
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const openView = vi.fn();
  Object.defineProperty(mini, "ui", { configurable: true, value: { openView, toast() {} } });
  vi.spyOn(mini, "context", "get").mockReturnValue({ account: "fixture", workspace: "fixture/work" } as never);
  await act(() => render(<Sidebar />, root));
  const button = root.querySelector<HTMLButtonElement>('[aria-label="Run Tidy and note"]');
  if (!button) throw new Error("Missing sidebar Run button");
  await act(async () => button.click());
  if (asks) {
    expect(run).not.toHaveBeenCalled();
    expect(openView).toHaveBeenCalledExactlyOnceWith({ view: "main", params: { recipeId: "tidy" } });
  } else {
    expect(run).toHaveBeenCalledExactlyOnceWith("tidy", {});
    expect(openView).not.toHaveBeenCalled();
  }
});

it("prepares a routine only with the finalized recipe input", async () => {
  const recipe: Recipe = { ...RECIPE, steps: [], inputs: [{ name: "title", label: "Title", type: "text", required: true }] };
  const onRoutine = vi.fn();
  await act(() => render(<Detail recipe={recipe} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={onRoutine} />, root));
  const title = root.querySelector<HTMLInputElement>("input");
  const routine = byText("Make it a routine");
  if (!title || !routine) throw new Error("Missing routine inputs");
  await act(() => {
    title.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    title.value = "かく";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    routine.click();
  });
  expect(onRoutine).not.toHaveBeenCalled();
  expect(routine.disabled).toBe(true);
  await act(() => {
    title.value = "確認";
    title.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await act(() => { routine.click(); routine.click(); });
  expect(onRoutine).toHaveBeenCalledExactlyOnceWith({ title: "確認" });
});

it("does not open routine setup from an already closed recipe sheet", async () => {
  const onRoutine = vi.fn();
  const onClose = vi.fn();
  await act(() => render(<Detail recipe={RECIPE} installed={new Set()} onClose={onClose} onEdit={() => {}} onRoutine={onRoutine} />, root));
  const close = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  const routine = byText("Make it a routine");
  if (!close || !routine) throw new Error("Missing recipe controls");
  await act(() => { close.click(); routine.click(); });
  expect(onClose).toHaveBeenCalledOnce();
  expect(onRoutine).not.toHaveBeenCalled();
});
