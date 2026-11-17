import { withRemoteSteer, type RemoteCommand } from "./control";
import { K, updateKv } from "./store";
import { fenceReport, MAX_REPORT_CHARS } from "./subagents";
import type { ToolUse } from "./stream";
import type { AgentPlatform, ChildJob, ContentBlock, Run } from "./types";

const roots = new Map<string, number>();
export class ChildJobs {
  private tasks = new Map<string, Promise<void>>();
  constructor(private p: AgentPlatform, private run: Run, private root: string, private depth: number, private save: () => Promise<void>) {}
  list(ids?: string[]) { return (this.run.childJobs ?? []).filter((j) => !ids || ids.includes(j.id)); }
  start(start: (bind: (id: string) => void) => Promise<ContentBlock>): string {
    if (!this.p.asyncChildren) throw new Error("async delegation unavailable here, use mode wait");
    if (this.depth >= 2) throw new Error("Child delegation depth limit is 2.");
    if ((roots.get(this.root) ?? 0) >= 4) throw new Error("At most 4 async children may run per root run.");
    roots.set(this.root, (roots.get(this.root) ?? 0) + 1);
    const id = this.p.newId?.("child") ?? `child_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const job: ChildJob = { id, parentRunId: this.run.id, runId: "", state: "running", startedAt: Date.now(), delivered: false };
    (this.run.childJobs ??= []).push(job);
    const task = (async () => {
      try {
        await this.save();
        const result = await start((runId) => { job.runId = runId; });
        const report = result.type === "tool_result" ? result.content : "Child ended.";
        let state: ChildJob["state"] = result.type === "tool_result" && result.isError ? "error" : "done";
        if (job.runId && (await this.p.store.get<Run>(`run:${job.runId}`))?.status === "stopped") state = "stopped";
        const ref = `child-result:${id}`;
        await this.p.store.set(ref, fenceReport("subagent_report", `Async child ${id} (${state}).`, String(report).slice(0, MAX_REPORT_CHARS)));
        job.resultRef = ref;
        job.state = state;
      } catch (e) {
        const ref = `child-result:${id}`;
        await this.p.store.set(ref, fenceReport("subagent_report", `Async child ${id} failed.`, String(e).slice(0, MAX_REPORT_CHARS)));
        job.resultRef = ref;
        job.state = "error";
      } finally {
        if (job.state === "running") job.state = "error";
        const remaining = Math.max(0, (roots.get(this.root) ?? 1) - 1);
        if (remaining) roots.set(this.root, remaining); else roots.delete(this.root);
        job.endedAt = Date.now();
        await this.save();
      }
    })();
    this.tasks.set(id, task);
    void task.catch(() => undefined);
    return id;
  }
  private async boundRun(job: ChildJob) {
    for (const end = Date.now() + 30_000; !job.runId && job.state === "running" && Date.now() < end;) await new Promise((r) => setTimeout(r, 25));
  }
  async notices() {
    const notices: string[] = [];
    for (const job of this.list()) if (job.state !== "running" && !job.delivered) {
      const report = job.resultRef ? await this.p.store.get<string>(job.resultRef) : undefined;
      // A child stopped before it reported (after a crash, or cut off at the grace period) still settles exactly once.
      notices.push(report ?? fenceReport("subagent_report", `Async child ${job.id} (${job.state}).`, "It ended without a report."));
      job.delivered = true;
    }
    if (notices.length) await this.save();
    return notices;
  }
  async cancel(id: string) {
    const job = this.list([id])[0];
    if (!job) throw new Error(`Unknown child ${id}.`);
    // Admission can precede onRun. Wait (bounded) until the child has an id before writing its key.
    await this.boundRun(job);
    if (job.state === "running" && job.runId) await this.p.store.set(K.stop(job.runId), true);
  }
  async send(id: string, text: string) {
    const job = this.list([id])[0];
    if (!job || job.state !== "running") throw new Error("Child is not running.");
    await this.boundRun(job);
    if (job.state !== "running" || !job.runId) throw new Error("Child is not running yet; try again shortly.");
    await updateKv<RemoteCommand>(this.p.store, K.ctl(job.runId), (cur) => withRemoteSteer(cur, { id: `${Date.now()}-${Math.random()}`, text, at: Date.now() }));
  }
  async wait(ids?: string[], timeoutMs = 60000) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { await Promise.race([Promise.all(this.list(ids).map((j) => this.tasks.get(j.id))), new Promise((r) => { timer = setTimeout(r, Number.isFinite(timeoutMs) ? Math.min(60000, Math.max(0, timeoutMs)) : 60000); })]); }
    finally { clearTimeout(timer); }
    return this.list(ids);
  }
  async execute(tu: ToolUse): Promise<ContentBlock | undefined> {
    if (["agent_status", "agent_cancel", "agent_send", "agent_wait"].includes(tu.name)) {
      try {
        const i = tu.input && typeof tu.input === "object" ? tu.input : {};
        const id = "id" in i && typeof i.id === "string" ? i.id : undefined;
        if (tu.name === "agent_cancel") { if (!id) throw new Error("id is required"); await this.cancel(id); }
        if (tu.name === "agent_send") { if (!id || !("text" in i) || typeof i.text !== "string") throw new Error("id and text are required"); await this.send(id, i.text); }
        const ids = "ids" in i && Array.isArray(i.ids) ? i.ids.filter((v): v is string => typeof v === "string") : undefined;
        const jobs = tu.name === "agent_wait" ? await this.wait(ids, "timeoutMs" in i && typeof i.timeoutMs === "number" ? i.timeoutMs : undefined) : this.list(id ? [id] : undefined);
        return { type: "tool_result", toolUseId: tu.id, content: JSON.stringify(jobs) };
      } catch (e) { return { type: "tool_result", toolUseId: tu.id, content: String(e), isError: true }; }
    }
    return undefined;
  }
  /**
   * Before the parent finishes: let running children finish while the parent's own limits (goal, token budget) allow,
   * with no fixed deadline, since async children exist to do long work. Once stopping (asked to, aborted, or a limit
   * hit), cancel them and give them a grace period to wind down; any still running after it are recorded as stopped.
   */
  async settle(stop: boolean, signal?: AbortSignal, canContinue?: () => Promise<boolean>) {
    const running = () => this.list().filter((j) => j.state === "running");
    let stopping = stop || !!signal?.aborted;
    while (!stopping && running().length) {
      await this.wait(undefined, 1000);
      if (signal?.aborted || (canContinue && !(await canContinue()))) stopping = true;
    }
    if (!running().length) return;
    await Promise.all(running().map((j) => this.cancel(j.id).catch(() => undefined)));
    const grace = Date.now() + 30_000;
    while (running().length && Date.now() < grace) await this.wait(undefined, 500);
    for (const job of running()) { job.state = "stopped"; job.endedAt = Date.now(); }
    await this.save();
  }
}
