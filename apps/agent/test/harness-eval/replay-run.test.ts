// A saved run, run again offline: every everyday task and every job across apps is done once in the pretend Mini, saved as a
// person would save it (See steps, Technical details, Save for replay), and replayed from the file alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentStore } from "../../src/core/store";
import { readRecording, recordingOf, SENT_BACK, type RunRecording } from "../../src/core/run-recording";
import { replayRun } from "./replay-run";
import { runTask } from "./tasks/run";
import { TASKS, type EvalTask } from "./tasks/tasks";
import { jobFiles, type Job } from "./tasks/jobs";
import type { World } from "./tasks/world";

/** Every run of the task as its file, read back from text as the tool reads it. */
async function saved(task: EvalTask | Job): Promise<{ files: RunRecording[]; world: World }> {
  let w: World | undefined;
  const prepare = (x: never) => {
    w = x;
    // The pretend apps answer with the things they keep. A real answer is a copy: what changes later doesn't change it.
    const made: World = x, { invoke } = made;
    made.invoke = async (...a) => structuredClone(await invoke.apply(made, a));
    (task.prepare as ((x: never) => void) | undefined)?.(x);
  };
  await runTask({ ...task, prepare } as EvalTask);
  if (!w) throw new Error(`${task.id} has no world`);
  const store = new AgentStore(w.store), { actions, store: kv } = w;
  const files: RunRecording[] = [];
  for (const { id, parentRunId } of (await store.listRuns()) as { id: string; parentRunId?: string }[]) {
    const run = parentRunId ? undefined : await store.getRun(id);
    if (!run) continue;
    const conv = await store.getConversation(run.conversationId);
    const made = await recordingOf({
      run, history: conv?.history, contextWindow: conv?.context?.window, actions,
      output: async (ref) => (await kv.get<{ text?: string }>(ref))?.text, helper: (h) => store.getRun(h),
    });
    const read = readRecording(JSON.parse(JSON.stringify(made)));
    if ("error" in read) throw new Error(read.error);
    files.push(read.recording);
  }
  return { files, world: w };
}
const task = (id: string): EvalTask => {
  const t = TASKS.find((x) => x.id === id);
  if (!t) throw new Error(`No task ${id}`);
  return t;
};
const uses = (r: RunRecording) => r.turns.flatMap((t) => t.uses);
/** A recording that looks at something first and then makes one thing, to change in a test. */
const written = async () => {
  for (const t of TASKS) for (const file of (await saved(t)).files) if (uses(file).filter((u) => u.result?.status === "ok" && u.action?.includes(".create.")).length === 1 && uses(file).findIndex((u) => u.action?.includes(".create.")) > 1) return file;
  throw new Error("No task creates one thing");
};

const net = vi.fn(() => { throw new Error("The network was used"); });
beforeEach(() => { net.mockClear(); vi.stubGlobal("fetch", net); });
afterEach(() => vi.unstubAllGlobals());

describe("a saved run, replayed offline", () => {
  it("takes the same steps to the same ending, for the tasks and the jobs", async () => {
    const all = [...TASKS, ...(await jobFiles()).flatMap((f) => f.jobs)];
    let runs = 0, sentBack = 0;
    const off: string[] = [];
    for (const t of all) for (const rec of (await saved(t)).files) {
      runs++;
      const r = await replayRun(rec);
      // One that an automatic check sent back has no such check here: the file says so, and the steps are the same up to there.
      if (rec.gaps.includes(SENT_BACK) && r.steps.every((x) => x.same) && r.unused) { sentBack++; continue; }
      if (!r.same) off.push(`${t.id}: ${r.was.status} ${r.was.reason ?? ""}, now ${r.now.status} ${r.now.reason ?? ""}; ${r.unused} unused, ${r.extra} extra, unknown ${r.unknown.join()}; ${r.steps.filter((s) => !s.same).map((s) => `${s.name} was ${s.was}, now ${s.now} ${s.why ?? ""}`).join("; ")}`);
    }
    // A run that kept failing can end a step sooner here, as its file says (`gaps`). More than a few that differ is a file that
    // lacks something the loop now needs: core/run-recording.ts has to keep it.
    expect(off.length, off.join("\n")).toBeLessThanOrEqual(Math.ceil(runs * 0.03));
    expect(runs).toBeGreaterThanOrEqual(all.length);
    expect(sentBack).toBeLessThan(runs / 10);
    expect(net).not.toHaveBeenCalled();
  }, 110_000);

  it("does nothing a second time: the calls end at the file", async () => {
    const rec = await written();
    const before = JSON.stringify(rec);
    const r = await replayRun(rec);
    expect(r.same).toBe(true);
    expect(r.modelCalls).toBe(r.calls.length);
    expect(r.calls.every((c) => c.tokens > 0)).toBe(true);
    expect(JSON.stringify(rec)).toBe(before);
  }, 60_000);

  it("names the step that went another way, and refuses what the file does not hold", async () => {
    const rec = await written();
    const use = uses(rec).find((u) => u.action?.includes(".create."));
    if (!use) throw new Error("no step");
    // As if the agent had since learned to stop after one step.
    const stopped = await replayRun(rec, { maxSteps: 1 });
    expect(stopped.same).toBe(false);
    expect(stopped.now).not.toEqual(stopped.was);
    expect(stopped.steps.some((s) => !s.same && s.was === "worked" && s.now === "not run")).toBe(true);

    const missing = structuredClone(rec);
    for (const u of uses(missing)) if (u.id === use.id) delete u.result;
    const r = await replayRun(missing);
    expect(r.same).toBe(false);
    expect(r.unknown).toEqual([use.action]);
  }, 60_000);

  it("ends where the model has no more answers, and says so", async () => {
    const rec = await written();
    const short = { ...rec, turns: rec.turns.slice(0, -1) };
    const r = await replayRun(short);
    expect(r.extra).toBeGreaterThan(0);
    expect(r.same).toBe(false);
  }, 60_000);

  it("replays helpers from their own records", async () => {
    const { files: [rec] } = await saved(task("a big folder shared between helpers"));
    if (!rec) throw new Error("no run");
    expect(rec.helpers.length).toBeGreaterThan(1);
    const r = await replayRun(rec);
    expect(r.same).toBe(true);
    expect(new Set(r.calls.map((c) => c.run)).size).toBe(rec.helpers.length + 1);
  }, 60_000);
});
