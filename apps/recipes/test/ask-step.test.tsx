// @vitest-environment happy-dom
// A step that asks first (recorded from a top-bar press the person confirmed, in the shell's Recipes by doing): Run asks about it
// here, every time, before anything runs. Only a yes in this view hands Recipes the step's index; "Run without it" runs the rest.
// The editor keeps the mark, and the person can change it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { AGENT_APP, type Recipe, type RunOutput } from "../src/core";
import { api } from "../src/ui/api";
import { Detail } from "../src/ui/Detail";
import { Sidebar } from "../src/ui/Sidebar";
import { StepsPreview } from "../src/ui/parts";
import type { BoardData, Comment, Task } from "../../teamboard/src/core";
import type { PortalClient } from "../../teamboard/src/portal";

const RECIPE: Recipe = {
  id: "tidy", title: "Tidy and note", description: "", icon: "wand", category: "notes", inputs: [], prompt: "",
  steps: [{ action: "notes.tidy.v1", label: "Tidy the list", input: { list: "Groceries" }, ask: true }, { action: "notes.create.v1", label: "Create a note", input: {} }],
  apps: [], actions: ["notes.tidy.v1", "notes.create.v1"], mode: "ask",
};
const NOTES = "dev.mini.notes";
const noteAction = (id: string, title: string) => ({ id, title, appId: NOTES, sideEffect: "local" as const });
const CREATE = noteAction("notes.create.v1", "Create note");
const UPDATE = noteAction("notes.update.v1", "Update note");
const TWO_STEP: Recipe = {
  ...RECIPE, id: "draft-note", apps: [NOTES], actions: [CREATE.id, UPDATE.id],
  inputs: [{ name: "title", label: "Note title", type: "text", required: true, default: "Release checklist" }],
  steps: [{ action: CREATE.id, label: CREATE.title, ask: true }, { action: UPDATE.id, label: UPDATE.title }],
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
  vi.spyOn(mini, "cap").mockResolvedValue({ actions: [noteAction("notes.tidy.v1", "Tidy the list"), CREATE] });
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
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const byText = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);

const showNoteRecipe = (recipe = TWO_STEP, installed = new Set([NOTES])) => act(() => render(
  <Detail recipe={recipe} installed={installed} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root,
));
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const press = async (label: string) => act(async () => {
  const control = byText(label);
  if (!control) throw new Error(`Missing ${label}`);
  control.click();
  await settle();
});

it("checks the exact required Notes action before any recipe step starts and asks again on retry", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const inventory = vi.mocked(mini.cap).mockResolvedValueOnce({ actions: [CREATE, noteAction("notes.update.v2", UPDATE.title)] })
    .mockResolvedValue({ actions: [CREATE, UPDATE] });
  await showNoteRecipe();
  expect(byText("Get Notes")).toBeUndefined();
  expect(document.querySelector('.rc-tile[title^="Notes"]')).toBeTruthy();
  await press("Run");
  expect(inventory).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  await press("Run it too");
  expect(run).not.toHaveBeenCalled();
  expect(inventory).toHaveBeenCalledExactlyOnceWith("actions.invoke", "list", {});
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("“Update note” isn’t available");
  expect(root.querySelector<HTMLInputElement>("input")?.value).toBe("Release checklist");

  await press("Run");
  expect(run).not.toHaveBeenCalled();
  await press("Run it too");
  expect(run).toHaveBeenCalledExactlyOnceWith("draft-note", { title: "Release checklist" }, false, [0]);
});

it("keeps inputs and reports an unverified action list instead of inventing a missing app", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const inventory = vi.mocked(mini.cap).mockRejectedValueOnce(new Error("Fixture read refused"))
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ actions: [] })
    .mockResolvedValue({ actions: [CREATE, UPDATE] });
  await showNoteRecipe({ ...TWO_STEP, steps: TWO_STEP.steps.map(({ ask: _ask, ...step }) => step) });
  for (let i = 0; i < 2; i++) {
    await press("Run");
    expect(run).not.toHaveBeenCalled();
    const error = root.querySelector('[role="alert"]')?.textContent;
    expect(error).toContain("Couldn’t check this recipe’s steps");
    expect(error).not.toContain("isn’t available");
    expect(root.querySelector<HTMLInputElement>("input")?.value).toBe("Release checklist");
  }
  expect(inventory).toHaveBeenCalledTimes(2);
  await press("Run");
  expect(run).not.toHaveBeenCalled();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("“Create note” isn’t available");
  await press("Run");
  expect(run).toHaveBeenCalledExactlyOnceWith("draft-note", { title: "Release checklist" }, false);
});

it("does not consume a late action check after the recipe input changes", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  let finish!: (value: { actions: typeof CREATE[] }) => void;
  const held = new Promise<{ actions: typeof CREATE[] }>((resolve) => { finish = resolve; });
  const inventory = vi.mocked(mini.cap).mockReturnValueOnce(held).mockResolvedValue({ actions: [CREATE, UPDATE] });
  await showNoteRecipe({ ...TWO_STEP, steps: TWO_STEP.steps.map(({ ask: _ask, ...step }) => step) });
  const field = must(root.querySelector<HTMLInputElement>("input"));
  const control = must(byText("Run"));
  await act(() => { control.click(); control.click(); });
  expect(run).not.toHaveBeenCalled();
  expect(inventory).toHaveBeenCalledTimes(1);
  await act(async () => {
    field.value = "New checklist";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    finish({ actions: [CREATE, UPDATE] });
    await held;
    await settle();
  });
  expect(run).not.toHaveBeenCalled();
  expect(field.value).toBe("New checklist");
  await press("Run");
  expect(run).toHaveBeenCalledExactlyOnceWith("draft-note", { title: "New checklist" }, false);
});

it("retires a held action check even when the workspace changes away and back", async () => {
  let onContext: (() => void) | undefined;
  vi.spyOn(mini, "on").mockImplementation((event, receive) => {
    if (event === "context") onContext = receive as () => void;
    return () => { onContext = undefined; };
  });
  let finish!: (value: { actions: typeof CREATE[] }) => void;
  const held = new Promise<{ actions: typeof CREATE[] }>((resolve) => { finish = resolve; });
  vi.mocked(mini.cap).mockReturnValueOnce(held).mockResolvedValue({ actions: [CREATE, UPDATE] });
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  await showNoteRecipe();
  await press("Run");
  await press("Run it too");
  expect(run).not.toHaveBeenCalled();
  await act(async () => {
    expect(onContext).toBeTypeOf("function");
    onContext?.();
    onContext?.();
    finish({ actions: [CREATE, UPDATE] });
    await held;
    await settle();
  });
  expect(run).not.toHaveBeenCalled();
  expect(byText("Run it too")).toBeUndefined();
  await press("Run");
  await press("Run it too");
  expect(run).toHaveBeenCalledExactlyOnceWith("draft-note", { title: "Release checklist" }, false, [0]);
});

it("Run asks about the step first; only a yes here confirms it, and Run without it skips it", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  await act(() => render(<Detail recipe={RECIPE} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  expect(document.body.textContent).toContain("asks you first");
  await act(async () => { byText("Run")?.click(); });
  expect(run).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("This step asks you first");
  expect(document.body.textContent).toContain("Step 1: Tidy the list");
  await press("Run it too");
  expect(run).toHaveBeenLastCalledWith("tidy", {}, false, [0]);
  expect(document.body.textContent).not.toContain("This step asks you first");
  // It asks again on the next run.
  await act(async () => { byText("Run")?.click(); });
  expect(run).toHaveBeenCalledTimes(1);
  await press("Run without it");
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
  await act(async () => { click(choice); click(choice); await settle(); });
  if (choice === "Run it too") expect(run).toHaveBeenCalledExactlyOnceWith("tidy", {}, false, [0]);
  else expect(run).toHaveBeenCalledExactlyOnceWith("tidy", {}, false);
});

it("a recipe with no such step runs on the first press, as before", async () => {
  const run = vi.spyOn(api, "run").mockResolvedValue(OUT);
  const plain = { ...RECIPE, steps: RECIPE.steps.map(({ ask: _a, ...s }) => s) };
  await act(() => render(<Detail recipe={plain} installed={new Set()} onClose={() => {}} onEdit={() => {}} onRoutine={() => {}} />, root));
  await press("Run");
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
  await press(choice);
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

const BOARD_SCOPE = { account: "test-account", org: "test-account/org", workspace: "test-account/work", project: "test-account/project" };
const BOARD_RUN_AT = Date.UTC(2026, 11, 13, 9, 15);
const BOARD_RECIPE: Recipe = { ...RECIPE, title: "PRIVATE_TITLE", steps: [], apps: [], actions: [] };
const BOARD_RESULT: RunOutput = {
  ...OUT, id: "PRIVATE_RUN_ID", at: BOARD_RUN_AT, status: "partial", summary: "PRIVATE_SUMMARY",
  error: "PRIVATE_ERROR", text: "PRIVATE_RESULT", prompt: "PRIVATE_PROMPT",
  steps: [{ action: "private.action", label: "PRIVATE_STEP", status: "error", output: "PRIVATE_OUTPUT", error: "PRIVATE_PATH", ms: 1 }],
};

describe("reviewing a manual Recipe result for Team Board", () => {
  let ctx: { account?: string; org?: string; workspace: string; project?: string };
  let contextChanged: (() => void) | undefined;
  let visibilityChanged: ((showing: boolean) => void) | undefined;
  let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
  let oldClipboard: PropertyDescriptor | undefined;
  const openView = vi.fn();
  const toast = vi.fn();
  const toastError = vi.fn();
  const changeContext = (next: typeof ctx) => {
    ctx = next;
    contextChanged?.();
  };
  const noteField = () => {
    const field = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Board update note"]');
    if (!field) throw new Error("Missing Board update note");
    return field;
  };
  const typeNote = (text: string) => {
    const field = noteField();
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const showAndRun = async (out = BOARD_RESULT, recipe = BOARD_RECIPE) => {
    const run = vi.spyOn(api, "run").mockResolvedValue(out);
    await showNoteRecipe(recipe);
    await press("Run");
    expect(run).toHaveBeenCalledTimes(1);
    return run;
  };

  beforeEach(() => {
    ctx = BOARD_SCOPE;
    contextChanged = undefined;
    visibilityChanged = undefined;
    vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
    vi.spyOn(mini, "context", "get").mockImplementation(() => ctx);
    vi.spyOn(mini, "visible", "get").mockReturnValue(true);
    vi.spyOn(mini, "on").mockImplementation((event, receive) => {
      if (event === "context") contextChanged = receive as () => void;
      return () => {};
    });
    vi.spyOn(mini, "onActive").mockImplementation(receive => {
      visibilityChanged = receive;
      receive(true);
      return () => {};
    });
    writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    openView.mockClear();
    toast.mockClear();
    toastError.mockClear();
    Object.defineProperty(mini, "ui", { configurable: true, value: { openView, toast, toastError } });
  });
  afterEach(() => {
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });

  it.each([
    ["partial", "Partially completed"],
    ["ok", "Completed"],
    ["error", "Failed"],
  ] as const)("copies only the reviewed %s outcome, time and human note", async (status, words) => {
    const run = await showAndRun({ ...BOARD_RESULT, status });
    expect(writeText).not.toHaveBeenCalled();
    await press("Prepare Board update");
    expect(writeText).not.toHaveBeenCalled();
    await act(() => typeNote("A teammate can review the remaining item."));
    const expected = `Manual Recipe check: ${words} · Started: 2026-12-13T09:15:00.000Z · Note: A teammate can review the remaining item.`;
    expect(root.querySelector('fieldset[aria-label="Board update preview"] pre')?.textContent).toBe(expected);
    await press("Copy update");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expected);
    expect(run).toHaveBeenCalledTimes(1);
    expect(openView).not.toHaveBeenCalled();
  });


  it("preserves the exact reviewed update through the ordinary Board comment input and a separate teammate read", async () => {
    const { TaskSheet } = await import("../../teamboard/src/TaskSheet");
    const { boardApi } = await import("../../teamboard/src/portal");
    const sender = { id: "sender", name: "Asha", email: "asha@fixture.test", role: "member" };
    const recipient = { id: "recipient", name: "Dev", email: "dev@fixture.test", role: "member" };
    const intended: Task = {
      id: "reviewed-task", title: "Release check", boardId: "board", workspaceId: "work",
      projectId: "project", column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
      labels: [], fields: {}, via: null, createdBy: sender, createdAt: 1, updatedAt: 1, commentCount: 0,
    };
    const other: Task = { ...intended, id: "same-title-task", order: 1 };
    const board: BoardData = {
      board: { id: "board", orgId: "org", workspaceId: "work", projectId: "project", fields: [], cardFields: [],
        workspace: { id: "work", name: "Workspace" }, project: { id: "project", name: "Project" },
        columns: [{ id: "todo", name: "To do" }], onboarded: true },
      tasks: [intended, other], people: [sender, recipient], can: { write: true, delete: false, columns: false },
    };
    // The local transport stores a comment only through the ordinary Board mutation. The recipient's view reads it again.
    const stored = new Map<string, Comment[]>();
    const writes: Array<{ taskId: string; body: string; actor: string }> = [];
    const reads: Array<{ taskId: string; actor: string }> = [];
    const client = (person: typeof sender): PortalClient => ({
      async request<T>(method: string, path: string, payload?: unknown): Promise<T> {
        if (method === "GET" && path === "/orgs/org/bots/members") return { bots: [] } as T;
        const task = board.tasks.find(row => path === `/tasks/${row.id}/comments`);
        if (!task) throw new Error("Unexpected Board fixture request");
        if (method === "GET") {
          reads.push({ taskId: task.id, actor: person.id });
          return { comments: structuredClone(stored.get(task.id) ?? []) } as T;
        }
        if (method !== "POST" || person !== sender) throw new Error("Unexpected Board fixture write");
        const { body } = payload as { body: string };
        writes.push({ taskId: task.id, body, actor: person.id });
        const comment: Comment = { id: `comment-${writes.length}`, taskId: task.id, author: person, via: null, body, createdAt: BOARD_RUN_AT };
        stored.set(task.id, [...stored.get(task.id) ?? [], comment]);
        return { comment } as T;
      },
    });
    const openExactCard = async (task: Task, person: typeof sender) => {
      const api = boardApi(client(person), BOARD_SCOPE);
      await act(() => render(<TaskSheet key={`${person.id}:${task.id}`} task={task} data={board} meId={person.id} api={api}
        today="2026-12-13" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
      await act(async () => { await settle(); });
    };
    const commentBodies = () => [...root.querySelectorAll(".cm-body")].map(node => node.textContent);

    const run = await showAndRun();
    await press("Prepare Board update");
    await act(() => typeNote("A teammate can review the remaining item.\nLeave the status unchanged."));
    const reviewed = root.querySelector('fieldset[aria-label="Board update preview"] pre')?.textContent;
    await press("Copy update");
    const copied = writeText.mock.calls[0]?.[0];
    expect(copied).toBe(reviewed);
    expect(writes).toEqual([]);

    await openExactCard(intended, sender);
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    expect(input.type).toBe("text");
    // Model the person's paste through the actual single-line input's value sanitizer, not a direct POST.
    await act(() => {
      input.value = must(copied);
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    });
    expect(input.value).toBe(reviewed);
    const exact = "Manual Recipe check: Partially completed · Started: 2026-12-13T09:15:00.000Z · Note: A teammate can review the remaining item. Leave the status unchanged.";
    expect(input.value).toBe(exact);
    expect(writes).toEqual([]);
    const post = must(root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]'));
    await act(async () => { post.click(); await settle(); });
    expect(writes).toEqual([{ taskId: intended.id, body: exact, actor: sender.id }]);

    await openExactCard(other, recipient);
    expect(commentBodies()).toEqual([]);
    await openExactCard(intended, recipient);
    expect(reads.filter(r => r.actor === recipient.id)).toEqual([
      { taskId: other.id, actor: recipient.id }, { taskId: intended.id, actor: recipient.id },
    ]);
    expect(commentBodies()).toEqual([exact]);
    expect(root.querySelector(".cm-head")?.textContent).toContain(sender.name);
    expect(writes).toHaveLength(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(openView).not.toHaveBeenCalled();
  }, 30_000);

  it.each([
    ["a skipped run", { status: "skipped" }],
    ["a stopped run", { stopped: true }],
    ["an Agent handoff", { status: "handoff" }],
    ["an Agent run", { via: "agent" }],
    ["a scheduled run", { via: "schedule" }],
    ["a different recipe", { recipeId: "different" }],
    ["an invalid run time", { at: Infinity }],
  ] as [string, Partial<RunOutput>][])("does not offer an update for %s", async (_label, change) => {
    await showAndRun({ ...BOARD_RESULT, ...change });
    expect(byText("Prepare Board update")).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("does not prepare reporting without an exact team project, or for the background run", async () => {
    changeContext({ ...BOARD_SCOPE, project: undefined });
    const run = await showAndRun();
    expect(byText("Prepare Board update")).toBeUndefined();
    await act(() => changeContext(BOARD_SCOPE));
    expect(byText("Prepare Board update")).toBeUndefined();
    await act(() => render(null, root));
    await showNoteRecipe({ ...BOARD_RECIPE, prompt: "Synthetic check" }, new Set([NOTES, AGENT_APP]));
    const background = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!background) throw new Error("Missing background choice");
    await act(() => background.click());
    await press("Run");
    expect(run).toHaveBeenLastCalledWith("tidy", {}, true);
    expect(byText("Prepare Board update")).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("retires stale review/copy after Cancel or after switching projects away and back", async () => {
    const run = await showAndRun();
    await press("Prepare Board update");
    await act(() => typeNote("Unsent draft"));
    const firstCopy = must(byText("Copy update"));
    const cancel = must(byText("Cancel update"));
    await act(() => { cancel.click(); firstCopy.click(); });
    expect(writeText).not.toHaveBeenCalled();
    await press("Prepare Board update");
    expect(noteField().value).toBe("");
    await act(() => typeNote("Do not carry this across projects"));
    const lastCopy = must(byText("Copy update"));
    await act(() => {
      changeContext({ ...BOARD_SCOPE, project: "test-account/other" });
      changeContext(BOARD_SCOPE);
      lastCopy.click();
    });
    expect(byText("Prepare Board update")).toBeUndefined();
    expect(root.textContent).not.toContain("Do not carry this across projects");
    expect(writeText).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("never adopts a result that was still held when the source scope changed", async () => {
    const run = vi.spyOn(api, "run");
    let finish!: (out: RunOutput) => void;
    const held = new Promise<RunOutput>(resolve => { finish = resolve; });
    run.mockReturnValueOnce(held);
    await showNoteRecipe(BOARD_RECIPE);
    await press("Run");
    await act(async () => {
      changeContext({ ...BOARD_SCOPE, account: "other" });
      changeContext(BOARD_SCOPE);
      finish(BOARD_RESULT);
      await held;
    });
    expect(byText("Prepare Board update")).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("never carries the old handwritten note to a new foreground result", async () => {
    const run = await showAndRun();
    await press("Prepare Board update");
    await act(() => typeNote("For the first result only"));
    const oldCopy = must(byText("Copy update"));
    const nextRun = must(byText("Run"));
    run.mockResolvedValueOnce({ ...BOARD_RESULT, id: "next-result", at: BOARD_RUN_AT + 60_000, status: "ok" });
    await act(async () => { nextRun.click(); oldCopy.click(); await settle(); });
    expect(writeText).not.toHaveBeenCalled();
    await press("Prepare Board update");
    expect(noteField().value).toBe("");
    expect(root.querySelector('fieldset[aria-label="Board update preview"] pre')?.textContent)
      .toBe("Manual Recipe check: Completed · Started: 2026-12-13T09:16:00.000Z");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("requires finished note composition and retires the review when the pane hides", async () => {
    await showAndRun();
    await press("Prepare Board update");
    const field = noteField();
    const oldCopy = must(byText("Copy update"));
    await act(() => {
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      typeNote("Unfinished composition");
      oldCopy.click();
    });
    expect(writeText).not.toHaveBeenCalled();
    await act(() => {
      field.value = "Finished note";
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      visibilityChanged?.(false);
      oldCopy.click();
    });
    expect(byText("Prepare Board update")).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("keeps the visible reviewed text on clipboard refusal without reporting it copied", async () => {
    writeText.mockRejectedValueOnce(new Error("Clipboard unavailable"));
    await showAndRun();
    await press("Prepare Board update");
    await act(() => typeNote("Keep my report visible."));
    await press("Copy update");
    expect(root.textContent).toContain("Could not copy the update");
    expect(root.querySelector('fieldset[aria-label="Board update preview"] pre')?.textContent).toContain("Keep my report visible.");
    expect(toast).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
  });
});
