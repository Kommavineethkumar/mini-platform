// Worker jobs are bounded to one action call: mini-runtime/src/lib.rs creates a fresh
// AsyncRuntime/AsyncContext per execute(), awaits __miniRun, then drops both. Its
// prelude timers die with the call. The SDK ctx.deadlineAt comes from that host
// deadline. runTurn aborts 5s early; settle drains children and persists stopped
// jobs before returning. No promise can be carried into the next invocation.
import { withRemoteSteer, type RemoteCommand } from "./control";
import { K, updateKv } from "./store";
import { fenceReport, MAX_REPORT_CHARS } from "./subagents";
import type { ToolUse } from "./stream";
import type { AgentPlatform, ChildJob, ContentBlock, ModelMessage, Run } from "./types";

export interface ChildLifetime { signal: AbortSignal; own: (dispose: () => void) => void }

const roots = new Map<string, number>();
export class ChildJobs {
  private tasks = new Map<string, Promise<void>>();
  private settlements = new Map<string, () => void>();
  constructor(private p: AgentPlatform, private run: Run, private root: string, private depth: number, private save: () => Promise<void>) {
    // Reconstructing a mailbox happens only on resume; its old promises are gone.
    for (const job of this.list()) if (job.state === "running") {
      job.state = "stopped";
      job.endedAt = Date.now();
    }
  }
  list(ids?: string[]) { return (this.run.childJobs ?? []).filter((j) => !ids || ids.includes(j.id)); }
  start(start: (bind: (id: string) => void, lifetime: ChildLifetime) => Promise<ContentBlock>): string {
    if (!this.p.asyncChildren) throw new Error("async delegation unavailable here, use mode wait");
    if (this.depth >= 2) throw new Error("Child delegation depth limit is 2.");
    if ((roots.get(this.root) ?? 0) >= 4) throw new Error("At most 4 async children may run per root run.");
    const id = this.p.newId?.("child") ?? `child_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const job: ChildJob = { id, parentRunId: this.run.id, runId: "", state: "running", startedAt: Date.now(), delivered: false, ...(this.p.deadlineAt === undefined ? {} : { ownerDeadlineAt: this.p.deadlineAt }) };
    this.run.childJobs ??= [];
    this.run.childJobs.push(job);
    roots.set(this.root, (roots.get(this.root) ?? 0) + 1);
    const aborter = new AbortController();
    const disposers: (() => void)[] = [];
    let settled = false;
    const finalize = () => {
      if (settled) return;
      settled = true;
      aborter.abort();
      for (const dispose of disposers) {
        try { dispose(); } catch { /* A failed cleanup must not strand sibling resources or the slot. */ }
      }
      const remaining = Math.max(0, (roots.get(this.root) ?? 1) - 1);
      if (remaining) roots.set(this.root, remaining); else roots.delete(this.root);
      job.endedAt = Date.now();
      this.tasks.delete(id);
      this.settlements.delete(id);
    };
    // A stopped job can still be blocked in a host call. Release existing waiters as well as its slot.
    const stopped = new Promise<void>((resolve) => {
      this.settlements.set(id, () => { job.state = "stopped"; finalize(); resolve(); });
    });
    const task = (async () => {
      try {
        await this.save();
        if (settled) return;
        const result = await start((runId) => { if (!settled) job.runId = runId; }, {
          signal: aborter.signal,
          own: (dispose) => { if (settled) dispose(); else disposers.push(dispose); },
        });
        if (settled) return;
        const report = result.type === "tool_result" ? result.content : "Child ended.";
        let state: ChildJob["state"] = result.type === "tool_result" && result.isError ? "error" : "done";
        if (job.runId) {
          // The parent saved this child's actual outcome with its delivery before it returned the report.
          // A redundant trace read must not discard that report or change a known stop into a failure.
          const recorded = this.run.deliveries?.filter(d => d.subRunId === job.runId && d.state !== "disposed").at(-1)?.status;
          const status = recorded ?? (await this.p.store.get<Run>(K.run(job.runId)))?.status;
          if (status === "stopped") state = "stopped";
        }
        if (settled) return;
        const ref = `child-result:${id}`;
        await this.p.store.set(ref, fenceReport("subagent_report", `Async child ${id} (${state}).`, String(report).slice(0, MAX_REPORT_CHARS)));
        if (settled) return;
        job.resultRef = ref;
        job.state = state;
      } catch (e) {
        if (settled) return;
        const ref = `child-result:${id}`;
        await this.p.store.set(ref, fenceReport("subagent_report", `Async child ${id} failed.`, String(e).slice(0, MAX_REPORT_CHARS)));
        if (settled) return;
        job.resultRef = ref;
        job.state = "error";
      } finally {
        if (!settled) {
          if (job.state === "running") job.state = "error";
          finalize();
          await this.save();
        }
      }
    })();
    const done = Promise.race([task, stopped]);
    this.tasks.set(id, done);
    void done.catch(() => undefined);
    return id;
  }
  private async boundRun(job: ChildJob) {
    for (const end = Math.min(Date.now() + 30_000, (this.p.deadlineAt ?? Infinity) - 5_000); !job.runId && job.state === "running" && Date.now() < end;) await new Promise((r) => setTimeout(r, 25));
  }
  private async readReport(ref: string): Promise<string | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const report = await this.p.store.get<string>(ref).catch(() => undefined);
      if (typeof report === "string" && report) return report;
    }
  }

  async notices(history: ModelMessage[] = []) {
    const notices: string[] = [];
    for (const job of this.list()) if (job.state !== "running" && !job.delivered) {
      const marker = `[async-child:${job.id}]`;
      if (history.some((message) => message.role === "user" && (typeof message.content === "string"
        ? message.content.startsWith(`${marker}\n`)
        : message.content.some((block) => block.type === "text" && block.text.startsWith(`${marker}\n`))))) {
        job.delivered = true;
        await this.save();
        continue;
      }
      const report = job.resultRef ? await this.readReport(job.resultRef) : undefined;
      // An unreadable saved report is different from a child that never reported, and cannot suppress its siblings.
      const missing = job.resultRef
        ? "Its saved report could not be read. Check the child’s run before repeating its work."
        : "It ended without a report.";
      notices.push(`${marker}\n${report ?? fenceReport("subagent_report", `Async child ${job.id} (${job.state}).`, missing)}`);
    }
    return notices;
  }
  async acknowledge(history: ModelMessage[]) { await this.notices(history); }
  async cancel(id: string) {
    const job = this.list([id])[0];
    if (!job) throw new Error(`Unknown child ${id}.`);
    if (job.state !== "running") return;
    if (job.runId) return this.p.store.set(K.stop(job.runId), true);
    // No run can consume a stop key yet. Fence late admission and abort any setup in progress.
    this.settlements.get(id)?.();
    await this.save();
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
    const requested = Number.isFinite(timeoutMs) ? Math.min(60000, Math.max(0, timeoutMs)) : 60000;
    const bounded = Math.min(requested, Math.max(0, (this.p.deadlineAt ?? Infinity) - Date.now() - 5_000));
    try { await Promise.race([Promise.all(this.list(ids).map((j) => this.tasks.get(j.id))), new Promise((r) => { timer = setTimeout(r, bounded); })]); }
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
        const ids = id !== undefined ? [id] : "ids" in i && Array.isArray(i.ids) ? i.ids.filter((v): v is string => typeof v === "string") : undefined;
        const jobs = tu.name === "agent_wait" ? await this.wait(ids, "timeoutMs" in i && typeof i.timeoutMs === "number" ? i.timeoutMs : undefined) : this.list(ids);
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
    // A pending admission has no stop key. Abort it locally and persist the batch once below.
    for (const job of running()) if (!job.runId) this.settlements.get(job.id)?.();
    await Promise.all(running().map((j) => this.cancel(j.id).catch(() => undefined)));
    if (this.p.deadlineAt === undefined) {
      const grace = Date.now() + 30_000;
      while (running().length && Date.now() < grace) await this.wait(undefined, 500);
    }
    for (const job of running()) this.settlements.get(job.id)?.();
    await this.save();
  }
}
