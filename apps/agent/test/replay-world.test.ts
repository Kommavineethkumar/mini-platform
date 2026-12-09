// Replay (labs, app setting `labsReplay`): the world at a step. Reads, only from the kept checkpoint copies, what each
// file the chat changed looked like after a turn or one of its steps, the change from then to how the chat left it, and
// the tool steps up to there.
import { describe, expect, it } from "vitest";
import { worldAt, worldSteps, type WorldCache } from "../src/core/replay-world";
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

/** A store this view may read; any write fails the test. */
function store(data: Record<string, unknown> = {}) {
  const gets: string[] = [];
  return {
    gets,
    get: async <T,>(k: string) => { gets.push(k); return data[k] as T | undefined; },
    set: async () => { throw new Error("the world view wrote to the store"); },
  };
}

// Turn 1 makes b.ts; turn 2 rewrites a.ts (v1 → v2) and sends a mail; turn 3 rewrites a.ts twice (v2 → v3 → v4) and makes c.ts.
const runs: Record<string, Run> = {
  r1: run("r1", [tool("m", "model.x", { kind: "model", title: "Thinking" }), write("w1", "src/b.ts")]),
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

describe("Replay: the world at a step", () => {
  it("lists the chat's tool steps in order, with the files each changed and what was done outside Mini", () => {
    const steps = worldSteps(conv(), runs);
    expect(steps.map((s) => [s.id, s.turn, s.files, s.outside])).toEqual([
      ["r1:w1", 1, ["src/b.ts"], false],
      ["r2:w1", 2, ["src/a.ts"], false],
      ["r2:s1", 2, [], true],
      ["r3:w1", 3, ["src/a.ts"], false],
      ["r3:rd", 3, [], false],
      ["r3:w2", 3, ["src/a.ts"], false],
      ["r3:w3", 3, ["src/c.ts"], false],
    ]);
  });

  it("shows each file as it was after a turn, with the change since and the steps up to there", async () => {
    const w = await worldAt(store(), conv(), runs, { turn: 1 });
    expect(w).toMatchObject({ turn: 1, total: 3, laterInTurn: [] });
    expect(w.step).toBeUndefined();
    expect(w.steps.map((s) => s.id)).toEqual(["r1:w1"]);
    expect(w.files.map((f) => [f.label, f.state, f.then, f.now, f.summary])).toEqual([
      ["src/a.ts", "changed", "v1", "v4", "Changed later: 1 line added, 1 line removed"],
      ["src/c.ts", "made_later", undefined, "c1", "Not made yet; made later"],
      ["src/b.ts", "same", "b1", "b1", "Changed here, and the same as now"],
    ]);
    const a = w.files[0]!;
    expect(a.laterChanges).toBe(3);
    expect(a.diff!.unified).toContain("-v1");
    expect(a.diff!.unified).toContain("+v4");
    expect(w.files[1]!.diff).toMatchObject({ isNew: true, additions: 1, deletions: 0 });

    const now = await worldAt(store(), conv(), runs, { turn: 3 });
    expect(now.files.every((f) => f.state === "same" && !f.diff && !f.laterChanges)).toBe(true);
    expect(now.steps).toHaveLength(7);
  });

  it("shows the world right after one step of a turn, with the turn's later steps to move along", async () => {
    const w = await worldAt(store(), conv(), runs, { turn: 3, step: "r3:w1" });
    expect(w.step?.id).toBe("r3:w1");
    expect(w.steps.map((s) => s.id)).toEqual(["r1:w1", "r2:w1", "r2:s1", "r3:w1"]);
    expect(w.laterInTurn.map((s) => s.id)).toEqual(["r3:rd", "r3:w2", "r3:w3"]);
    const a = w.files.find((f) => f.label === "src/a.ts")!;
    expect([a.then, a.now, a.changedHere, a.laterChanges]).toEqual(["v3", "v4", true, 1]);
    expect(a.summary).toBe("Changed here, and again later: 1 line added, 1 line removed");
    expect(w.files.find((f) => f.label === "src/c.ts")!.state).toBe("made_later");
    // A step of another turn is not a cut in this one: the end of the turn is shown.
    const other = await worldAt(store(), conv(), runs, { turn: 3, step: "r2:w1" });
    expect(other.step).toBeUndefined();
    expect(other.files.every((f) => f.state === "same")).toBe(true);
  });

  it("reads full copies kept out of band, through a cache, and only ever reads", async () => {
    const c = conv();
    c.checkpoints![1]!.files = [snap("src/a.ts", undefined, undefined, 10, { existed: true, contentRef: "snap:r2:1:before", afterRef: "snap:r2:1:after" })];
    c.checkpoints![2]!.files = [snap("src/a.ts", undefined, undefined, 20, { existed: true, contentRef: "snap:r3:1:before", afterRef: "snap:r3:1:after" })];
    const s = store({ "snap:r2:1:before": "old\n", "snap:r2:1:after": "new\n", "snap:r3:1:before": "new\n", "snap:r3:1:after": "newer\n" });
    const cache: WorldCache = new Map();
    const w = await worldAt(s, c, runs, { turn: 2 }, { cache });
    const a = w.files.find((f) => f.label === "src/a.ts")!;
    expect([a.then, a.now, a.state]).toEqual(["new\n", "newer\n", "changed"]);
    const first = s.gets.length;
    await worldAt(s, c, runs, { turn: 2 }, { cache });
    expect(s.gets.length).toBe(first);
    const before = await worldAt(s, c, runs, { turn: 1 }, { cache });
    expect(before.files.find((f) => f.label === "src/a.ts")!.then).toBe("old\n");
  });

  it("says so when no copy was kept, and follows a file the chat removed", async () => {
    const c = conv();
    // Only a shortened legacy copy from before turn 2, and turn 3 deletes c.ts again after making it.
    c.checkpoints![1]!.files = [snap("src/a.ts", "v1…[9,000 more characters]", undefined, 10, { afterSha256: "x" })];
    c.checkpoints![2]!.files = [snap("src/c.ts", undefined, "c1", 23), snap("src/c.ts", "c1", undefined, 24, { action: "editor.delete.v1" })];
    const r = { ...runs, r3: run("r3", [write("w3", "src/c.ts"), tool("d", "editor.delete.v1", { title: "Delete c.ts", risk: "destructive", input: { path: "src/c.ts" } })]) };
    const w = await worldAt(store(), c, r, { turn: 1 });
    expect(w.files.find((f) => f.label === "src/a.ts")).toMatchObject({ state: "unknown", summary: "No copy of it from then or now was kept" });
    expect(w.files.find((f) => f.label === "src/c.ts")).toMatchObject({ state: "absent", summary: "Not there then, and not there now" });
    const made = await worldAt(store(), c, r, { turn: 3, step: "r3:w3" });
    expect(made.files.find((f) => f.label === "src/c.ts")).toMatchObject({ state: "removed_later", then: "c1", summary: "Removed later" });
    const gone = await worldAt(store(), c, r, { turn: 3 });
    expect(gone.files.find((f) => f.label === "src/c.ts")!.summary).toBe("Removed here");
  });
});
