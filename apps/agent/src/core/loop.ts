// The agent loop: model turn → tool calls through Mini's dispatcher → results back to the model, until the model
// ends its turn, the step limit is reached, or the person stops it. Pure TS with an injected platform.
import { extractSources, resultForModel, stepTitle, storable, summarize, systemPrompt } from "./prompt";
import { AgentStore, titleFrom } from "./store";
import { ModelStreamError, TurnAssembler, type ToolUse } from "./stream";
import { buildTools, filterActions, resolveTool, type ToolMap } from "./tools";
import type {
  ActionInfo,
  AgentPlatform,
  ContentBlock,
  ContextAttachment,
  Conversation,
  InvokeResponse,
  ModelMessage,
  Run,
  RunOptions,
  RunStatus,
  Step,
} from "./types";

export interface TurnInput {
  text: string;
  conversationId?: string;
  attachments?: ContextAttachment[];
  options: RunOptions;
  signal?: AbortSignal;
  /** Called once the run exists (before the first model call). */
  onRun?: (run: Run, conversation: Conversation) => void;
}

export interface TurnResult {
  run: Run;
  conversation: Conversation;
  text: string;
}

const RESEARCH_MIN_STEPS = 50;
const MAX_WAIT_ROUNDS = 1000;

export function defaultId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function effectiveMaxSteps(o: RunOptions): number {
  const base = Math.max(1, Math.min(200, Math.floor(o.maxSteps || 25)));
  return o.research ? Math.max(base * 2, RESEARCH_MIN_STEPS) : base;
}

/** Text the model sees for a user message, with attached context. */
export function userContent(text: string, attachments: ContextAttachment[] = []): string {
  if (!attachments.length) return text;
  const parts = attachments.map((a) => `<context kind="${a.kind}" label="${a.label.replace(/"/g, "'")}">\n${a.text.slice(0, 40_000)}\n</context>`);
  return `${parts.join("\n\n")}\n\n${text}`;
}

/** Append a user message, merging into a trailing user message (e.g. tool results after a stop) to keep roles alternating. */
export function appendUser(history: ModelMessage[], content: string | ContentBlock[]): void {
  const last = history[history.length - 1];
  if (last && last.role === "user") {
    const a: ContentBlock[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
    const b: ContentBlock[] = typeof content === "string" ? [{ type: "text", text: content }] : content;
    last.content = [...a, ...b];
    return;
  }
  history.push({ role: "user", content });
}

/** Close any assistant tool_use without a result (crash or stop mid-call) so the history stays valid. */
export function repairHistory(history: ModelMessage[]): void {
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    const uses = m.content.filter((b): b is Extract<ContentBlock, { type: "tool_use" }> => b.type === "tool_use");
    if (!uses.length) continue;
    const next = history[i + 1];
    const have = new Set(next && next.role === "user" && typeof next.content !== "string" ? next.content.filter((b) => b.type === "tool_result").map((b) => (b as { toolUseId: string }).toolUseId) : []);
    const missing: ContentBlock[] = uses.filter((u) => !have.has(u.id)).map((u) => ({ type: "tool_result", toolUseId: u.id, content: "Not run: the run ended before this call.", isError: true }));
    if (!missing.length) continue;
    if (next && next.role === "user") {
      const nb: ContentBlock[] = typeof next.content === "string" ? [{ type: "text", text: next.content }] : next.content;
      next.content = [...missing, ...nb];
    } else history.splice(i + 1, 0, { role: "user", content: missing });
  }
}

export async function runTurn(p: AgentPlatform, input: TurnInput): Promise<TurnResult> {
  const now = () => (p.now ? p.now() : Date.now());
  const newId = (x: string) => (p.newId ? p.newId(x) : defaultId(x));
  const store = new AgentStore(p.store);
  const opts = input.options;
  const maxSteps = effectiveMaxSteps(opts);
  const signal = input.signal;

  // ---- conversation + run
  let conv = input.conversationId ? await store.getConversation(input.conversationId) : undefined;
  if (!conv) {
    const t = now();
    conv = { id: input.conversationId ?? newId("conv"), title: titleFrom(input.text), createdAt: t, updatedAt: t, items: [], history: [] };
  }
  const runId = newId("run");
  const startedAt = now();
  const run: Run = {
    id: runId,
    conversationId: conv.id,
    title: titleFrom(input.text),
    prompt: input.text,
    status: "running",
    startedAt,
    model: opts.model,
    provider: opts.provider,
    mode: opts.mode,
    research: opts.research,
    maxSteps,
    steps: [],
    segments: [],
    tokens: { inputTokens: 0, outputTokens: 0 },
    grantsUsed: [],
    sources: [],
    origin: opts.origin ?? "ui",
    context: opts.context,
  };
  conv.items.push({ kind: "user", id: newId("msg"), text: input.text, at: startedAt, attachments: input.attachments?.map((a) => ({ kind: a.kind, label: a.label })) });
  conv.items.push({ kind: "run", id: newId("item"), runId, at: startedAt });
  repairHistory(conv.history);
  appendUser(conv.history, userContent(input.text, input.attachments));
  if (!conv.title || conv.title === "New chat") conv.title = titleFrom(input.text);
  conv.updatedAt = startedAt;
  conv.lastRunId = runId;
  conv.lastStatus = "running";

  const saveRun = async () => {
    await store.saveRun(run);
    p.emit({ type: "run", run: structuredCopy(run) });
  };
  const saveConv = async () => {
    await store.saveConversation(conv!);
    p.emit({ type: "conversation", conversation: structuredCopy(conv!) });
  };
  await saveConv();
  await saveRun();
  input.onRun?.(run, conv);

  const toolSteps = () => run.steps.filter((s) => s.kind === "tool").length;
  const island = (state: "working" | "needs" | "done" | "rest", text: string) =>
    p.emit({ type: "island", state, text, progress: state === "working" || state === "needs" ? { done: toolSteps(), total: maxSteps } : undefined });
  island("working", `${run.title} · starting`);

  // ---- tools
  let actions: ActionInfo[] = [];
  try {
    actions = await p.listTools();
  } catch {
    actions = [];
  }
  const offered = filterActions(actions, { mode: opts.mode });
  const tools: ToolMap = buildTools(actions, { mode: opts.mode });
  const system = systemPrompt(opts, offered, now());

  let textSeg: { type: "text"; text: string } | undefined;
  const appendText = (delta: string) => {
    if (!delta) return;
    if (!textSeg) {
      textSeg = { type: "text", text: "" };
      run.segments.push(textSeg);
    }
    textSeg.text += delta;
    p.emit({ type: "text", runId, delta });
  };

  const finish = async (status: RunStatus, reason: string, error?: string): Promise<TurnResult> => {
    run.status = status;
    run.reason = reason;
    run.endedAt = now();
    if (error) run.error = error;
    for (const s of run.steps) if (s.status === "running" || s.status === "waiting") (s.status = "stopped"), (s.endedAt = run.endedAt);
    conv!.lastStatus = status;
    conv!.updatedAt = run.endedAt;
    repairHistory(conv!.history);
    try {
      await p.endTask?.(runId);
    } catch {
      // older hosts: allow_task grants then lapse on their own
    }
    await saveRun();
    await saveConv();
    island("done", status === "done" ? `${run.title} · done` : status === "stopped" ? `${run.title} · stopped` : `${run.title} · failed`);
    const text = run.segments.filter((s): s is { type: "text"; text: string } => s.type === "text").map((s) => s.text).join("\n\n");
    return { run: structuredCopy(run), conversation: structuredCopy(conv!), text };
  };

  // ---- one tool call
  const execTool = async (tu: ToolUse): Promise<ContentBlock> => {
    const action = resolveTool(tools, tu.name);
    if (!action) {
      return { type: "tool_result", toolUseId: tu.id, content: `Unknown tool "${tu.name}". Use only the tools listed.`, isError: true };
    }
    const step: Step = { id: newId("step"), kind: "tool", action: action.id, toolUseId: tu.id, title: stepTitle(action, action.id, tu.input), input: storable(tu.input, 4000), status: "running", startedAt: now() };
    run.steps.push(step);
    run.segments.push({ type: "step", stepId: step.id });
    textSeg = undefined;
    await saveRun();
    island("working", `${run.title} · ${toolSteps()} of ${maxSteps}`);

    let res: InvokeResponse;
    try {
      res = await p.invoke(action.id, tu.input ?? {}, runId);
      for (let round = 0; res.status === "pending" && round < MAX_WAIT_ROUNDS; round++) {
        step.status = "waiting";
        step.request = res.request;
        step.requestExpiresAt = res.expiresAt;
        run.status = "waiting";
        await saveRun();
        island("needs", `Allow ${action.title || action.id}?`);
        const w = await p.waitRequest(res.request, signal);
        if (signal?.aborted) throw new StopError();
        if (w.status === "pending") continue; // long-poll timed out; keep waiting
        run.status = "running";
        step.status = "running";
        if (w.status === "allowed") {
          if (!run.grantsUsed.includes(action.id)) run.grantsUsed.push(action.id);
          res = w.result ?? (await p.invoke(action.id, tu.input ?? {}, runId));
        } else {
          res = {
            status: "denied",
            invocation: "",
            error: { code: w.status === "expired" ? "request_expired" : "request_denied", message: w.status === "expired" ? "The request expired before anyone answered." : w.note ? `The person denied it: ${w.note}` : "The person denied it." },
          };
        }
        await saveRun();
        island("working", `${run.title} · ${toolSteps()} of ${maxSteps}`);
      }
    } catch (e) {
      if (e instanceof StopError || signal?.aborted) {
        step.status = "stopped";
        step.endedAt = now();
        run.status = "running";
        return { type: "tool_result", toolUseId: tu.id, content: "Stopped by the person before this finished.", isError: true };
      }
      step.status = "error";
      step.error = errMessage(e);
      step.endedAt = now();
      await saveRun();
      return { type: "tool_result", toolUseId: tu.id, content: `Error: ${step.error}`, isError: true };
    }

    step.endedAt = now();
    if (res.status === "ok") {
      step.status = "ok";
      step.summary = summarize(res.output);
      step.output = storable(res.output);
      const src = extractSources(action.id, res.output);
      if (src.length) {
        step.sources = src;
        for (const s of src) if (!run.sources.some((x) => x.url === s.url)) run.sources.push(s);
      }
      await saveRun();
      return { type: "tool_result", toolUseId: tu.id, content: resultForModel(res.output) };
    }
    if (res.status === "denied") {
      step.status = "denied";
      step.error = res.error?.message || "Not allowed.";
      await saveRun();
      return {
        type: "tool_result",
        toolUseId: tu.id,
        content: `Denied (${res.error?.code ?? "denied"}): ${step.error} Do not retry ${action.id}; continue without it or tell the person what you could not do.`,
        isError: true,
      };
    }
    step.status = "error";
    step.error = "Still waiting for a decision.";
    await saveRun();
    return { type: "tool_result", toolUseId: tu.id, content: "No decision was made in time.", isError: true };
  };

  // ---- the loop
  try {
    for (;;) {
      if (signal?.aborted) return await finish("stopped", "stopped");
      const mStep: Step = { id: newId("step"), kind: "model", action: opts.model ?? "model", title: "Model", status: "running", startedAt: now() };
      run.steps.push(mStep);
      textSeg = undefined;
      const asm = new TurnAssembler();
      const req = { provider: opts.provider || undefined, model: opts.model || undefined, system, messages: conv.history, tools: tools.specs.length ? tools.specs : undefined, maxTokens: opts.maxTokens ?? 4096, stream: true as const };
      try {
        for await (const chunk of p.complete(req, signal)) {
          if (signal?.aborted) break;
          appendText(asm.push(chunk as never));
        }
      } catch (e) {
        if (!signal?.aborted) {
          mStep.status = "error";
          mStep.endedAt = now();
          throw e;
        }
      }
      const turn = asm.finish();
      mStep.endedAt = now();
      mStep.tokens = turn.usage;
      mStep.status = signal?.aborted ? "stopped" : "ok";
      mStep.summary = turn.toolUses.length ? `${turn.toolUses.length} tool call${turn.toolUses.length === 1 ? "" : "s"}` : `${wordCount(turn.text)} words`;
      run.tokens = { inputTokens: run.tokens.inputTokens + turn.usage.inputTokens, outputTokens: run.tokens.outputTokens + turn.usage.outputTokens };

      const blocks: ContentBlock[] = [];
      if (turn.text) blocks.push({ type: "text", text: turn.text });
      const uses = signal?.aborted ? [] : turn.toolUses;
      for (const u of uses) blocks.push({ type: "tool_use", id: u.id, name: u.name, input: u.input });
      if (blocks.length) conv.history.push({ role: "assistant", content: blocks });
      await saveRun();

      if (signal?.aborted) return await finish("stopped", "stopped");
      if (!uses.length) return await finish("done", turn.stopReason ?? "end_turn");

      const results: ContentBlock[] = [];
      let limitHit = false;
      for (const u of uses) {
        if (signal?.aborted) {
          results.push({ type: "tool_result", toolUseId: u.id, content: "Stopped by the person.", isError: true });
          continue;
        }
        if (toolSteps() >= maxSteps) {
          limitHit = true;
          results.push({ type: "tool_result", toolUseId: u.id, content: `Not run: the step limit (${maxSteps}) was reached.`, isError: true });
          continue;
        }
        results.push(await execTool(u));
      }
      appendUser(conv.history, results);
      if (signal?.aborted) return await finish("stopped", "stopped");
      if (limitHit || toolSteps() >= maxSteps) {
        appendText(`\n\nStopped after ${maxSteps} steps. Ask me to continue if you want me to keep going.`);
        return await finish("stopped", "max_steps");
      }
      await saveConv();
    }
  } catch (e) {
    if (signal?.aborted) return await finish("stopped", "stopped");
    const msg = e instanceof ModelStreamError ? e.message : errMessage(e);
    return await finish("error", "error", msg);
  }
}

class StopError extends Error {}

function wordCount(s: string): number {
  return s.trim() ? s.trim().split(/\s+/).length : 0;
}

export function errMessage(e: unknown): string {
  if (!e) return "Something went wrong.";
  if (typeof e === "string") return e;
  const o = e as { message?: string; error?: { message?: string } };
  return o.error?.message ?? o.message ?? String(e);
}

function structuredCopy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

// ---------------------------------------------------------------- session with a follow-up queue

export interface Queued {
  id: string;
  text: string;
  attachments?: ContextAttachment[];
}

export interface SessionState {
  conversationId?: string;
  running: boolean;
  runId?: string;
  queue: Queued[];
}

/**
 * One conversation's driver. `send` starts a run, or queues the message if one is running;
 * queued messages are sent in order after the current turn ends. `stop` ends the current run and holds the queue.
 */
export class AgentSession {
  private controller: AbortController | undefined;
  private state: SessionState;
  private drainP: Promise<void> | undefined;
  private seq = 0;
  private halt = false;

  constructor(
    private p: AgentPlatform,
    private options: () => RunOptions,
    conversationId?: string,
    private onState: (s: SessionState) => void = () => {},
  ) {
    this.state = { conversationId, running: false, queue: [] };
  }

  get snapshot(): SessionState {
    return { ...this.state, queue: [...this.state.queue] };
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.onState(this.snapshot);
  }

  /** Switch to another conversation (only while idle). */
  open(conversationId: string | undefined) {
    if (this.state.running) return false;
    this.set({ conversationId, queue: [] });
    return true;
  }

  send(text: string, attachments?: ContextAttachment[]): Queued {
    const q: Queued = { id: `q${++this.seq}`, text, attachments };
    this.set({ queue: [...this.state.queue, q] });
    if (!this.drainP) this.drainP = this.drain().finally(() => (this.drainP = undefined));
    return q;
  }

  remove(id: string) {
    this.set({ queue: this.state.queue.filter((q) => q.id !== id) });
  }

  /** Stop the current run. Queued messages stay queued until the next send (or `resume`). */
  stop() {
    if (!this.controller) return;
    this.halt = true;
    this.controller.abort();
  }

  /** Send queued messages now (after a stop). */
  resume() {
    if (!this.drainP && this.state.queue.length) this.drainP = this.drain().finally(() => (this.drainP = undefined));
  }

  /** Resolves when the current run and all queued messages are done. */
  idle(): Promise<void> {
    return this.drainP ?? Promise.resolve();
  }

  private async drain() {
    while (this.state.queue.length) {
      const [next, ...rest] = this.state.queue;
      this.controller = new AbortController();
      this.set({ queue: rest, running: true, runId: undefined });
      try {
        await runTurn(this.p, {
          text: next.text,
          attachments: next.attachments,
          conversationId: this.state.conversationId,
          options: this.options(),
          signal: this.controller.signal,
          onRun: (run, conv) => this.set({ runId: run.id, conversationId: conv.id }),
        });
      } catch {
        // runTurn reports failures on the run itself
      }
      this.controller = undefined;
      this.set({ running: false });
      if (this.halt) {
        this.halt = false;
        break;
      }
    }
  }
}
