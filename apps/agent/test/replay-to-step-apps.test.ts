// Replay (labs, app setting `labsReplay`): Rewind to here at a step, through the apps too. Later steps with no kept copy
// whose app named its own way back are checked by reading only, taken back newest first on the press, and the run stops
// at the first one refused or waiting for an OK. Undo goes the other way and stops the same way.
import { describe, expect, it } from "vitest";
import { checkAppTakeBacks, runAppTakeBacks, undoAppTakeBacks } from "../src/core/replay-to-step-apps";
import { rewindToStepScope } from "../src/core/replay-to-step";
import type { Conversation, ConvItem, Run, Step } from "../src/core/types";

const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Make a note", sideEffect: "local" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
  { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
  { id: "notes.share.v1", appId: "dev.mini.notes", appName: "Notes", title: "Share a note", sideEffect: "external" },
] as never[];

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "c", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const undo = (action: string, id: string, title?: string) => ({ action, input: { id, expectedUpdatedAt: 5 }, ...(title ? { title } : {}) });

// Turn 1 reads; turn 2 makes a note "Plan" and trashes the note "Old"; turn 3 makes "Draft", whose way back is no longer
// listed, and shares a note, which leaves Mini.
const runs: Record<string, Run> = {
  r1: run("r1", [tool("g1", "notes.list.v1", { title: "List notes", risk: "read" })]),
  r2: run("r2", [
    tool("c1", "notes.create.v1", { title: "Make “Plan”", risk: "write_local", output: { id: "n_plan", undo: undo("notes.delete.v1", "n_plan", "Move “Plan” to Trash") } }),
    tool("d1", "notes.delete.v1", { title: "Trash “Old”", risk: "destructive", output: { deleted: true, undo: undo("notes.restore.v1", "n_old", "Take “Old” out of Trash") } }),
  ]),
  r3: run("r3", [
    tool("c2", "notes.create.v1", { title: "Make “Draft”", risk: "write_local", output: { id: "n_draft", undo: undo("notes.undelete.v1", "n_draft") } }),
    tool("s1", "notes.share.v1", { title: "Share “Plan”", risk: "send_publish" }),
  ]),
};
const conv: Conversation = {
  id: "c", title: "Notes", createdAt: 1, updatedAt: 1, history: [],
  items: [user("m1", "Look"), runItem("i1", "r1"), user("m2", "Tidy"), runItem("i2", "r2"), user("m3", "Draft"), runItem("i3", "r3")],
};
const store = { get: async () => undefined, set: async () => { throw new Error("wrote to the store"); }, delete: async () => {} } as never;

/** Notes as a host: every invoke recorded; `answers` decides what each action says. */
function host(answers: Record<string, unknown> = {}) {
  const calls: [string, unknown][] = [];
  return {
    calls, store,
    listTools: async () => ACTIONS,
    invoke: async (action: string, input: unknown) => {
      calls.push([action, input]);
      if (action in answers) return answers[action] as never;
      if (action === "notes.delete.v1") return { status: "ok", output: { deleted: true, undo: undo("notes.restore.v1", (input as { id: string }).id) } } as never;
      if (action === "notes.restore.v1") return { status: "ok", output: { restored: true, undo: undo("notes.delete.v1", (input as { id: string }).id) } } as never;
      throw new Error(`unexpected ${action}`);
    },
  };
}
const scopeOf = (id: string) => {
  const s = rewindToStepScope(conv, runs, id);
  if (!s.ok) throw new Error(s.reason);
  return s.scope;
};

describe("Replay: rewind to a step through the apps, the check", () => {
  it("lists later steps whose app named a way back, in chat order, and nothing done outside Mini", () => {
    expect(scopeOf("r1:g1").inverseIds).toEqual(["r2:c1", "r2:d1", "r3:c2"]);
    expect(scopeOf("r2:d1").inverseIds).toEqual(["r3:c2"]);
    expect(scopeOf("r1:g1").outside.map((s) => s.title)).toEqual(["Share “Plan”"]);
  });

  it("checks by reading only: ready newest first, and a way back no longer listed says why", async () => {
    const h = host();
    const r = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
    expect(r.ready.map((a) => [a.id, a.turn, a.scope.actionTitle, a.scope.hint.line])).toEqual([
      ["r2:d1", 2, "Take a note out of Trash", "Take “Old” out of Trash"],
      ["r2:c1", 2, "Move a note to Trash", "Move “Plan” to Trash"],
    ]);
    expect(r.ready[1]?.scope.destructive).toBe(true);
    expect(r.refused).toEqual([{ id: "r3:c2", title: "Make “Draft”", turn: 3, reason: "Notes no longer offers that way back." }]);
    expect(h.calls).toEqual([]);
  });
});

describe("Replay: rewind to a step through the apps, the run and Undo", () => {
  it("takes back newest first, once each, and Undo goes the other way", async () => {
    const h = host();
    const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
    const done = await runAppTakeBacks(h, conv, ready);
    expect(h.calls.map(([a, i]) => [a, (i as { id: string }).id])).toEqual([["notes.restore.v1", "n_old"], ["notes.delete.v1", "n_plan"]]);
    expect(done.done.map((d) => [d.id, d.again?.action])).toEqual([["r2:d1", "notes.delete.v1"], ["r2:c1", "notes.restore.v1"]]);
    expect([done.stopped, done.left]).toEqual([undefined, []]);

    h.calls.length = 0;
    const back = await undoAppTakeBacks(h, conv, done.done);
    expect(h.calls.map(([a, i]) => [a, (i as { id: string }).id])).toEqual([["notes.restore.v1", "n_plan"], ["notes.delete.v1", "n_old"]]);
    expect(back.undone.map((u) => u.id)).toEqual(["r2:c1", "r2:d1"]);
    expect(back.left).toEqual([]);
  });

  it("stops at the first refusal or OK it waits for, and leaves the earlier steps as they are", async () => {
    const h = host({ "notes.restore.v1": { status: "denied", error: { code: "changed_since", message: "That note changed since, so it was left as it is." } } });
    const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
    const r = await runAppTakeBacks(h, conv, ready);
    expect(h.calls.map(([a]) => a)).toEqual(["notes.restore.v1"]);
    expect(r.done).toEqual([]);
    expect(r.stopped).toEqual({ id: "r2:d1", title: "Trash “Old”", turn: 2, why: "refused", reason: "That note changed since, so it was left as it is." });
    expect(r.left.map((l) => l.id)).toEqual(["r2:c1"]);

    const w = host({ "notes.delete.v1": { status: "pending", request: "q", expiresAt: 1 } });
    const p = await runAppTakeBacks(w, conv, ready);
    expect([p.done.map((d) => d.id), p.stopped?.why, p.left]).toEqual([["r2:d1"], "pending", []]);
  });

  it("asks before each step whether to go on, and runs nothing once told to stop", async () => {
    const h = host();
    const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
    let n = 0;
    const r = await runAppTakeBacks(h, conv, ready, () => (n++ ? "Wait for the run to finish first." : undefined));
    expect(h.calls.map(([a]) => a)).toEqual(["notes.restore.v1"]);
    expect(r.stopped).toMatchObject({ id: "r2:c1", why: "refused", reason: "Wait for the run to finish first." });
  });

  it("Undo passes over a step with no way back and refuses one the catalog files elsewhere or that sends data out", async () => {
    const h = host();
    const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
    const [d1, c1] = ready;
    if (!d1 || !c1) throw new Error("missing steps");
    const done = [
      { id: d1.id, title: d1.title, turn: 2, scope: d1.scope, again: null, unchanged: false },
      { id: c1.id, title: c1.title, turn: 2, scope: c1.scope, again: { action: "notes.share.v1", input: { id: "n_plan" }, line: null }, unchanged: false },
    ];
    const back = await undoAppTakeBacks(h, conv, done);
    expect(h.calls).toEqual([]);
    expect(back.stopped).toMatchObject({ id: "r2:c1", why: "refused", reason: "That way back would send data out of Mini, so it is not offered." });
    expect(back.left).toEqual([{ id: "r2:d1", title: "Trash “Old”", turn: 2, reason: "Not reached, because Undo stopped first." }]);

    const only = await undoAppTakeBacks(h, conv, done.slice(0, 1));
    expect(only.left).toEqual([{ id: "r2:d1", title: "Trash “Old”", turn: 2, reason: "Notes gave no way to put it back." }]);
  });
});
