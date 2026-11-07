import { MemoryKv } from "../src/core/store";
import type { ActionInfo, AgentEvent, AgentPlatform, CompleteRequest, InvokeResponse, ModelChunk, WaitResult } from "../src/core/types";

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
export const done = (stopReason = "end_turn", inputTokens = 10, outputTokens = 5): ModelChunk => ({ type: "done", stopReason, usage: { inputTokens, outputTokens } });
export const tool = (id: string, name: string, input: unknown): ModelChunk => ({ type: "tool_use", id, name, input });

export class FakePlatform implements AgentPlatform {
  store = new MemoryKv();
  events: AgentEvent[] = [];
  requests: CompleteRequest[] = [];
  invocations: { action: string; input: unknown; task: string }[] = [];
  waits: string[] = [];
  actions: ActionInfo[];
  script: Script[];
  invokeImpl: (action: string, input: unknown, n: number) => InvokeResponse | Promise<InvokeResponse>;
  waitImpl: (id: string) => WaitResult | Promise<WaitResult> = () => ({ status: "allowed" });
  /** Gate each model call on this promise (to test queueing while running). */
  gate: (() => Promise<void>) | undefined;
  private ids = 0;
  private t = 1_000;

  constructor(opts: { actions?: ActionInfo[]; script?: Script[]; invoke?: FakePlatform["invokeImpl"] } = {}) {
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
  async invoke(action: string, input: unknown, task: string) {
    this.invocations.push({ action, input, task });
    return this.invokeImpl(action, input, this.invocations.length);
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
