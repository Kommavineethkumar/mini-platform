// @vitest-environment happy-dom
// AGT-02 (ask and watch a run): the footer under a finished run in the Agent's thread says its time and what it changed in
// one quiet line, with the price only when the run has a spending cap; its steps, price, tokens and model are the line's
// tooltip, and the way to its steps is "See steps"; a running run has no footer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";

const step = (id: string, p: Partial<Step>): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 0, ...p });
const base = {
  id: "r1", conversationId: "c1", title: "Q3", prompt: "Compare", startedAt: 1000, mode: "ask", research: false, maxSteps: 25,
  // The steps are in the record; the thread shows only the reply here, so the footer is the subject.
  segments: [{ type: "text", text: "Northwind Print is over budget." }],
  tokens: { inputTokens: 1200, outputTokens: 300 }, grantsUsed: [], sources: [], origin: "ui", model: "sonnet",
  steps: [step("a", { action: "files.read.v1", risk: "read" }), step("b", { action: "notes.read.v1", risk: "read" }), step("c", { action: "notes.read.v1", risk: "read" }), step("d", { action: "compute.v1", risk: "read" })],
} as unknown as Run;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const opened: unknown[] = [];
const show = async (run: Run, runs: Record<string, Run> = {}) => {
  const c = { state: { runs, sessions: {} }, subscribeRun: () => () => {}, mini: { ui: { openView: (spec: unknown) => { opened.push(spec); } } } } as unknown as Controller;
  await act(async () => { render(<RunBody run={run} c={c} />, root); });
};

it("leads the footer with the time and nothing changed, and keeps the step count for the tooltip", async () => {
  await show({ ...base, status: "done", endedAt: 4300 });
  const foot = root.querySelector(".run-foot");
  expect(foot?.querySelector(".run-summary")?.textContent).toBe("3s · Nothing changed on your computer");
  expect(foot?.querySelector(".run-facts")?.getAttribute("title")).toContain("4 steps");
  expect(foot?.querySelector(".run-summary")?.textContent).not.toMatch(/step/);
  expect(foot?.textContent).toContain("1.2k in / 300 out");
  expect(foot?.textContent).toContain("sonnet");
  // Tokens and model are the facts' tooltip and stay in the text a screen reader reads.
  expect(foot?.querySelector(".run-facts")?.getAttribute("title")).toContain("1.2k in / 300 out");
  // The time is said once.
  expect(foot?.textContent?.match(/\b3s\b/g)).toHaveLength(1);
});

it("says what a run changed, counting its sub-task's record", async () => {
  const sub = { ...base, id: "sub", steps: [step("m", { action: "mail.send.v1", risk: "send_publish" })], status: "done" } as Run;
  await show({ ...base, status: "done", endedAt: 2000, files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n1", existed: false, at: 0 }],
    steps: [step("w", { action: "notes.create.v1", risk: "write_local" }), step("t", { action: "browser.open.v1", risk: "write_local" }), step("s", { virtual: "delegate", subRunId: "sub" })] }, { sub });
  expect(root.querySelector(".run-summary")?.textContent).toBe("1s · 1 note written, 1 tab opened, 1 message sent");
});

it("has no footer while the run is going", async () => {
  await show({ ...base, status: "running" });
  expect(root.querySelector(".run-foot")).toBeNull();
});

it("opens the run from See steps, the footer's one door to its steps", async () => {
  opened.length = 0;
  await show({ ...base, status: "done", endedAt: 4300 });
  const link = root.querySelector<HTMLButtonElement>(".run-foot .run-trace");
  expect(link?.textContent).toBe("See steps");
  expect(root.querySelector(".run-foot")?.textContent).not.toContain("Open trace");
  await act(async () => { link?.click(); });
  expect(opened).toEqual([{ view: "run", params: { runId: "r1" }, slot: "pane" }]);
});

it("puts no price line above the reply, and none on the footer when the run has no spending cap", async () => {
  await show({ ...base, status: "done", endedAt: 4300, cost: { usd: 0.114, unpriced: true } });
  expect(root.querySelector('[aria-label="Run cost"]')).toBeNull();
  expect(root.querySelector(".run-summary")?.textContent).not.toContain("$");
  expect(root.textContent).not.toMatch(/unlimited|estimated price/);
  // The price is the tooltip's, in the same words.
  expect(root.querySelector(".run-facts")?.getAttribute("title")).toContain("Cost about $0.11");
});

it("shows the price on the footer line only against a spending cap, as an estimate when it is one", async () => {
  await show({ ...base, status: "done", endedAt: 4300, cost: { usd: 0.114, unpriced: true }, costBudgetUsd: 2 });
  expect(root.querySelector(".run-summary")?.textContent).toBe("3s · Nothing changed on your computer · about $0.11 of $2.00");
  expect(root.querySelector(".run-facts")?.getAttribute("title")).toContain("Cost about $0.11 of $2.00");
  // Read aloud once.
  expect(root.querySelector(".run-facts")?.textContent?.match(/\$0\.11/g)).toHaveLength(1);
});

it("says some changes may not be listed when the record is not complete", async () => {
  await show({ ...base, status: "stopped", endedAt: 4300, steps: [step("m", { action: "mail.send.v1", risk: "send_publish", status: "stopped" })] });
  expect(root.querySelector(".run-summary")?.textContent).toBe("3s · Some changes may not be listed");
});
