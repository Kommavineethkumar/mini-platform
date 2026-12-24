// @vitest-environment happy-dom
// The line about apps under a finished reply: one quiet link beside "See steps" that opens into what was done in each app,
// with the way to the limits in Settings.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ActionInfo, Run, Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";

const step = (id: string, p: Partial<Step>): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 0, ...p });
const base = {
  id: "r1", conversationId: "c1", title: "Plan", prompt: "Plan my week", startedAt: 1000, endedAt: 4300, mode: "ask", research: false, maxSteps: 25, status: "done",
  segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", steps: [],
} as unknown as Run;
const actions = [{ id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search notes", sideEffect: "none", agentUse: "read" }] as unknown as ActionInfo[];

let root: HTMLElement;
let opened: unknown[], loaded: string[];
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); opened = []; loaded = []; });
afterEach(() => { render(null, root); root.remove(); });
const show = async (run: Run) => {
  const c = {
    state: { runs: {}, sessions: {}, actions }, subscribeRun: () => () => {}, loadRun: async (id: string) => { loaded.push(id); },
    mini: { ui: { openView: (spec: unknown) => { opened.push(spec); } } },
  } as unknown as Controller;
  await act(async () => { render(<RunBody run={run} c={c} />, root); });
};
const link = () => root.querySelector<HTMLButtonElement>(".run-foot .run-apps");

it("shows one line, opens it in place, and leads to the setting", async () => {
  await show({ ...base, steps: [step("a", { action: "notes.search.v1", risk: "read" }), step("b", { action: "teamboard.task.create.v1", title: "Create a task", risk: "write_local" })] });
  expect(link()?.textContent).toBe("Read Notes · Changed Teamboard");
  expect(link()?.getAttribute("aria-expanded")).toBe("false");
  // The app it changed is named, so the change is not counted a second time beside it.
  expect(root.querySelector(".run-summary")?.textContent).toBe("3s");
  expect(root.querySelector(".ag-apps")).toBeNull();
  await act(async () => { link()?.click(); });
  expect(link()?.getAttribute("aria-expanded")).toBe("true");
  expect([...root.querySelectorAll(".ag-apps li")].map((li) => li.textContent)).toEqual(["TeamboardChanged: Create a task", "Notes · agents may only read itRead: Search notes"]);
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".ag-apps button")].at(-1)?.click(); });
  expect(opened).toEqual([{ app: "core", view: "settings", params: { section: "agent", row: "agent-apps" } }]);
});

it("adds nothing under a reply that used no app, or while the run works", async () => {
  await show(base);
  expect(root.querySelector(".run-foot")).not.toBeNull();
  expect(link()).toBeNull();
  await show({ ...base, status: "running", steps: [step("a", { action: "notes.search.v1", risk: "read" })] });
  expect(link()).toBeNull();
});

it("reads a helper's run that is not here yet, once", async () => {
  await show({ ...base, steps: [step("a", { action: "notes.search.v1", risk: "read" }), step("d", { virtual: "delegate", subRunId: "sub" })] });
  expect(loaded).toEqual(["sub"]);
});
