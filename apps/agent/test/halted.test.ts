// AGT-09 · The "Halted safely" card's words (ui/halted.ts) and the Tasks row menu's controls (ui/runControls.ts).
import { describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import { haltedBatch, haltedSummary as summaryOf, haltedWhy } from "../src/ui/halted";
import { runControls } from "../src/ui/runControls";

const run = (o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "c1", title: "Tidy Downloads", prompt: "Tidy Downloads", status: "stopped", reason: "stopped", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o } as Run);
let n = 0;
const step = (title: string, o: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", action: "files.move.v1", title, status: "ok", risk: "write_local", startedAt: 1, endedAt: 2, ...o });
const moves = (k: number) => Array.from({ length: k }, (_, i) => step(i === k - 1 ? "Move invoice-0912.pdf" : `Move file ${i + 1}`, { title: i === k - 1 ? "Move invoice-0912.pdf" : "Move a file" }));
/** The card's words for a run that must have them. */
const haltedSummary = (r: Run) => {
  const h = summaryOf(r);
  if (!h) throw new Error("no card");
  return h;
};
const todo = (done: number, total: number) => Array.from({ length: total }, (_, i) => ({ text: `File ${i + 1}`, status: i < done ? ("done" as const) : ("pending" as const) }));

describe("AGT-09 · Halted safely: what finished and what was left", () => {
  it("counts the checklist it was working through and names the step it finished last (the mock's 5 moved, 6 left)", () => {
    const h = haltedSummary(run({ steps: moves(5), todo: todo(5, 11) }));
    expect(h.title).toBe("Stopped");
    expect(h.why).toBe("Stopped before it finished.");
    expect(h.where).toBe("It finished “Move invoice-0912.pdf” and stopped before the next step.");
    expect(h.counts).toBe("5 of 11 checklist items are done; 6 are left.");
    expect(h.left).toEqual(["File 6", "File 7", "File 8"]);
    expect(h.more).toBe(3);
    // What went through comes from the run's own steps: changes only, counted per kind.
    expect(h.made).toBe("What went through: Move a file (4), Move invoice-0912.pdf.");
    expect(h.unsure).toEqual([]);
  });

  it("says it stopped part way through its answer when some of it is there, and before doing anything when none is", () => {
    expect(haltedSummary(run()).lead).toBe("It stopped before doing anything.");
    expect(haltedSummary(run({ segments: [{ type: "text", text: "Spring makes each bean" }] })).lead).toBe("It stopped part way through its answer.");
    expect(haltedSummary(run({ segments: [{ type: "text", text: " " }] })).lead).toBe("It stopped before doing anything.");
  });

  it("counts an approved plan before the checklist, and never a plan-mode run's plan (that plan is its answer)", () => {
    const plan = { id: "p", title: "Tidy", summary: "", status: "executing" as const, createdAt: 1, steps: [{ id: "a", text: "Sort PDFs", status: "done" as const }, { id: "b", text: "Sort images", status: "in_progress" as const }, { id: "c", text: "Delete empties", status: "pending" as const }] };
    expect(haltedSummary(run({ steps: moves(2), plan, todo: todo(1, 1) })).counts).toBe("1 of 3 plan steps is done; 2 are left.");
    expect(haltedBatch(run({ plan, interactionMode: "plan", todo: todo(1, 2) }))?.noun[0]).toBe("checklist item");
    expect(haltedBatch(run({ plan: { ...plan, status: "draft" } }))).toBeUndefined();
  });

  it("counts the sub-tasks of the last parallel batch when there is no plan or checklist, failed ones apart", () => {
    const fan = step("Run 4 sub-agents", { virtual: "delegate", virtualKind: "fanout", risk: undefined, status: "stopped", children: [
      { id: "k1", subRunId: "x1", task: "Sort PDFs", status: "done", startedAt: 1 },
      { id: "k2", subRunId: "x2", task: "Sort images", status: "error", startedAt: 1 },
      { id: "k3", subRunId: "x3", task: "Sort music", status: "stopped", startedAt: 1 },
      { id: "k4", subRunId: "x4", task: "Sort video", status: "running", startedAt: 1 },
    ] });
    const h = haltedSummary(run({ steps: [step("List Downloads", { risk: "read" }), fan] }));
    expect(h.counts).toBe("1 of 4 parts is done, 1 failed; 2 are left.");
    expect(h.left).toEqual(["Sort music", "Sort video"]);
    expect(h.title).toBe("Stopped");
  });

  it("says which step it stopped at when nothing can be counted", () => {
    const steps = [step("List Downloads", { risk: "read" }), step("Read invoice.pdf", { risk: "read" }), step("Move invoice.pdf"), step("Read photo.jpg", { risk: "read", status: "stopped" })];
    const h = haltedSummary(run({ steps }));
    expect(h.counts).toBeUndefined();
    expect(h.left).toEqual([]);
    expect(h.where).toBe("It finished step 3 of 4, “Move invoice.pdf”, and stopped before the next step. It was stopped during step 4, “Read photo.jpg”.");
    // A read cut off half way changed nothing: still safe.
    expect(h.title).toBe("Stopped");
  });

  it("says so when no step finished, and when it took none", () => {
    expect(haltedSummary(run({ steps: [step("Delete old.zip", { status: "denied", risk: "destructive" }), step("Move a.pdf", { status: "error" })] })).where).toBe("No step finished. It stopped at step 2, “Move a.pdf”.");
    expect(haltedSummary(run()).where).toBe("It stopped before it took any step.");
    expect(haltedSummary(run()).made).toBeUndefined();
  });

  it("drops “safely” when a change was cut off, did not settle, or waited on a request someone may still approve", () => {
    const cut = haltedSummary(run({ steps: [step("Move a.pdf"), step("Move b.pdf", { status: "stopped" })] }));
    expect(cut.title).toBe("Stopped");
    expect(cut.unsure).toEqual(["“Move b.pdf” was going when it stopped and may not have finished."]);
    const unsettled = haltedSummary(run({ steps: [step("Send the report", { risk: "send_publish", unsettled: true })] }));
    expect(unsettled.unsure).toEqual(["“Send the report” was started and did not confirm it took effect; it may still."]);
    // An unsettled step is not claimed as gone through.
    expect(unsettled.made).toBeUndefined();
    const waited = haltedSummary(run({ steps: [step("Send mail", { risk: "send_publish", status: "stopped", request: "req_1", error: "Stopped while waiting for approval: unless the host withdraws the request, someone may still approve it and the action run." })] }));
    expect(waited.unsure[0]).toBe("“Send mail”: Stopped while waiting for approval: unless the host withdraws the request, someone may still approve it and the action run.");
    // A dry run's simulated write changed nothing.
    expect(haltedSummary(run({ steps: [step("Move a.pdf", { status: "stopped", simulated: true })] })).title).toBe("Stopped");
  });

  it("does not report an unconfirmed send as the last completed step", () => {
    const uncertain = step("Send report", { risk: "send_publish", unsettled: true });
    const h = haltedSummary(run({ steps: [step("Read report", { risk: "read" }), uncertain] }));
    expect(h.where).toBe("The last confirmed step was step 1 of 2, “Read report”.");
    expect(h.unsure).toEqual(["“Send report” was started and did not confirm it took effect; it may still."]);
    expect(h.made).toBeUndefined();
    expect(haltedSummary(run({ steps: [uncertain] })).where).toBe("No step was confirmed complete.");
  });

  it("says why, for the person's stop and for each limit", () => {
    expect(haltedWhy(run({ reason: "max_steps", maxSteps: 3 }))).toBe("Reached the step limit (3 steps).");
    expect(haltedWhy(run({ reason: "budget", budget: 20000 }))).toBe("Stopped at the token budget (20,000 tokens).");
    expect(haltedWhy(run({ reason: "cost_budget" }))).toBe("Stopped at the spending limit.");
    expect(haltedWhy(run({ reason: "cost_budget", costBudgetUsd: 2 }))).toBe("Stopped at the $2.00 spending limit.");
    const lead = (usd: number) => haltedSummary(run({ reason: "cost_budget", costBudgetUsd: 0.3, cost: { usd, unpriced: false } })).lead;
    expect(lead(0.25)).toBe("The next step could go over the $0.30 spending limit.");
    expect(lead(0.31)).toBe("Reached the $0.30 spending limit.");
    expect(haltedWhy(run({ reason: "max_minutes" }))).toBe("Stopped at the goal's time limit.");
    expect(haltedWhy(run({ reason: "no_progress" }))).toBe("Stopped because it was not making progress.");
    expect(haltedWhy(run({ reason: "stopped" }))).toBe("Stopped before it finished.");
  });

  it("speaks of a paused run as holding, and has nothing to say of a run that is going or ended well", () => {
    const paused = haltedSummary(run({ status: "running", paused: true, endedAt: undefined, steps: moves(5), todo: todo(5, 11) }));
    expect(paused.where).toBe("It finished “Move invoice-0912.pdf” and is holding before the next step.");
    expect(paused.why).toBe("Paused. It holds before its next step until you resume it.");
    expect(haltedSummary(run({ status: "running", paused: true, takenOver: true })).why).toBe("You took it over. It holds until you hand it back.");
    expect(haltedSummary(run({ status: "running", paused: true })).where).toBe("It is holding before its first step.");
    expect(summaryOf(run({ status: "running" }))).toBeUndefined();
    expect(summaryOf(run({ status: "done", reason: "end_turn" }))).toBeUndefined();
    expect(summaryOf(run({ status: "error" }))).toBeUndefined();
  });
});

describe("AGT-09 · the run row menu's controls", () => {
  const ids = (o: Parameters<typeof runControls>[0], pausing = false) => runControls(o, pausing).map((x) => x.label);
  it("offers Pause, Take over and Stop on a running run, each with one help sentence", () => {
    const items = runControls({ status: "running" }, false);
    expect(items.map((x) => x.label)).toEqual(["Pause", "Take over", "Stop"]);
    for (const x of items) expect(x.help).toMatch(/^[A-Z][^.]*\.( [^.]*\.)?$/);
  });
  it("turns Pause into Cancel pause while pausing and Resume once paused; after a take over, only Hand back and Stop", () => {
    expect(ids({ status: "running" }, true)).toEqual(["Cancel pause", "Take over", "Stop"]);
    expect(ids({ status: "running", paused: true })).toEqual(["Resume", "Take over", "Stop"]);
    expect(ids({ status: "waiting", paused: true, takenOver: true })).toEqual(["Hand back", "Stop"]);
  });
  it("offers nothing on a run that is not going", () => {
    for (const status of ["done", "stopped", "error", "interrupted"] as const) expect(runControls({ status }, false)).toEqual([]);
  });
});
