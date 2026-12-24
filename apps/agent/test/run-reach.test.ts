// AGT-08: where a run's steps reached (reads, writes in Mini, outside Mini), counted from the run record alone, and the
// receipt's Reversible / Not reversible verdict and short table.
import { describe, expect, it } from "vitest";
import type { Step } from "../src/core/types";
import { reachLine, receiptRows, runReach, runReversibility, sideEffectWords, stepReach } from "../src/ui/runReach";

let seq = 0;
const step = (o: Partial<Step>): Step => ({ id: `s${++seq}`, kind: "tool", title: "t", status: "ok", startedAt: 1, endedAt: 2, ...o });

describe("stepReach", () => {
  it("classes a tool step by the risk the gate recorded", () => {
    expect(stepReach(step({ action: "notes.list.v1", risk: "read" }))).toBe("read");
    expect(stepReach(step({ action: "notes.create.v1", risk: "write_local" }))).toBe("mini");
    expect(stepReach(step({ action: "mcp.github.v1", risk: "write_external" }))).toBe("outside");
    expect(stepReach(step({ action: "mail.send.v1", risk: "send_publish" }))).toBe("outside");
  });

  it("puts a destructive or credential step in Mini or outside by the action's side effect, and says when it cannot", () => {
    expect(stepReach(step({ action: "notes.delete.v1", risk: "destructive" }), { sideEffect: "destructive" })).toBe("mini");
    expect(stepReach(step({ action: "files.delete.v1", risk: "destructive" }), { sideEffect: "local" })).toBe("mini");
    expect(stepReach(step({ action: "cloud.delete.v1", risk: "destructive" }), { sideEffect: "external" })).toBe("outside");
    expect(stepReach(step({ action: "browser.clear.v1", risk: "destructive" }))).toBe("outside");
    expect(stepReach(step({ action: "vault.read_secret.v1", risk: "credential" }))).toBe("unclassified");
  });

  it("falls back to the pure classifier for an older step with no recorded risk", () => {
    expect(stepReach(step({ action: "notes.list.v1" }))).toBe("read");
    expect(stepReach(step({ action: "notes.create.v1" }), { sideEffect: "local" })).toBe("mini");
    expect(stepReach(step({ action: "anything.v1" }), { sideEffect: "none" })).toBe("read");
  });

  it("leaves the loop's own tools and local agents' reports out of reads and writes", () => {
    expect(stepReach(step({ action: "agent.delegate.v1", virtual: "delegate" }))).toBe("loop");
    expect(stepReach(step({ kind: "model" }))).toBe("loop");
    expect(stepReach(step({ kind: "agent", action: "local_agent.edit" }))).toBe("unclassified");
    expect(stepReach(step({ action: undefined }))).toBe("unclassified");
  });
});

describe("the run's own upkeep", () => {
  it("counts the checklist, plan and goal steps as the loop's own, by its mark or an older record's bare name", () => {
    for (const s of [step({ title: "Update the checklist", virtualKind: "upkeep" }), step({ title: "todo" }), step({ title: "todo_update" }), step({ title: "goal_update" })]) expect(stepReach(s), s.title).toBe("loop");
    const run = [step({ action: "notes.search.v1", risk: "read" }), step({ title: "todo" }), step({ action: "notes.create.v1", risk: "write_local" }), step({ title: "Update the checklist", virtualKind: "upkeep" })];
    const t = runReach(run);
    expect(reachLine(t)).toBe("1 read · 1 write in Mini");
    expect(runReversibility({ status: "done", checkpointId: "cp" }, t).label).toBe("Reversible");
  });
  it("still cannot tell for anything that may have changed something, or that only calls itself upkeep", () => {
    for (const s of [step({ title: "bash_background" }), step({ title: "Run a command in the background" }), step({ title: "agent_send" }), step({ title: "bot_state_set" }), step({ title: "board_draw" }), step({ title: "Update the checklist" })]) expect(stepReach(s), s.title).toBe("unclassified");
    expect(stepReach(step({ kind: "agent", action: "local_agent.plan", title: "todo" }))).toBe("unclassified");
    // A real action is classed by what it does, whatever it is titled.
    expect(stepReach(step({ action: "mail.send.v1", risk: "send_publish", title: "todo" }))).toBe("outside");
  });
});

describe("runReach and reachLine", () => {
  it("says only the counts there are: 3 reads, 1 write in Mini", () => {
    const t = runReach([
      step({ action: "files.search.v1", risk: "read" }),
      step({ action: "files.read.v1", risk: "read" }),
      step({ action: "notes.read.v1", risk: "read" }),
      step({ kind: "model" }),
      step({ action: "notes.write.v1", risk: "write_local" }),
    ]);
    expect(t).toMatchObject({ steps: 4, read: 3, mini: 1, outside: 0, unclassified: 0 });
    expect(reachLine(t)).toBe("3 reads · 1 write in Mini");
  });

  it("counts only steps that were carried out; the rest are said apart", () => {
    const t = runReach([
      step({ action: "mail.send.v1", risk: "send_publish", status: "denied" }),
      step({ action: "notes.create.v1", risk: "write_local", status: "error" }),
      step({ action: "notes.read.v1", risk: "read", status: "error" }),
      step({ action: "notes.create.v1", risk: "write_local", simulated: true }),
      step({ action: "notes.create.v1", risk: "write_local", status: "waiting" }),
      step({ action: "agent.ask.v1", virtual: "ask" }),
      step({ kind: "agent", action: "local_agent.edit" }),
    ]);
    expect(t).toMatchObject({ steps: 6, read: 0, mini: 0, outside: 0, loop: 1, denied: 1, failed: 2, failedWrites: 1, failedOutside: 0, simulated: 1, pending: 1, unclassified: 1 });
    expect(reachLine(t)).toBe("1 simulated · 1 not allowed · 2 failed · 1 going · 1 not classified");
  });

  it("uses the action catalog for a step's side effect", () => {
    const t = runReach([step({ action: "cloud.delete.v1", risk: "destructive" })], [{ id: "cloud.delete.v1", sideEffect: "external" }]);
    expect(t.outside).toBe(1);
  });
});

describe("sideEffectWords", () => {
  it("says what an action does in plain words", () => {
    expect(["none", "local", "external", "destructive"].map(sideEffectWords)).toEqual(["only reads", "makes changes in Mini", "acts outside Mini", "can delete"]);
  });
});

describe("runReversibility", () => {
  const done = { status: "done" as const, checkpointId: "ckpt_r" };
  it("is Not reversible once a write reached outside Mini", () => {
    const r = runReversibility(done, runReach([step({ action: "mail.send.v1", risk: "send_publish" })]));
    expect(r).toMatchObject({ label: "Not reversible", kind: "warn" });
  });
  it("is Reversible when only Mini changed and a checkpoint was kept, and has Nothing to undo when nothing changed", () => {
    expect(runReversibility(done, runReach([step({ action: "notes.write.v1", risk: "write_local" })]))).toMatchObject({ label: "Reversible", kind: "ok" });
    expect(runReversibility({ status: "done" }, runReach([step({ action: "notes.list.v1", risk: "read" })]))).toMatchObject({ label: "Nothing to undo", kind: "neutral", why: "Nothing was changed." });
    expect(runReversibility({ status: "done", dryRun: true }, runReach([step({ action: "notes.write.v1", risk: "write_local", simulated: true })])).why).toContain("dry run");
  });
  it("can't tell without a checkpoint, with an unclassified step, a failed outside step, or a run still going", () => {
    expect(runReversibility({ status: "done" }, runReach([step({ action: "notes.write.v1", risk: "write_local" })])).label).toBe("Can't tell");
    expect(runReversibility(done, runReach([step({ kind: "agent", action: "local_agent.edit" })])).label).toBe("Can't tell");
    expect(runReversibility(done, runReach([step({ action: "mail.send.v1", risk: "send_publish", status: "error" })])).label).toBe("Can't tell");
    expect(runReversibility({ status: "done" }, runReach([step({ action: "notes.write.v1", risk: "write_local", status: "error" })])).label).toBe("Can't tell");
    expect(runReversibility(done, runReach([step({ action: "notes.write.v1", risk: "write_local", status: "error" })])).label).toBe("Reversible");
    expect(runReversibility({ status: "running" }, runReach([])).label).toBe("Can't tell");
  });
});

describe("receiptRows", () => {
  const doc = (o: Partial<Step> = {}) => step({ action: "fixture.share.v1", risk: "send_publish", ...o });
  const receipt = (t: ReturnType<typeof runReach>) => Object.fromEntries(receiptRows({
    started: "now", cost: "Free", tokens: "0 tokens", checkpoint: false, grants: 0, t,
  }));

  it.each(["error", "stopped"] as const)("does not say nothing left Mini for an outside write marked %s", status => {
    const tally = runReach([doc({ status })]);
    expect(tally).toMatchObject({ outside: 0, failedOutside: 1, unconfirmedOutside: 0 });
    expect(runReversibility({ status }, tally)).toMatchObject({ label: "Can't tell" });
    expect(receipt(tally)).toMatchObject({ Changed: "Nothing", "Left Mini": "Not confirmed" });
  });

  it("keeps the confirmed outside count separate without counting a failed unsettled step twice", () => {
    const tally = runReach([doc(), doc({ status: "error", unsettled: true }), doc({ unsettled: true })]);
    expect(tally).toMatchObject({ outside: 1, failedOutside: 1, unconfirmedOutside: 1 });
    expect(receipt(tally)).toMatchObject({ Steps: "3 · 1 failed", "Left Mini": "1 step · 2 unconfirmed" });
  });

  it("keeps known read and local failures, a denied request and a simulated write out of outside uncertainty", () => {
    const tally = runReach([
      step({ action: "fixture.read.v1", risk: "read", status: "error" }),
      step({ action: "fixture.edit.v1", risk: "write_local", status: "error" }),
      doc({ status: "denied" }),
      doc({ simulated: true }),
    ]);
    expect(tally).toMatchObject({ outside: 0, failedOutside: 0, unconfirmedOutside: 0 });
    expect(receipt(tally)["Left Mini"]).toBe("Nothing");
  });

  it("is the vision's short table: started, cost, changed, left Mini", () => {
    const t = runReach([step({ action: "notes.read.v1", risk: "read" }), step({ action: "notes.write.v1", risk: "write_local" })]);
    const rows = receiptRows({ started: "10:42", finished: "10:46", cost: "$0.04", tokens: "18K tokens", t, checkpoint: true, grants: 0 });
    expect(rows).toEqual([
      ["Started", "10:42, finished 10:46"],
      ["Cost", "$0.04 · 18K tokens"],
      ["Steps", "2"],
      ["Changed", "1 write in Mini (undo from the checkpoint)"],
      ["Left Mini", "Nothing"],
    ]);
  });
  it("adds task grants and unclassified steps only when there are some", () => {
    const t = runReach([step({ action: "mail.send.v1", risk: "send_publish" }), step({ kind: "agent", action: "local_agent.x" })]);
    const rows = receiptRows({ started: "9:00", cost: "Free", tokens: "1K tokens", t, checkpoint: false, grants: 2 });
    expect(Object.fromEntries(rows)).toMatchObject({ Started: "9:00", Changed: "Nothing", "Left Mini": "1 step", "Allowed for this task": "2 actions", "Not classified": "1 step" });
  });
});

it.each(["mini", "outside"] as const)("keeps an unconfirmed %s write out of the receipt's counts and reversible verdict", reach => {
  const t = runReach([step({ action: reach === "mini" ? "notes.create.v1" : "mail.send.v1",
    risk: reach === "mini" ? "write_local" : "send_publish", unsettled: true })]);
  expect(t).toMatchObject({ mini: 0, outside: 0, unconfirmed: 1 });
  expect(reachLine(t)).toContain("1 unconfirmed");
  expect(runReversibility({ status: "done", checkpointId: "fixture" }, t)).toMatchObject({
    label: "Can't tell", why: expect.stringContaining("not confirmed"),
  });
  const rows = Object.fromEntries(receiptRows({ started: "now", cost: "Free", tokens: "0 tokens", checkpoint: true, grants: 0, t }));
  expect(rows[reach === "mini" ? "Changed" : "Left Mini"]).toBe("Not confirmed");
});
