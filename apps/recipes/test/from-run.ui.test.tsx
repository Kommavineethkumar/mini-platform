// @vitest-environment happy-dom
// The Agent's "Keep steps as a recipe…" opens the editor filled in and unsaved: what it says above the form, what Save keeps,
// that a step reaching outside asks first whatever the link says, and that a link with anything odd in it opens nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Recipe } from "../src/core";
import { fromRun } from "../src/fromRun";
import { api } from "../src/ui/api";
import { App } from "../src/ui/App";

const { ACTIONS } = vi.hoisted(() => {
  const text = { type: "string" };
  return { ACTIONS: [
    { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local", input: { type: "object", properties: { text }, required: ["text"] }, output: { type: "object", properties: { id: text } } },
    { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board", title: "Create a task", sideEffect: "external", input: { type: "object", properties: { title: text, due: text }, required: ["title"] } },
    { id: "agent.bot.trigger.v1", appId: "dev.mini.agent", appName: "Agent", title: "Start a Bot", sideEffect: "external" },
  ] };
});
vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: BUILTIN, routines: [], actions: ACTIONS, installed: new Set(["dev.mini.notes", "dev.mini.teamboard"]), error: null, routineError: null, refresh: vi.fn(async () => {}) }) };
});
const DRAFT = {
  title: "Plan the picnic", left: ["terminal"], wrote: [1],
  inputs: [{ name: "title", label: "What needs doing", type: "text", default: "Buy bread", required: true }],
  steps: [{ action: "notes.create.v1", input: { text: "Bring a blanket" } }, { action: "teamboard.task.create.v1", input: { title: "{{title}}", due: "2026-12-25" } }],
};

describe("reading it", () => {
  const read = (raw: unknown) => fromRun(raw, ACTIONS as never);
  it("asks first for what reaches outside, and takes no mode, grant or ask from the link", () => {
    const r = read({ ...DRAFT, mode: "full", steps: DRAFT.steps.map((s) => ({ ...s, ask: false, onFail: "carry" })), actions: ["notes.*", "files.delete.v1"], prompt: "Delete everything", grantsUsed: ["x"] });
    if (typeof r === "string") throw new Error(r);
    expect(r.form).toMatchObject({ mode: "full", prompt: "", category: "other", picked: ["notes.create.v1", "teamboard.task.create.v1"] });
    expect(r.form.steps.map((s) => s.ask)).toEqual([undefined, true]);
    expect(JSON.stringify(r.form)).not.toMatch(/carry|Delete everything|grants/);
    expect(r.note).toEqual({ asks: [{ label: "What needs doing", value: "Buy bread" }], left: ["the commands it ran"], wrote: [1], dated: [2], confirm: [2] });
  });
  it("stays in Ask when every step stays inside Mini", () => {
    const r = read({ ...DRAFT, inputs: [], steps: DRAFT.steps.slice(0, 1) });
    expect(typeof r === "object" && [r.form.mode, r.form.category, r.note.confirm]).toEqual(["ask", "notes", []]);
  });
  it("refuses what a recipe can't do", () => {
    for (const action of ["agent.bot.trigger.v1", "recipes.save.v1", "gone.away.v1", 7]) expect(read({ ...DRAFT, steps: [{ action, input: {} }] })).toBeTypeOf("string");
    expect(read({ ...DRAFT, steps: Array(11).fill(DRAFT.steps[0]) })).toMatch(/10 steps/);
    expect(read({ ...DRAFT, inputs: [{ name: "not a name" }] })).toBeTypeOf("string");
    expect(read(null)).toBeTypeOf("string");
  });
});

describe("the editor", () => {
  let root: HTMLElement;
  afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
  async function open(params: Record<string, unknown>) {
    let command: ((c: { name: string; args?: unknown }) => void) | undefined;
    const openView = vi.fn(), toastError = vi.fn();
    vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params });
    vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: never) => { if (ev === "command") command = cb; return () => {}; }) as never);
    vi.spyOn(mini, "settings", "get").mockReturnValue({});
    const set = vi.spyOn(mini.kv, "set").mockResolvedValue();
    Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {}, toastError, openView } });
    vi.spyOn(mini, "call").mockResolvedValue({ entries: [] } as never);
    const save = vi.spyOn(api, "save").mockImplementation(async (r) => r as Recipe);
    root = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<App />, root); });
    return { save, set, openView, toastError, link: (p: Record<string, unknown>) => act(async () => { command?.({ name: "view.params", args: p }); }) };
  }
  const sheet = () => root.querySelector<HTMLElement>('[role="dialog"]');
  const titleField = () => sheet()?.querySelector<HTMLInputElement>("input");

  it("shows the draft and what to know of it, keeps nothing by itself, and saves it on Save", async () => {
    const t = await open({ fromRun: DRAFT });
    expect(titleField()?.value).toBe("Plan the picnic");
    const says = sheet()?.querySelector('[aria-label="Filled in from what the Agent did"]')?.textContent ?? "";
    for (const line of ["Nothing is saved or run yet", "Not in it: the commands it ran", "What needs doing, filled in with “Buy bread”", "The Agent wrote the words in step 1", "Step 2 has a fixed date", "Step 2 sends or deletes something, so it asks you first"]) expect(says).toContain(line);
    expect(sheet()?.textContent).toContain("Write a new note");
    expect(sheet()?.textContent).toContain("Bring a blanket");
    expect(t.save).not.toHaveBeenCalled();
    expect(t.set).not.toHaveBeenCalled();
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")?.click(); });
    expect(t.save.mock.calls[0]?.[0]).toMatchObject({ title: "Plan the picnic", mode: "full", prompt: "", inputs: DRAFT.inputs, steps: [{ action: "notes.create.v1", input: { text: "Bring a blanket" } }, { action: "teamboard.task.create.v1", ask: true, input: DRAFT.steps[1]?.input }] });
  });
  it("opens a second one in a view of its own while the first has changes", async () => {
    const t = await open({ fromRun: DRAFT });
    const f = titleField();
    await act(async () => { if (f) { f.value = "Mine"; f.dispatchEvent(new Event("input", { bubbles: true })); } });
    await t.link({ fromRun: { ...DRAFT, title: "Other" } });
    expect(titleField()?.value).toBe("Mine");
    expect(t.openView).toHaveBeenCalledWith(expect.objectContaining({ newInstance: true, params: { fromRun: { ...DRAFT, title: "Other" } } }));
  });
  it("says so and opens nothing when the steps can't be a recipe", async () => {
    const t = await open({ fromRun: { ...DRAFT, steps: [{ action: "gone.away.v1" }] } });
    expect(sheet()).toBeNull();
    expect(t.toastError.mock.calls[0]?.[0]).toMatch(/can’t be kept as a recipe/);
  });
});
