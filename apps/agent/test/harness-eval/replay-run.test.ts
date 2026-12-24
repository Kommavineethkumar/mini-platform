// A saved run, run again offline: every everyday task and every job across apps is done once in the pretend Mini, saved as a
// person would save it, and replayed from the file alone.
import { describe, expect, it } from "vitest";
import { AgentStore } from "../../src/core/store";
import { recordingOf, type RunRecording } from "../../src/core/run-recording";
import { replayRun, type ReplayReport } from "./replay-run";
import { runTask } from "./tasks/run";
import { TASKS, type EvalTask } from "./tasks/tasks";
import { jobFiles, type Job } from "./tasks/jobs";
import type { World } from "./tasks/world";

async function saved(task: EvalTask | Job): Promise<RunRecording[]> {
  let w: World | undefined;
  const prepare = (x: never) => { w = x; (task.prepare as ((x: never) => void) | undefined)?.(x); };
  await runTask({ ...task, prepare } as EvalTask);
  if (!w) return [];
  const store = new AgentStore(w.store), actions = w.actions, kv = w.store;
  const out: RunRecording[] = [];
  for (const { id, parentRunId } of (await store.listRuns()) as { id: string; parentRunId?: string }[]) {
    if (parentRunId) continue;
    const run = await store.getRun(id);
    if (!run) continue;
    const conv = await store.getConversation(run.conversationId);
    out.push(JSON.parse(JSON.stringify(await recordingOf({
      run, history: conv?.history, contextWindow: conv?.context?.window, actions,
      output: async (ref) => (await kv.get<{ text?: string }>(ref))?.text, helper: (h) => store.getRun(h),
    }))) as RunRecording);
  }
  return out;
}

describe("probe", () => {
  it("all", async () => {
    const jobs = (await jobFiles()).flatMap((f) => f.jobs);
    let same = 0, all = 0;
    for (const t of [...TASKS, ...jobs]) {
      for (const rec of await saved(t)) {
        all++;
        let r: ReplayReport;
        try { r = await replayRun(rec); } catch (e) { console.log(`XX ${t.id}: threw ${(e as Error).stack}`); continue; }
        if (r.same) { same++; continue; }
        console.log(`-- ${t.id}: was ${JSON.stringify(r.was)} now ${JSON.stringify(r.now)} unused ${r.unused} extra ${r.extra} unknown ${r.unknown.join()} gaps ${r.gaps.join(" ")}\n${r.steps.filter((s) => !s.same).slice(0, 4).map((s) => `     ${s.n} ${s.name}: ${s.was} -> ${s.now} ${s.why?.slice(0, 160) ?? ""}`).join("\n")}`);
      }
    }
    console.log(`${same} of ${all} the same`);
    expect(all).toBeGreaterThan(30);
  }, 110_000);
});
