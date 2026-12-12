// Replay (labs, app setting `labsReplay`): "Rewind files to here" at a step. Every file a later step of the chat changed
// goes back as it was right after the picked step, through the checked restore; the chat is never cut. What later steps
// did outside Mini, or with no kept copy, is named and stays. The check only reads, and Undo writes a file back only
// while it is still as the rewind left it.
import { describe, expect, it } from "vitest";
import { checkRewindToStep, rewindToStep, rewindToStepScope, undoRewindToStep } from "../src/core/replay-to-step";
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

const scopeOf = (id: string, r: Record<string, Run> = runs, c: Conversation = conv()) => {
  const s = rewindToStepScope(c, r, id);
  if (!s.ok) throw new Error(s.reason);
  return s.scope;
};

describe("Replay: rewind files to a step, the scope", () => {
  it("covers every file a later step changed, from the first copy after the step", () => {
    const mid = scopeOf("r3:w1");
    expect([mid.later, mid.labels, mid.files.map((f) => f.at)]).toEqual([3, ["src/a.ts", "src/c.ts"], [22, 23]]);
    const t2 = scopeOf("r2:w1");
    expect([t2.later, t2.labels, t2.files.map((f) => f.at)]).toEqual([5, ["src/a.ts", "src/c.ts"], [20, 22, 23]]);
    // The picked step's own change is kept: only later ones go back.
    expect(scopeOf("r1:w1").files.map((f) => f.at)).toEqual([10, 20, 22, 23]);
  });

  it("names later steps done outside Mini and those with no kept copy, and never lists them as going back", () => {
    const t2 = scopeOf("r1:w1");
    expect(t2.outside).toEqual([{ title: "Send mail to Dana", turn: 2 }]);
    expect(scopeOf("r2:s1").outside).toEqual([]);
    const withNote = { ...runs, r3: run("r3", [...(runs.r3?.steps ?? []), tool("n1", "notes.delete.v1", { title: "Trash “Standup”", risk: "write_local", output: { deleted: true, undo: { action: "notes.restore.v1", input: { id: "n_1" } } } })]) };
    expect(scopeOf("r3:w2", withNote).uncopied).toEqual([{ title: "Trash “Standup”", turn: 3, inverse: true }]);
  });

  it("refuses the last step and a step no longer in the chat", () => {
    expect(rewindToStepScope(conv(), runs, "r3:w3")).toEqual({ ok: false, reason: "Nothing happened after this step, so there is nothing to rewind." });
    expect(rewindToStepScope(conv(), runs, "r9:x")).toEqual({ ok: false, reason: "That step is no longer in this chat's turns." });
  });
});

describe("Replay: rewind files to a step, on disk", () => {
  it("checks first by reading only, then puts each file back as it was right after the step", async () => {
    const h = host({ "src/a.ts": "v4", "src/b.ts": "b1", "src/c.ts": "c1" });
    const scope = scopeOf("r3:w1");
    const plan = await checkRewindToStep(h, conv(), scope);
    expect(plan.plan.map((p) => [p.path, p.op])).toEqual([["src/c.ts", "delete"], ["src/a.ts", "restore"]]);
    expect(writes(h)).toEqual([]);
    expect(h.calls.every(([, , mode]) => mode === "read")).toBe(true);

    const done = await rewindToStep(h, conv(), scope);
    expect(done.changed.sort()).toEqual(["src/a.ts", "src/c.ts"]);
    expect(h.data.get("src/a.ts")).toBe("v3");
    expect(h.data.has("src/c.ts")).toBe(false);
    // What came before the step stays.
    expect(h.data.get("src/b.ts")).toBe("b1");
  });

  it("goes back across turns to the state right after an earlier step", async () => {
    const h = host({ "src/a.ts": "v4", "src/b.ts": "b1", "src/c.ts": "c1" });
    await rewindToStep(h, conv(), scopeOf("r2:w1"));
    expect([h.data.get("src/a.ts"), h.data.has("src/c.ts"), h.data.get("src/b.ts")]).toEqual(["v2", false, "b1"]);
  });

  it("leaves alone a file changed since the chat left it, and names it", async () => {
    const h = host({ "src/a.ts": "v4 and a hand edit", "src/c.ts": "c1" });
    const res = await rewindToStep(h, conv(), scopeOf("r3:w1"));
    expect(res.changed).toEqual(["src/c.ts"]);
    expect(res.conflicts.map((c) => [c.path, c.reason])).toEqual([["src/a.ts", "modified_since_run"]]);
    expect(h.data.get("src/a.ts")).toBe("v4 and a hand edit");
  });

  it("undoes the rewind only while a file is still as the rewind left it", async () => {
    const h = host({ "src/a.ts": "v4", "src/c.ts": "c1" });
    const scope = scopeOf("r3:w1");
    const done = await rewindToStep(h, conv(), scope);
    const undo = await undoRewindToStep(h, conv(), scope, done.changed);
    expect(undo.changed).toEqual(["src/a.ts", "src/c.ts"]);
    expect([h.data.get("src/a.ts"), h.data.get("src/c.ts")]).toEqual(["v4", "c1"]);

    await rewindToStep(h, conv(), scope);
    h.data.set("src/a.ts", "v3 edited after");
    const late = await undoRewindToStep(h, conv(), scope, ["src/a.ts"]);
    expect(late.changed).toEqual([]);
    expect(late.skipped).toEqual([{ path: "src/a.ts", reason: "It was changed after the rewind, so it is left alone." }]);
    expect(h.data.get("src/a.ts")).toBe("v3 edited after");
  });
});
