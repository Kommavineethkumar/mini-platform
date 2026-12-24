// @vitest-environment happy-dom
// "Keep steps as a recipe…": what a finished run's steps become (joined, asked for, left out, or not offered at all), and the
// row in the answer's ⋯ menu that opens Recipes' editor with them and saves nothing itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { MessageMenu } from "../src/ui/MessageMenu";
import { KEEP_STEPS_LABEL, keepSteps, stepsRecipe, stepsView, withWholeAnswers } from "../src/ui/keepSteps";

const text = { type: "string" };
const act_ = (id: string, sideEffect: string, properties: Record<string, unknown> = {}, required: string[] = [], appId = `dev.mini.${id.split(".")[0]}`) => ({ id, appId, sideEffect, title: id, input: { type: "object", properties, required } });
const ACTIONS = [
  act_("notes.list.v1", "none", { limit: { type: "integer" } }),
  act_("notes.get.v1", "none", { id: text }),
  act_("notes.create.v1", "local", { text, kind: { type: "string", enum: ["note", "clip"] }, kinFrom: text }),
  act_("notes.append.v1", "local", { noteId: text, text }),
  act_("notes.update.v1", "local", { id: text, text, expectedUpdatedAt: { type: "number" } }),
  act_("notes.append.undo.v1", "local", { noteId: text }),
  act_("teamboard.task.create.v1", "external", { title: { type: "string", title: "What needs doing" }, notes: text, due: text, labels: { type: "array", items: text } }),
  act_("teamboard.task.update.v1", "external", { id: text, column: text }),
  act_("files.write.many.v1", "local", { files: { type: "array" } }),
  act_("files.move.v1", "local", { from: text, to: text }),
  act_("spending.show.v1", "local", { entry: { type: "integer" }, entryId: { type: "integer" } }),
  act_("files.sum.v1", "local", { hash: text }, ["hash"]),
  act_("terminal.run.v1", "external", { command: text }),
  act_("browser.open.v1", "local", { url: text }),
  act_("browser.navigate.v1", "external", { url: text }),
  act_("browser.read.v1", "none", { tabId: text }),
  act_("browser.click.v1", "external", { ref: text }),
  act_("platform.web.fetch.v1", "external", { url: text }),
  act_("recipes.save.v1", "local"), act_("agent.ask.v1", "external"),
] as never[];
const NOON = Date.UTC(2026, 11, 24, 12);
let n = 0;
const did = (action: string, input: unknown = {}, output: unknown = {}, more: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", action, title: action, input, output, status: "ok", startedAt: NOON, ...more });
const ran = (prompt: string, steps: Step[], more: Partial<Run> = {}): Run => ({ id: "run_1", conversationId: "conv_1", title: "Plan the picnic", prompt, status: "done", mode: "ask", startedAt: NOON, endedAt: NOON + 5000, steps, segments: [], grantsUsed: ["teamboard.task.create.v1"], ...more }) as unknown as Run;
const kept = (prompt: string, steps: Step[], more?: Partial<Run>, tz = 0) => stepsRecipe(ran(prompt, steps, more), ACTIONS, tz);
const note = (id = "note_8fk2") => ({ id, note: { id, title: "Picnic" }, undo: { action: "notes.delete.v1", input: { id } } });

describe("what it keeps", () => {
  it("drops the look-ups nobody used, keeps the order, and asks for the words that were typed", () => {
    expect(kept("List my notes, make a note called Picnic plan and add a task Buy bread", [
      did("notes.list.v1", {}, { notes: [{ id: "note_old1", title: "Old" }] }),
      did("notes.create.v1", { text: "Picnic plan", kind: "note", kinFrom: "conv_1" }, note()),
      did("teamboard.task.create.v1", { title: "Buy bread", labels: ["home"] }, { task: { id: "task_11" } }),
    ])).toEqual({
      title: "Plan the picnic", left: [], wrote: [],
      inputs: [{ name: "text", label: "Text", type: "text", default: "Picnic plan", required: true }, { name: "title", label: "What needs doing", type: "text", default: "Buy bread", required: true }],
      steps: [{ action: "notes.create.v1", input: { text: "{{text}}", kind: "note" } }, { action: "teamboard.task.create.v1", input: { title: "{{title}}", labels: ["home"] } }],
    });
  });
  it("carries nothing of what was allowed in the chat", () => {
    expect(JSON.stringify(kept("Add a task Buy bread", [did("teamboard.task.create.v1", { title: "Buy bread" }, {}, { resolvedBy: "user", invocation: "inv_1" } as never)]))).not.toMatch(/grant|allow|inv_1|mode/i);
  });
  it("asks for a note's title when only its first line was typed, and says whose the other words are", () => {
    const r = kept("make a note called groceries", [did("notes.create.v1", { text: "# Groceries\n\nMilk, eggs and bread" }, note())]);
    expect(r?.steps[0]?.input).toEqual({ text: "# {{title}}\n\nMilk, eggs and bread" });
    expect(r?.inputs).toMatchObject([{ name: "title", default: "Groceries" }]);
    expect(r?.wrote).toEqual([1]);
  });
  it("leaves out failed and refused steps", () => {
    expect(kept("Add Milk", [did("notes.create.v1", {}, undefined, { status: "error" }), did("notes.create.v1", {}, undefined, { status: "denied" }), did("notes.create.v1", { text: "Milk" }, note())])?.steps).toHaveLength(1);
  });
  it("leaves out what only guards one call", () => {
    expect(kept("Change it", [did("notes.update.v1", { id: "note_old1", text: "x", expectedUpdatedAt: 1798000000000 })])?.steps[0]?.input).toEqual({ id: "note_old1", text: "x" });
  });
});

describe("joining", () => {
  it("joins an id a step before had just made, also inside a text, by where it stands in the recipe", () => {
    const r = kept("Do it", [
      did("notes.list.v1", {}, { notes: [] }),
      did("notes.create.v1", { text: "Plan" }, note()),
      did("notes.append.v1", { noteId: "note_8fk2", text: "x" }, { noteId: "note_8fk2" }),
      did("teamboard.task.create.v1", { title: "t", notes: "See mini://notes/note_8fk2 first" }, {}),
    ]);
    expect(r?.steps.map((s) => s.input)).toEqual([{ text: "Plan" }, { noteId: "{{steps.0.output.id}}", text: "x" }, { title: "t", notes: "See mini://notes/{{steps.0.output.id}} first" }]);
  });
  it("keeps the look-up whose text is used, and none of that text", () => {
    const secretish = "A long private text of a note, forty characters or more";
    const r = kept("Copy it", [did("notes.get.v1", { id: "note_old1" }, { id: "note_old1", text: secretish }), did("notes.create.v1", { text: secretish }, note())]);
    expect(r?.steps).toEqual([{ action: "notes.get.v1", input: { id: "note_old1" } }, { action: "notes.create.v1", input: { text: "{{steps.0.output.text}}" } }]);
    expect(r?.wrote).toEqual([]);
  });
  it("keeps the page that was opened with the reading of it", () => {
    const page = "The whole text of the page as it was read just now";
    const r = kept("Save https://example.com as a note", [did("browser.navigate.v1", { url: "https://example.com" }, { tabId: "tab_12" }), did("browser.read.v1", {}, { text: page }), did("notes.create.v1", { text: page }, note())]);
    expect(r?.steps.map((s) => s.input)).toEqual([{ url: "{{url}}" }, {}, { text: "{{steps.1.output.text}}" }]);
    expect(r?.inputs).toMatchObject([{ name: "url", type: "url", default: "https://example.com" }]);
  });
  it("leaves a value fixed that was picked from a list, was there before, stands at two places or could be chance", () => {
    const fixed = (output: unknown, value: string, before: Step[] = []) => kept("Do it", [...before, did("notes.get.v1", {}, output), did("notes.append.v1", { noteId: value, text: "x" })])?.steps.at(-1)?.input.noteId;
    expect(fixed({ notes: [{ id: "note_old1" }] }, "note_old1")).toBe("note_old1");
    expect(fixed({ id: "note_old1" }, "note_old1", [did("notes.get.v1", { id: "note_old1" }, {})])).toBe("note_old1");
    expect(fixed({ first: "note_old1", second: "note_old1" }, "note_old1")).toBe("note_old1");
    expect(fixed({ column: "To do" }, "To do")).toBe("To do");
    expect(fixed({ id: "note_old1" }, "note_old1")).toBe("{{steps.0.output.id}}");
  });
});

describe("days and words", () => {
  const due = (prompt: string, value: string, more?: Partial<Run>, tz?: number) => kept(prompt, [did("teamboard.task.create.v1", { title: "x", due: value })], more, tz)?.steps[0]?.input.due;
  it("turns a day into its word only when the message says that word", () => {
    expect(due("Add it for today", "2026-12-24")).toBe("{{today}}");
    expect(due("Add it for tomorrow", "2026-12-25T09:00")).toBe("{{tomorrow}}T09:00");
    expect(due("Add it for Friday", "2026-12-25")).toBe("2026-12-25");
    expect(due("Add it for today", "2026-12-25")).toBe("2026-12-25");
    expect(due("Add it for today", "2026-12-24T09:00:00Z")).toBe("2026-12-24T09:00:00Z");
  });
  it("reads the day where the person is, and not for a run that went past midnight", () => {
    expect(due("Add it for today", "2026-12-25", {}, 780)).toBe("{{today}}");
    expect(due("Add it for today", "2026-12-24", { endedAt: NOON + 86_400_000 })).toBe("2026-12-24");
  });
  it("takes one small word for the person's own only in quotes", () => {
    const title = (prompt: string, t: string) => kept(prompt, [did("teamboard.task.create.v1", { title: t })])?.steps[0]?.input.title;
    expect(title("add the milk task", "milk")).toBe("milk");
    expect(title("add “milk” to the board", "milk")).toBe("{{title}}");
    expect(title("make a task for me", "Task")).toBe("Task");
    expect(title("add Milkshake", "Milk")).toBe("Milk");
  });
});

describe("what is not in it, or not offered", () => {
  it("names pages it pressed in, commands and helpers", () => {
    const make = did("notes.create.v1", { text: "Done" }, note());
    expect(kept("Do it", [did("browser.click.v1", { ref: "e1" }), did("terminal.run.v1", { command: "ls" }), did("agent.delegate.v1", {}, {}, { virtual: "delegate" }), make])).toMatchObject({ left: ["helper", "pages", "terminal"], steps: [{ action: "notes.create.v1" }] });
  });
  it("is not offered when only those are left, or only look-ups", () => {
    expect(kept("Do it", [did("terminal.run.v1", { command: "ls" })])).toBeUndefined();
    expect(kept("Do it", [did("notes.list.v1"), did("platform.web.fetch.v1", { url: "https://example.com" })])).toBeUndefined();
  });
  it("is not offered when a step needs what no step can do", () => {
    const out = "forty characters of what the command printed, or more";
    expect(kept("Do it", [did("terminal.run.v1", { command: "ls" }, { output: out }), did("notes.create.v1", { text: out }, note())])).toBeUndefined();
    const page = "The whole text of the page as it was read just now";
    expect(kept("Do it", [did("browser.open.v1", { url: "https://a.example" }), did("browser.click.v1"), did("browser.read.v1", {}, { text: page }), did("notes.create.v1", { text: page }, note())])).toBeUndefined();
  });
  it("is not offered when it can't tell which of the things it had just made was used", () => {
    expect(kept("Do it", [did("files.write.many.v1", { files: [] }, { written: [{ path: "docs/a1.md" }] }), did("files.move.v1", { from: "docs/a1.md", to: "b" })])).toBeUndefined();
    expect(kept("Do it", [did("spending.show.v1", {}, { entryId: 7 }), did("spending.show.v1", { entryId: 7 })])).toBeUndefined();
  });
  it("is not offered with a secret, a cut or masked value, a template or a one-time key in a step", () => {
    for (const t of ["the key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", "card 4242 4242 4242 4242", "was [redacted]", "Hello {{name}}"]) expect(kept("Do it", [did("notes.create.v1", { text: t }, note())]), t).toBeUndefined();
    expect(kept("Do it", [did("notes.create.v1", { text: "x", password: "hunter2" })])).toBeUndefined();
    expect(kept("Do it", [did("notes.create.v1", { _truncated: true, preview: "{" })])).toBeUndefined();
    expect(kept("Do it", [did("files.sum.v1", { hash: "abc" })])).toBeUndefined();
  });
  it("is not offered for a run that did not finish, was private, was steered by a page, took something back or is long", () => {
    const steps = () => [did("notes.create.v1", { text: "Milk" }, note())];
    expect(kept("Do it", steps())).toBeDefined();
    for (const more of [{ status: "error" }, { dryRun: true }, { guard: { at: 1 } }, { context: { private: true } }, { parentRunId: "r" }] as never[]) expect(kept("Do it", steps(), more)).toBeUndefined();
    expect(kept("Do it", [...steps(), did("notes.append.undo.v1", { noteId: "note_8fk2" })])).toBeUndefined();
    expect(kept("Do it", [...steps(), did("other.gone.v1")])).toBeUndefined();
    expect(kept("Do it", Array.from({ length: 11 }, steps).flat())).toBeUndefined();
  });
});

describe("the row", () => {
  let root: HTMLElement;
  const openView = vi.fn(), invoke = vi.fn(), toastError = vi.fn(), get = vi.fn();
  const controller = (actions = ACTIONS) => ({ state: { actions }, mini: { ui: { openView, toastError }, invoke }, store: { kv: { get } }, set() {} }) as never;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.resetAllMocks(); });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); });
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const row = () => rows().find((b) => b.querySelector(".l")?.textContent === KEEP_STEPS_LABEL);
  const show = async (run: Run, c = controller()) => {
    await act(() => render(<MessageMenu c={c} itemId="i1" text="Done. It is in your notes." what="answer" notes={{ id: "conv_1", title: "Picnic" }} onRegenerate={() => {}} onRoutine={() => {}} keepSteps={() => keepSteps(c, {}, run)} />, root));
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click(); });
  };
  const good = () => ran("Note Milk", [did("notes.create.v1", { text: "Milk" }, note())]);

  it("opens Recipes with the draft, and saves and runs nothing; the menu stays within ten rows", async () => {
    const run = good();
    await show(run);
    expect(rows().length).toBeLessThanOrEqual(10);
    await act(async () => { row()?.click(); });
    expect(openView.mock.calls).toEqual([[stepsView(stepsRecipe(run, ACTIONS, 0) as never)]]);
    expect(invoke).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });
  it("is not there without Recipes, for a run that can't be kept, or in a worktree thread", async () => {
    await show(ran("What is on?", [did("notes.list.v1")]));
    expect(rows().length).toBeGreaterThan(0);
    expect(row()).toBeUndefined();
    expect(keepSteps(controller(ACTIONS.filter((a: { id: string }) => a.id !== "recipes.save.v1")), {}, good())).toBeUndefined();
    expect(keepSteps(controller(), { worktree: {} as never }, good())).toBeUndefined();
  });
  it("reads an answer the store had put aside before it joins, and says so when it is gone", async () => {
    const long = "x y ".repeat(3000);
    const run = ran("Copy it", [did("notes.get.v1", { id: "note_old1" }, { _truncated: true, preview: "{" }, { outputRef: "out:run_1:s1" }), did("notes.append.v1", { noteId: "note_2", text: "x" }, { _truncated: true, preview: "{" }, { outputRef: "out:run_1:s2" })]);
    get.mockResolvedValue({ v: 1, text: JSON.stringify({ text: long }) });
    const whole = await withWholeAnswers(run, get, ACTIONS);
    expect(whole?.steps[0]?.output).toEqual({ text: long });
    get.mockResolvedValue(undefined);
    await show(run);
    await act(async () => { row()?.click(); });
    await vi.waitFor(() => expect(toastError.mock.calls[0]?.[0]).toMatch(/can’t be kept/));
    expect(openView).not.toHaveBeenCalled();
  });
});
