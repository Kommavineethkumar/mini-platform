// @vitest-environment happy-dom
// Living seams, round thirty-one: what the Agent moved. An action the Agent called in the app of another pane in this window
// is a crossing (a change from the Agent's pane, a read into it), recorded from the host's `activity.appended` rows with the
// action's id and how it was let run, never its input, output or summary.
import { afterEach, describe, expect, it } from "vitest";
import type { MiniEvent } from "@mini/types";
import { labSeams, resetLabsForTest } from "./labs";
import type { ShellLayout } from "./layout";
import { makeSeam } from "./seams";
import { AGENT_FOLD_MS, agentCrossingOf, approvalOf, createAgentFold, onlyPaneOf, recordAgentActivity } from "./seamsAgent";
import { clearSeams, seamLog } from "./seamsSession";
import { eventTaps } from "./store";

const A = "dev.mini.agent", N = "dev.mini.notes", B = "dev.mini.browser";

/** An `activity.appended` event for one action call, with what a real row carries (input never is; summary is). */
function row(o: { actor?: unknown; appId?: string; action?: string; side?: string; result?: string; approvedBy?: string | null; kind?: string; run?: string } = {}): MiniEvent {
  return {
    type: "activity.appended", at: 1,
    activity: {
      id: "act_1", at: 1, kind: o.kind ?? "action.invoke", result: o.result ?? "ok",
      actor: o.actor ?? { kind: "agent", runId: o.run ?? "run_1", appId: A },
      appId: o.appId ?? N, action: o.action ?? "notes.update.v1",
      summary: "Agent: Update a note about the secret launch plan",
      detail: { invocation: "inv_1", sideEffect: o.side ?? "local", durationMs: 3, approvedBy: o.approvedBy ?? null },
      task: "Write the launch plan into my note",
    },
  };
}

const lay = (items: { id: string; appId: string; slot?: "pane" | "dock" | "sidebar-panel" }[]): ShellLayout =>
  ({ mode: 2, items: items.map((i) => ({ id: i.id, appId: i.appId, viewId: "main", slot: i.slot ?? "pane" })) });
const two = lay([{ id: "ag", appId: A }, { id: "no", appId: N }]);

afterEach(() => { clearSeams(); resetLabsForTest(); });

describe("an activity row as an Agent crossing", () => {
  it("is a change for a local write and a read for a read, by the Agent in another app", () => {
    expect(agentCrossingOf(row())).toEqual({ agentApp: A, app: N, run: "run_1", content: "change", action: "notes.update.v1" });
    expect(agentCrossingOf(row({ side: "none", action: "notes.search.v1" }))).toMatchObject({ content: "read", action: "notes.search.v1" });
  });

  it("is nothing for calls that went past the pane, failed or were not the Agent's", () => {
    expect(agentCrossingOf(row({ side: "external" }))).toBeNull();
    expect(agentCrossingOf(row({ side: "destructive" }))).toBeNull();
    for (const result of ["error", "denied", "pending"]) expect(agentCrossingOf(row({ result }))).toBeNull();
    expect(agentCrossingOf(row({ actor: { kind: "user" } }))).toBeNull();
    expect(agentCrossingOf(row({ actor: { kind: "external", agentId: "x", name: "X" } }))).toBeNull();
    expect(agentCrossingOf(row({ actor: { kind: "app", appId: N } }))).toBeNull();
    expect(agentCrossingOf(row({ appId: A }))).toBeNull(); // its own app
    expect(agentCrossingOf(row({ appId: "core" }))).toBeNull();
    expect(agentCrossingOf(row({ kind: "capability.use" }))).toBeNull();
    expect(agentCrossingOf({ type: "toast", at: 1 })).toBeNull();
  });

  it("says how the person let it run", () => {
    expect(approvalOf("rule:r_1")).toBe("rule");
    expect(approvalOf("req_42")).toBe("once");
    expect(approvalOf("allowance")).toBeUndefined();
    expect(approvalOf(null)).toBeUndefined();
    expect(agentCrossingOf(row({ approvedBy: "req_42" }))).toMatchObject({ approval: "once" });
  });
});

describe("recording it on the seam", () => {
  it("records nothing with the lab off", () => {
    expect(recordAgentActivity(row(), two, 10)).toBe(false);
    expect(seamLog.value).toEqual([]);
  });

  it("records a change from the Agent's pane and a read into it, with the action id only", () => {
    labSeams.value = true;
    expect(recordAgentActivity(row({ approvedBy: "rule:r_9" }), two, 10)).toBe(true);
    expect(recordAgentActivity(row({ side: "none", action: "notes.search.v1" }), two, 20)).toBe(true);
    expect(seamLog.value).toEqual([
      { from: { app: A, item: "ag" }, to: { app: N, item: "no" }, kind: "agent", content: "change", at: 10, action: "notes.update.v1", approval: "rule" },
      { from: { app: N, item: "no" }, to: { app: A, item: "ag" }, kind: "agent", content: "read", at: 20, action: "notes.search.v1" },
    ]);
    const kept = JSON.stringify(seamLog.value);
    for (const word of ["secret", "launch", "inv_1", "run_1", "Update a note"]) expect(kept).not.toContain(word);
  });

  it("counts the dock, and records nothing when either end is not exactly one pane here", () => {
    labSeams.value = true;
    expect(recordAgentActivity(row(), lay([{ id: "ag", appId: A }, { id: "d", appId: N, slot: "dock" }]), 10)).toBe(true);
    expect(recordAgentActivity(row({ run: "r2" }), lay([{ id: "ag", appId: A }, { id: "b", appId: B }]), 20)).toBe(false); // Notes not here
    expect(recordAgentActivity(row({ run: "r3" }), lay([{ id: "ag", appId: A, slot: "sidebar-panel" }, { id: "no", appId: N }]), 30)).toBe(false); // the Agent in the side panel only
    expect(recordAgentActivity(row({ run: "r4" }), lay([{ id: "ag", appId: A }, { id: "n1", appId: N }, { id: "n2", appId: N }]), 40)).toBe(false); // which Notes?
    expect(seamLog.value).toHaveLength(1);
    expect(onlyPaneOf(lay([{ id: "x", appId: N, slot: "sidebar-panel" }]), N)).toBeNull();
  });

  it("folds a burst of the same call, but never one the person said yes to", () => {
    labSeams.value = true;
    expect(recordAgentActivity(row(), two, 1000)).toBe(true);
    expect(recordAgentActivity(row(), two, 2000)).toBe(false);
    expect(recordAgentActivity(row({ action: "notes.create.v1" }), two, 3000)).toBe(true); // another action
    expect(recordAgentActivity(row({ run: "run_2" }), two, 4000)).toBe(true); // another run
    expect(recordAgentActivity(row({ approvedBy: "req_1" }), two, 5000)).toBe(true);
    expect(recordAgentActivity(row({ approvedBy: "req_2" }), two, 6000)).toBe(true);
    expect(recordAgentActivity(row(), two, 2000 + AGENT_FOLD_MS)).toBe(true); // quiet long enough since the last one
    expect(seamLog.value).toHaveLength(6);
    const fold = createAgentFold(100);
    const c = { agentApp: A, app: N, run: "r", content: "read" as const };
    expect([fold(c, 0), fold(c, 50), fold(c, 140), fold(c, 300)]).toEqual([true, false, false, true]);
  });

  it("listens to the host's rows only while the lab is on", () => {
    const tapsOff = eventTaps.size;
    labSeams.value = true;
    expect(eventTaps.size).toBe(tapsOff + 1);
    labSeams.value = false;
    expect(eventTaps.size).toBe(tapsOff);
  });
});

describe("the log's own check", () => {
  it("keeps a change or a read only as the Agent's, and an action only when it is an id", () => {
    const ends = { from: { app: A, item: "ag" }, to: { app: N, item: "no" } };
    expect(makeSeam({ ...ends, kind: "paste", content: "change" }, 1)).toBeNull();
    expect(makeSeam({ ...ends, kind: "agent", content: "text" }, 1)).toBeNull();
    expect(makeSeam({ ...ends, kind: "agent", content: "change", action: "Update the note called Plans", approval: "always" }, 1))
      .toEqual({ ...ends, kind: "agent", content: "change", at: 1 });
    expect(makeSeam({ ...ends, kind: "agent", content: "read", action: "notes.search.v1", landing: "l1", place: { noteId: "n" } }, 1))
      .toEqual({ ...ends, kind: "agent", content: "read", at: 1, action: "notes.search.v1" });
  });
});
