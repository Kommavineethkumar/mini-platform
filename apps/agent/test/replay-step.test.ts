// Replay (labs, app setting `labsReplay`): "Take back this step". Only what one step changed goes back, only where no
// later step changed the same file again, through the checked restore; the check only reads, and Undo writes a file back
// only while it is still as the take-back left it.
import { describe, expect, it } from "vitest";
import { checkTakeBack, stepTakeBackScope, takeBackStep, undoTakeBack } from "../src/core/replay-step";
import type { Conversation, ConvItem, FileSnapshot, Run, Step } from "../src/core/types";

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const snap = (path: string, before: string | undefined, after: string | undefined, at: number, o: Partial<FileSnapshot> = {}): FileSnapshot => ({
  action: "editor.write.v1", app: "dev.mini.editor", path, existed: before !== undefined,
  ...(before !== undefined ? { beforeContent: before } : {}), ...(after !== undefined ? { afterContent: after } : {}), at, ...o,
});
const write = (id: string, path: string, o: Partial<Step> = {}) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path }, ...o });

// Turn 1 makes b.ts; turn 2 rewrites a.ts (v1 → v2) and sends a mail; turn 3 rewrites a.ts twice (v2 → v3 → v4) and makes c.ts.
const runs: Record<string, Run> = {
  r1: run("r1", [write("w1", "src/b.ts")]),
  r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
  r3: run("r3", [write("w1", "src/a.ts"), tool("rd", "editor.read.v1", { title: "Read a.ts", risk: "read" }), write("w2", "src/a.ts"), write("w3", "src/c.ts")]),
};
const conv = (): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
  checkpoints: [
    { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
    { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
    { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20), snap("src/a.ts", "v3", "v4", 22), snap("src/c.ts", undefined, "c1", 23)] },
  ],
});

/** An Editor holding `files`; every call is recorded with its mode. */
function host(files: Record<string, string>) {
  const calls: [string, unknown, string | undefined][] = [];
  const data = new Map(Object.entries(files));
  return {
    calls, data,
    store: { get: async () => undefined, set: async () => { throw new Error("wrote to the store"); } } as never,
    listTools: async () => ["editor.read.v1", "editor.write.v1", "editor.delete.v1"].map((id) => ({ id }) as never),
    invoke: async (action: string, input: { path: string; content: string }, _task: string, mode?: string) => {
      calls.push([action, input, mode]);
      if (action === "editor.read.v1") return data.has(input.path) ? { status: "ok", output: { content: data.get(input.path) } } as never : { status: "denied", error: { code: "not_found", message: "gone" } } as never;
      if (action === "editor.write.v1") { data.set(input.path, input.content); return { status: "ok", output: {} } as never; }
      if (action === "editor.delete.v1") { data.delete(input.path); return { status: "ok", output: {} } as never; }
      throw new Error(`unexpected ${action}`);
    },
  };
}
const writes = (h: ReturnType<typeof host>) => h.calls.filter(([a]) => a !== "editor.read.v1");

describe("Replay: take back one step, the scope", () => {
  it("covers only what the step changed, when no later step changed it again", () => {
    const last = stepTakeBackScope(conv(), runs, "r3:w2");
    expect(last.ok && [last.scope.labels, last.scope.files.map((f) => f.afterContent), last.scope.changedLater]).toEqual([["src/a.ts"], ["v4"], []]);
    const made = stepTakeBackScope(conv(), runs, "r3:w3");
    expect(made.ok && made.scope.labels).toEqual(["src/c.ts"]);
    const first = stepTakeBackScope(conv(), runs, "r1:w1");
    expect(first.ok && first.scope.labels).toEqual(["src/b.ts"]);
  });

  it("leaves a file alone that a later step changed again, and names that step", () => {
    const early = stepTakeBackScope(conv(), runs, "r3:w1");
    expect(early.ok && early.scope.files).toEqual([]);
    expect(early.ok && early.scope.changedLater).toEqual([{ label: "src/a.ts", by: "Edit src/a.ts", turn: 3 }]);
    const turn2 = stepTakeBackScope(conv(), runs, "r2:w1");
    expect(turn2.ok && turn2.scope.changedLater).toEqual([{ label: "src/a.ts", by: "Edit src/a.ts", turn: 3 }]);
  });

  it("never offers a step done outside Mini, a read, a dry run or one no longer in the chat", () => {
    expect(stepTakeBackScope(conv(), runs, "r2:s1")).toEqual({ ok: false, reason: "It was done outside Mini, so it can't be taken back." });
    expect(stepTakeBackScope(conv(), runs, "r3:rd")).toEqual({ ok: false, reason: "It changed no files this chat kept a copy of." });
    expect(stepTakeBackScope(conv(), runs, "r9:x")).toEqual({ ok: false, reason: "That step is no longer in this chat's turns." });
    const sim = { ...runs, r1: run("r1", [write("w1", "src/b.ts", { simulated: true })]) };
    expect(stepTakeBackScope(conv(), sim, "r1:w1")).toEqual({ ok: false, reason: "It was a dry run and changed nothing." });
  });
});

describe("Replay: take back one step, on disk", () => {
  it("checks first by reading only, then puts back the step's file as it was just before it", async () => {
    const h = host({ "src/a.ts": "v4", "src/b.ts": "b1", "src/c.ts": "c1" });
    const r = stepTakeBackScope(conv(), runs, "r3:w2");
    if (!r.ok) throw new Error(r.reason);
    const plan = await checkTakeBack(h, conv(), r.scope);
    expect(plan.plan.map((p) => [p.path, p.op])).toEqual([["src/a.ts", "restore"]]);
    expect(writes(h)).toEqual([]);
    expect(h.calls.every(([, , mode]) => mode === "read")).toBe(true);

    const done = await takeBackStep(h, conv(), r.scope);
    expect(done.changed).toEqual(["src/a.ts"]);
    expect(h.data.get("src/a.ts")).toBe("v3");
    // Every other file stays as the chat left it.
    expect([h.data.get("src/b.ts"), h.data.get("src/c.ts")]).toEqual(["b1", "c1"]);
  });

  it("removes again a file the step made, and leaves alone a file changed since", async () => {
    const h = host({ "src/a.ts": "v4", "src/c.ts": "c1" });
    const made = stepTakeBackScope(conv(), runs, "r3:w3");
    if (!made.ok) throw new Error(made.reason);
    expect((await takeBackStep(h, conv(), made.scope)).deleted).toBe(1);
    expect(h.data.has("src/c.ts")).toBe(false);

    const edited = host({ "src/a.ts": "v4 and a hand edit" });
    const r = stepTakeBackScope(conv(), runs, "r3:w2");
    if (!r.ok) throw new Error(r.reason);
    const res = await takeBackStep(edited, conv(), r.scope);
    expect(res.changed).toEqual([]);
    expect(res.conflicts.map((c) => [c.path, c.reason])).toEqual([["src/a.ts", "modified_since_run"]]);
    expect(writes(edited)).toEqual([]);
  });

  it("undoes a take-back only while the file is still as it left it", async () => {
    const h = host({ "src/a.ts": "v4" });
    const r = stepTakeBackScope(conv(), runs, "r3:w2");
    if (!r.ok) throw new Error(r.reason);
    const done = await takeBackStep(h, conv(), r.scope);
    const undo = await undoTakeBack(h, conv(), r.scope, done.changed);
    expect(undo.changed).toEqual(["src/a.ts"]);
    expect(h.data.get("src/a.ts")).toBe("v4");

    await takeBackStep(h, conv(), r.scope);
    h.data.set("src/a.ts", "v3 edited after");
    const late = await undoTakeBack(h, conv(), r.scope, ["src/a.ts"]);
    expect(late.changed).toEqual([]);
    expect(late.skipped).toEqual([{ path: "src/a.ts", reason: "It was changed after the rewind, so it is left alone." }]);
    expect(h.data.get("src/a.ts")).toBe("v3 edited after");
  });
});
