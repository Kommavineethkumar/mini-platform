// @vitest-environment happy-dom
// What stands under a reply, a failure and a list of changes: each fact once, and every way to act still there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appsLine, appsUsed } from "../src/core/apps-used";
import { plainFailure } from "../src/core/failureWords";
import { togetherLine } from "../src/core/together";
import type { Run, Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
import { runFailureWords } from "../src/ui/runFailure";
import { skillWords } from "../src/ui/SkillsSheet";
import { threadCardOf } from "../src/ui/threadCard";

const step = (id: string, p: Partial<Step>): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 0, ...p }) as Step;
const base = {
  id: "r1", conversationId: "c1", title: "Lisbon", prompt: "Set up my trip", startedAt: 1000, endedAt: 9000, mode: "ask", research: false, maxSteps: 25, status: "done",
  segments: [{ type: "text", text: "Lisbon is set up." }], tokens: { inputTokens: 1200, outputTokens: 300 }, grantsUsed: [], sources: [], origin: "ui", model: "sonnet", steps: [],
} as unknown as Run;
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const show = async (run: Run, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
  const c = { state: { runs: {}, sessions: {}, actions: [], ...over }, subscribeRun: () => () => {}, mini: { ui: { openView: vi.fn() } }, ...extra } as unknown as Controller;
  await act(async () => { render(<RunBody run={run} c={c} />, root); });
  return c;
};
const change = (title: string, app: string, state: string, stepId?: string) => ({ action: `${app.toLowerCase()}.add.v1`, title, app, state, ...(stepId ? { stepId } : {}) });

describe("a list of changes made together", () => {
  const list = (states: [string, string], status = "ok") => {
    const steps = [
      step("t", { virtual: "together", title: "Set up Lisbon", status: status as Step["status"], together: { title: "Set up Lisbon", status: "made", changes: [change("Add a trip", "Trips", states[0], "a"), change("Add a bill", "Bills", states[1], "b")] } as never }),
      step("a", { action: "trips.add.v1", risk: "write_local", status: states[0] === "made" ? "ok" : "error" }),
      step("b", { action: "bills.add.v1", risk: "write_local", status: states[1] === "made" ? "ok" : "error" }),
    ];
    return { ...base, steps, segments: [...steps.map((s) => ({ type: "tools", stepId: s.id })), { type: "text", text: "Lisbon is set up." }] } as unknown as Run;
  };
  it("has a line for each change on its card, and the steps above count none of them again", async () => {
    await show(list(["made", "failed"]));
    const head = root.querySelector(".steps-sum")?.textContent ?? "";
    expect(head).toBe("1 step");
    expect(root.querySelectorAll(".together-change")).toHaveLength(2);
  });
  it("says that nothing was changed after a no, not that something went wrong", () => {
    const t = { title: "x", status: "none", changes: [change("Add a trip", "Trips", "not-made")] } as never;
    expect(togetherLine(t, { live: false, denied: true })).toBe("You said no, so nothing was changed");
  });
});

describe("under a reply", () => {
  it("is one line: the reply's buttons, the time, the apps and See steps", async () => {
    await show({ ...base, steps: [step("a", { action: "notes.create.v1", appId: "dev.mini.notes", risk: "write_local" } as never)] }, { actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note" }] });
    const foot = root.querySelector(".run-foot") as HTMLElement;
    expect(foot.querySelector(".msg-actions [aria-label='Copy reply']")).not.toBeNull();
    expect(root.querySelectorAll(".msg-actions")).toHaveLength(1);
    const words = [...foot.querySelectorAll(".run-summary, .run-apps, .run-trace")].map((e) => e.textContent);
    expect(words).toEqual(["8s", "Changed Notes", "See steps"]);
  });
  it("counts the apps when many were only read", () => {
    const ids = ["notes", "bills", "trips", "chores"], actions = ids.map((a) => ({ id: `${a}.list.v1`, appId: `dev.mini.${a}`, appName: a, title: "List" }));
    const used = appsUsed({ ...base, steps: ids.map((a) => step(a, { action: `${a}.list.v1`, risk: "read" })) }, {}, actions as never);
    expect(appsLine(used)).toBe("Read 4 apps");
  });
});

describe("a failure", () => {
  it("is its reason, then one row with everything that can be done about it", async () => {
    const run = { ...base, status: "error", error: "401 invalid api key", segments: [] } as unknown as Run;
    await show(run, { conv: { id: "c1", lastRunId: "r1", lastStatus: "error", items: [] } }, { retryRun: async () => true });
    const failed = root.querySelector(".run-failed") as HTMLElement;
    expect([...failed.children].map((e) => e.className)).toHaveLength(2);
    expect([...failed.querySelectorAll(".run-failed-acts button")].map((b) => b.textContent)).toEqual(["Open AI settings", "Retry"]);
  });
  it("puts a service's spending limit and a wrong input in plain words", () => {
    expect(runFailureWords("Spend limit reached")?.help).toBe("settings");
    expect(plainFailure("Tool arguments do not match the tool schema.")).toBe("The agent asked for this in a way the app does not understand.");
  });
});

it("keeps the host's line about something private on the card in the chat", () => {
  const cell = { text: "Board", source: "mini" };
  const card = { v: 1, kind: "change", risk: "medium", title: "Create a task", what: cell, where: cell, undo: { ...cell, state: "partly" }, private: "Has “Dentist” from your Schedule. Everyone in Launch would see it." };
  expect(threadCardOf({ risk: "medium", detail: { card } })?.private).toBe(card.private);
  expect(threadCardOf({ risk: "medium", detail: { card: { ...card, private: "" } } })).not.toHaveProperty("private");
});

it("calls a skill by words", () => {
  expect(["draft-reply", "recap_my-browsing", "x"].map(skillWords)).toEqual(["Draft reply", "Recap my browsing", "X"]);
});
