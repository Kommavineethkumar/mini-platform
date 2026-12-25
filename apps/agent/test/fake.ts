import { forgetTroubles } from "../src/core/backup-model";
import { OPEN_ITEMS } from "../src/core/unresolved";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo, AgentEvent, AgentPlatform, AskQuestion, AskResult, BudgetQuestion, CompleteRequest, InvokeExtra, InvokeResponse, Mode, ModelChunk, RunContext, SkillBody, SkillInfo, WaitResult } from "../src/core/types";

/** A plain success; the fake adds the invocation id. */
export type OkResponse = { status: "ok"; output: unknown; invocation?: string };

export type Script = ModelChunk[] | ((req: CompleteRequest, n: number) => ModelChunk[] | Promise<ModelChunk[]>);

export const action = (id: string, sideEffect: ActionInfo["sideEffect"] = "none", appId = id.split(".")[0]): ActionInfo => ({
  id,
  appId: `dev.mini.${appId}`,
  appName: appId[0].toUpperCase() + appId.slice(1),
  title: id,
  description: `Does ${id}`,
  input: { type: "object", properties: { text: { type: "string" } } },
  sideEffect,
  handler: "worker",
});

export const text = (t: string): ModelChunk => ({ type: "text", text: t });
export const thinking = (t: string): ModelChunk => ({ type: "thinking", text: t });
export const think = (t: string, signature = "sig"): ModelChunk => ({ type: "thinking_block", thinking: t, signature });
export const done = (stopReason = "end_turn", inputTokens = 10, outputTokens = 5): ModelChunk => ({ type: "done", stopReason, usage: { inputTokens, outputTokens } });
export const tool = (id: string, name: string, input: unknown): ModelChunk => ({ type: "tool_use", id, name, input });

export class FakePlatform implements AgentPlatform {
  listSkillsForResume?: AgentPlatform["listSkillsForResume"];
  callOutcome?: AgentPlatform["callOutcome"];
  stainWashes?: AgentPlatform["stainWashes"];
  store = new MemoryKv();
  events: AgentEvent[] = [];
  requests: CompleteRequest[] = [];
  invocations: { action: string; input: unknown; task: string }[] = [];
  /** The `mode` each invoke was sent with, parallel to `invocations` (the host applies it as a downgrade only). */
  modes: (Mode | undefined)[] = [];
  /** Questions the loop put to the person (`ask_user`, site approvals), when `answerWith` is set. */
  asked: { task: string; q: AskQuestion }[] = [];
  waits: string[] = [];
  actions: ActionInfo[];
  script: Script[];
  invokeImpl: (action: string, input: unknown, n: number) => InvokeResponse | OkResponse | Promise<InvokeResponse | OkResponse>;
  /** Like Mini's host: an approval is only recorded, and the action runs on the caller's next invoke (`execution: "not_run"`). */
  waitImpl: (id: string) => WaitResult | Promise<WaitResult> = () => ({ status: "allowed", execution: "not_run" });
  /** Skills the host would list (name, description, body). */
  skills: (SkillInfo & { body: string })[] = [];
  /** Answers for runs that reach their token budget (omit to behave like a headless platform). */
  budgetAnswer: ((q: BudgetQuestion, signal?: AbortSignal) => Promise<"continue" | "stop">) | undefined;
  /** Gate each model call on this promise (to test queueing while running). */
  gate: (() => Promise<void>) | undefined;
  private ids = 0;
  private t = 1_000;

  constructor(opts: { actions?: ActionInfo[]; script?: Script[]; invoke?: FakePlatform["invokeImpl"] } = {}) {
    forgetTroubles(); // a model that failed in one test is not down in the next
    this.actions = opts.actions ?? [];
    this.script = opts.script ?? [];
    this.invokeImpl = opts.invoke ?? ((a) => ({ status: "ok", output: { ok: true, action: a }, invocation: "inv" }));
  }

  now() {
    return (this.t += 10);
  }
  newId(prefix: string) {
    return `${prefix}_${++this.ids}`;
  }

  async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    const n = this.requests.length;
    this.requests.push(JSON.parse(JSON.stringify(req)));
    if (this.gate) await this.gate();
    const s = this.script[n];
    if (!s) throw new Error(`no script for model call ${n}`);
    const chunks = typeof s === "function" ? await s(req, n) : s;
    for (const c of chunks) {
      await Promise.resolve();
      yield c;
    }
  }
  async listTools() {
    return this.actions;
  }
  /** The run context each listSkills / readSkill call was made with. */
  skillContexts: (RunContext | undefined)[] = [];
  async listSkills(context?: RunContext): Promise<SkillInfo[]> {
    this.skillContexts.push(context);
    return this.skills.map(({ body: _b, ...i }) => i);
  }
  async readSkill(id: string, context?: RunContext): Promise<SkillBody | undefined> {
    this.skillContexts.push(context);
    return this.skills.find((x) => x.id === id);
  }
  get askBudget() {
    const f = this.budgetAnswer;
    return f ? (q: BudgetQuestion, signal?: AbortSignal) => f(q, signal) : undefined;
  }
  /** Make this platform able to ask the person (CONTRACT section 4); like a headless platform when never called. */
  answerWith(f: (q: AskQuestion, n: number, signal?: AbortSignal) => AskResult | Promise<AskResult>, onRequest = "req_ask") {
    this.ask = async (task, q, on, signal) => {
      this.asked.push({ task, q });
      on(`${onRequest}_${this.asked.length}`);
      return f(q, this.asked.length, signal);
    };
  }
  ask: AgentPlatform["ask"] = undefined;
  /** Lists several changes for one yes, like Mini's host (`actions.invoke/together`), when a test gives it. */
  changeTogether: AgentPlatform["changeTogether"] = undefined;
  /** Bot mail, when a test gives the platform a mail port (`mini.messages` in the view). */
  mail: AgentPlatform["mail"] = undefined;
  /** The project context each invoke was sent with, parallel to `invocations`. */
  contexts: (RunContext | undefined)[] = [];
  /** What else went with each invoke (a stained call's `stain`), parallel to `invocations`. */
  extras: (InvokeExtra | undefined)[] = [];
  async invoke(action: string, input: unknown, task: string, mode?: Mode, context?: RunContext, extra?: InvokeExtra) {
    this.invocations.push({ action, input, task });
    this.modes.push(mode);
    this.contexts.push(context);
    this.extras.push(extra);
    const r = await this.invokeImpl(action, input, this.invocations.length);
    return r.status === "ok" && !("invocation" in r && r.invocation) ? { ...r, invocation: `inv_${this.invocations.length}` } : (r as InvokeResponse);
  }
  async waitRequest(id: string) {
    this.waits.push(id);
    return this.waitImpl(id);
  }
  emit(ev: AgentEvent) {
    this.events.push(ev);
  }
}

export const opts = (o: Partial<import("../src/core/types").RunOptions> = {}) => ({ mode: "full" as const, research: false, maxSteps: 25, model: "test-model", ...o });

/** The loop's own tools (todo, ask_user, delegate) are always offered; tests about Mini actions look past them. */
export const notOwn = (name: string) => !["todo", "todo_update", "read_output", "ask_user", "change_together", "delegate", "bash_background", "task_output", "task_wait", "task_kill", "agent_status", "agent_cancel", "agent_send", "agent_wait", "run_script"].includes(name);

/**
 * For a script that says nothing of the reminder Mini sends when a reply ends with open items on the checklist
 * (core/unresolved.ts): the model answers it with one word more, and the script and `requests` stay as they are.
 */
export function answersReminder<T extends FakePlatform>(p: T): T {
  const complete = p.complete.bind(p);
  p.complete = async function* (req: CompleteRequest) {
    if (!JSON.stringify(req.messages.slice(-1)).includes(OPEN_ITEMS)) { yield* complete(req); return; }
    yield text("Done.");
    yield done();
  };
  return p;
}
