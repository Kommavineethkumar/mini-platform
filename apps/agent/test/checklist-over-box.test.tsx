// @vitest-environment happy-dom
// The checklist over the message box: as it is while its run works, one line once every item is done and the run has
// ended, and gone once a later message started another run. One with an item left stays (`checklistOverBox`).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { Run, TodoItem } from "../src/core/types";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); });

const READ: TodoItem = { id: "a", text: "Read the launch note", status: "done" };
const DONE: TodoItem[] = [READ, { id: "b", text: "Write the checklist note", status: "done" }];
const LEFT: TodoItem[] = [READ, { id: "b", text: "Write the checklist note", status: "in_progress" }];

async function show(items: TodoItem[], run: Pick<Run, "status" | "todo"> | undefined, compact = false) {
  const running = run?.status === "running";
  const c = {
    followUpDefault: () => "queue", todoItems: () => items, todoRun: () => run, attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, set: () => {},
  };
  const s = { conv: { id: "c" }, session: { running, queue: [] }, skills: [], models: [{ id: "m1", name: "M1" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", runs: {} };
  await act(async () => { render(<Composer c={c as never} s={s as never} compact={compact} />, root); });
}
const head = () => root.querySelector<HTMLButtonElement>(".todo-head");

describe("the checklist over the message box", () => {
  for (const compact of [false, true]) {
    it(`folds to one line once it is done and its run has ended${compact ? " (side panel)" : ""}`, async () => {
      await show(DONE, { status: "running", todo: DONE }, compact);
      expect(root.querySelectorAll(".todo li")).toHaveLength(2);
      await show(DONE, { status: "done", todo: DONE }, compact);
      expect(root.querySelectorAll(".todo li")).toHaveLength(0);
      expect(head()?.textContent).toBe("Checklist2 of 2 done");
      expect(head()?.getAttribute("aria-expanded")).toBe("false");
      await act(() => head()?.click());
      expect(root.querySelectorAll(".todo li")).toHaveLength(2);
    });
  }
  it("keeps the person's own choice when the run ends", async () => {
    await show(DONE, { status: "running", todo: DONE });
    await act(() => head()?.click());
    await act(() => head()?.click());
    await show(DONE, { status: "done", todo: DONE });
    expect(root.querySelectorAll(".todo li")).toHaveLength(2);
  });
  it("is gone once a later message started a run without one, and an unfinished one stays", async () => {
    await show(DONE, { status: "running" });
    expect(head()).toBeNull();
    await show(DONE, { status: "done" });
    expect(head()).toBeNull();
    await show(LEFT, { status: "done", todo: LEFT });
    expect(root.querySelectorAll(".todo li")).toHaveLength(2);
    await show(LEFT, { status: "done" });
    expect(root.querySelectorAll(".todo li")).toHaveLength(2);
  });
});
