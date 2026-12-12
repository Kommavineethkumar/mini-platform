// @vitest-environment happy-dom
// Living seams, round forty-three: what the Agent carried between two panes. When one Agent run read from the app of one pane
// and then changed the app of another, the seam between those two panes records a `carry`, wherever the Agent sits. Only the
// two action ids and how the change was let run are kept, never what was read or written.
import { afterEach, describe, expect, it } from "vitest";
import type { MiniEvent } from "@mini/types";
import { labSeams, resetLabsForTest } from "./labs";
import type { ShellLayout } from "./layout";
import { contentsLine, makeSeam, seamPairs } from "./seams";
import { AGENT_CARRY_MS, AGENT_FOLD_MS, createCarryMemo, recordAgentCarry } from "./seamsAgent";
import { clearSeams, seamLog, seamTotal } from "./seamsSession";
import { eventTaps } from "./store";

const A = "dev.mini.agent", N = "dev.mini.notes", B = "dev.mini.browser", E = "dev.mini.editor";

function row(o: { appId?: string; action?: string; side?: string; result?: string; approvedBy?: string | null; run?: string } = {}): MiniEvent {
  return {
    type: "activity.appended", at: 1,
    activity: {
      id: "act_1", at: 1, kind: "action.invoke", result: o.result ?? "ok",
      actor: { kind: "agent", runId: o.run ?? "run_1", appId: A },
      appId: o.appId ?? N, action: o.action ?? "notes.update.v1",
      summary: "Agent: copy the secret prices into the launch note",
      detail: { invocation: "inv_1", sideEffect: o.side ?? "local", durationMs: 3, approvedBy: o.approvedBy ?? null },
      task: "Put the three fares into my launch note",
    },
  };
}
const read = (o: Parameters<typeof row>[0] = {}) => row({ appId: B, action: "browser.page.read.v1", side: "none", ...o });

const lay = (items: { id: string; appId: string; slot?: "pane" | "dock" | "sidebar-panel" }[]): ShellLayout =>
  ({ mode: 2, items: items.map((i) => ({ id: i.id, appId: i.appId, viewId: "main", slot: i.slot ?? "pane" })) });
// The Agent in the side panel, the Browser and Notes side by side: the hub's demo.
const desk = lay([{ id: "ag", appId: A, slot: "sidebar-panel" }, { id: "br", appId: B }, { id: "no", appId: N }]);

afterEach(() => { clearSeams(); resetLabsForTest(); });

describe("what the Agent carried between two panes", () => {
  it("records nothing with the lab off", () => {
    expect(recordAgentCarry(read(), desk, 10)).toBe(0);
    expect(recordAgentCarry(row(), desk, 20)).toBe(0);
    expect(seamLog.value).toEqual([]);
  });

  it("records a read in one pane's app then a change in another's as a carry between them, ids only", () => {
    labSeams.value = true;
    expect(recordAgentCarry(read(), desk, 10)).toBe(0); // a read alone is only remembered
    expect(recordAgentCarry(row({ approvedBy: "req_7" }), desk, 20)).toBe(1);
    expect(seamLog.value).toEqual([
      { from: { app: B, item: "br" }, to: { app: N, item: "no" }, kind: "agent", content: "carry", at: 20, action: "notes.update.v1", approval: "once", readAction: "browser.page.read.v1" },
    ]);
    const kept = JSON.stringify(seamLog.value);
    for (const word of ["secret", "prices", "fares", "inv_1", "run_1", "act_1"]) expect(kept).not.toContain(word);
    expect(seamTotal.value).toBe(1);
    const [p] = seamPairs(seamLog.value);
    expect(contentsLine(p ?? { contents: {} })).toBe("1 change by the Agent after a read");
  });

  it("pairs only within one run, the right way round, and not too long after the read", () => {
    labSeams.value = true;
    recordAgentCarry(read({ run: "r1" }), desk, 0);
    expect(recordAgentCarry(row({ run: "r2" }), desk, 10)).toBe(0); // another run
    expect(recordAgentCarry(row({ run: "r1" }), desk, AGENT_CARRY_MS + 1)).toBe(0); // too long after
    recordAgentCarry(row({ run: "r3" }), desk, 100); // a change first, then a read: nothing
    expect(recordAgentCarry(read({ run: "r3" }), desk, 200)).toBe(0);
    expect(recordAgentCarry(read({ run: "r4", appId: N, action: "notes.search.v1" }), desk, 300)).toBe(0);
    expect(recordAgentCarry(row({ run: "r4" }), desk, 400)).toBe(0); // read and changed the same app: no seam crossed
    expect(seamLog.value).toEqual([]);
  });

  it("does not count calls that went past the pane, failed or were not the Agent's", () => {
    labSeams.value = true;
    recordAgentCarry(read({ result: "error" }), desk, 0);
    expect(recordAgentCarry(row(), desk, 10)).toBe(0); // the read failed
    recordAgentCarry(read(), desk, 20);
    expect(recordAgentCarry(row({ side: "external" }), desk, 30)).toBe(0); // sent off the device
    expect(recordAgentCarry(row({ side: "destructive" }), desk, 40)).toBe(0);
    expect(recordAgentCarry(row({ result: "denied" }), desk, 50)).toBe(0);
    expect(seamLog.value).toEqual([]);
  });

  it("needs each app in exactly one pane, the same pane it was read in", () => {
    labSeams.value = true;
    const twoBrowsers = lay([{ id: "b1", appId: B }, { id: "b2", appId: B }, { id: "no", appId: N }]);
    recordAgentCarry(read({ run: "r1" }), twoBrowsers, 0); // which Browser?
    expect(recordAgentCarry(row({ run: "r1" }), twoBrowsers, 10)).toBe(0);
    recordAgentCarry(read({ run: "r2" }), desk, 20);
    expect(recordAgentCarry(row({ run: "r2" }), lay([{ id: "br2", appId: B }, { id: "no", appId: N }]), 30)).toBe(0); // another Browser pane now
    expect(recordAgentCarry(row({ run: "r2" }), lay([{ id: "br", appId: B }]), 40)).toBe(0); // no Notes pane
    expect(seamLog.value).toEqual([]);
    // The dock counts as a pane.
    const dock = lay([{ id: "br", appId: B }, { id: "no", appId: N, slot: "dock" }]);
    recordAgentCarry(read({ run: "r3" }), dock, 50);
    expect(recordAgentCarry(row({ run: "r3" }), dock, 60)).toBe(1);
    expect(seamLog.value[0]?.to).toEqual({ app: N, item: "no" });
  });

  it("records one carry per app read from, and folds a burst but never a change the person said yes to", () => {
    labSeams.value = true;
    const three = lay([{ id: "br", appId: B }, { id: "ed", appId: E }, { id: "no", appId: N }]);
    recordAgentCarry(read(), three, 0);
    recordAgentCarry(read({ appId: E, action: "editor.file.read.v1" }), three, 10);
    expect(recordAgentCarry(row(), three, 20)).toBe(2);
    expect(seamLog.value.map((s) => `${s.from.item}>${s.to.item}:${s.readAction}`)).toEqual(["ed>no:editor.file.read.v1", "br>no:browser.page.read.v1"]);
    expect(recordAgentCarry(row({ action: "notes.create.v1" }), three, 1000)).toBe(0); // folded: same run and apps
    expect(recordAgentCarry(row({ approvedBy: "req_1" }), three, 2000)).toBe(2);
    expect(recordAgentCarry(row(), three, 1000 + AGENT_FOLD_MS)).toBe(2); // quiet long enough since the last folded one
    expect(seamLog.value).toHaveLength(6);
  });

  it("keeps the latest read of each app and forgets runs past its few", () => {
    const memo = createCarryMemo(100, 0);
    const c = (app: string, content: "read" | "change", run = "r", action?: string) => ({ agentApp: A, app, run, content, ...(action ? { action } : {}) });
    expect(memo.saw(c(B, "read", "r", "browser.a.v1"), desk, 0)).toEqual([]);
    expect(memo.saw(c(B, "read", "r", "browser.b.v1"), desk, 50)).toEqual([]);
    expect(memo.saw(c(N, "change"), desk, 120)).toEqual([{ from: { app: B, item: "br" }, to: { app: N, item: "no" }, readAction: "browser.b.v1" }]);
    expect(memo.saw(c(B, "read", ""), desk, 130)).toEqual([]);
    expect(memo.saw(c(N, "change", ""), desk, 140)).toEqual([]); // no run id, nothing to pair by
    for (let i = 0; i < 20; i++) memo.saw(c(B, "read", `x${i}`), desk, 200);
    expect(memo.saw(c(N, "change", "x0"), desk, 210)).toEqual([]); // forgotten
    expect(memo.saw(c(N, "change", "x19"), desk, 210)).toHaveLength(1);
  });

  it("forgets the reads it was waiting on when the lab goes off", () => {
    const tapsOff = eventTaps.size;
    labSeams.value = true;
    expect(eventTaps.size).toBe(tapsOff + 1);
    recordAgentCarry(read(), desk, 0);
    labSeams.value = false;
    labSeams.value = true;
    expect(recordAgentCarry(row(), desk, 10)).toBe(0);
    labSeams.value = false;
    expect(eventTaps.size).toBe(tapsOff);
  });

  it("is checked by the log: a read action only on a carry, and only as an id", () => {
    const ends = { from: { app: B, item: "br" }, to: { app: N, item: "no" } };
    expect(makeSeam({ ...ends, kind: "paste", content: "carry" }, 1)).toBeNull();
    expect(makeSeam({ ...ends, kind: "agent", content: "carry", action: "notes.update.v1", readAction: "Read the page about fares" }, 1))
      .toEqual({ ...ends, kind: "agent", content: "carry", at: 1, action: "notes.update.v1" });
    expect(makeSeam({ ...ends, kind: "agent", content: "change", readAction: "browser.page.read.v1" }, 1))
      .toEqual({ ...ends, kind: "agent", content: "change", at: 1 });
  });
});
