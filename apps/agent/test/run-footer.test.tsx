// @vitest-environment happy-dom
// AGT-02 (ask and watch a run): the footer under a finished run in the Agent's thread says its steps, its time and what it
// changed, before what it cost and which model; a running run has no footer.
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

const show = async (run: Run, runs: Record<string, Run> = {}) => {
  const c = { state: { runs, sessions: {} }, subscribeRun: () => () => {} } as unknown as Controller;
  await act(async () => { render(<RunBody run={run} c={c} />, root); });
};

it("leads the footer with the steps, the time and nothing changed", async () => {
  await show({ ...base, status: "done", endedAt: 4300 });
  const foot = root.querySelector(".run-foot");
  expect(foot?.querySelector(".run-summary")?.textContent).toBe("4 steps · 3s · nothing changed on your Mac");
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
  expect(root.querySelector(".run-summary")?.textContent).toBe("3 steps · 1s · 1 note written, 1 tab opened, 1 message sent");
});

it("has no footer while the run is going", async () => {
  await show({ ...base, status: "running" });
  expect(root.querySelector(".run-foot")).toBeNull();
});
