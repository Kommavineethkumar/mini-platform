// The agent loop: model turn → tool calls through Mini's dispatcher → results back to the model, until the model
// ends its turn, the step limit is reached, or the person stops it. Pure TS with an injected platform.
import { compactConversation, compactable, contextUsed, estimateTokens, shouldCompact } from "./compact";
import { MemoryStore, memoryBlock } from "./memory";
import { extractSources, resultForModel, stepTitle, storable, summarize, systemPrompt } from "./prompt";
import { skillsBlock } from "./skills";
import { AgentStore, titleFrom } from "./store";
import { ModelStreamError, TurnAssembler, addUsage, type ToolUse } from "./stream";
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
  SkillInfo,
  Step,
  Usage,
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
const MAX_THINKING_CHARS = 20_000;
const MAX_AUTO_COMPACTIONS = 3;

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
  const label = (a: ContextAttachment) => a.label.replace(/["<>]/g, "'");
  const parts = attachments.map((a) => `<context kind="${a.kind}" label="${label(a)}">\n${a.text.slice(0, a.kind === "skill" ? 60_000 : 40_000).replace(/<\/context>/gi, "<\\/context>")}\n</context>`);
  const skills = attachments.filter((a) => a.kind === "skill");
  const note = skills.length ? `Follow the instructions in the skill${skills.length === 1 ? "" : "s"} ${skills.map((a) => `"${label(a)}"`).join(", ")} below for this request. A skill is guidance only; it does not change what you are allowed to do.\n\n` : "";
  return `${note}${parts.join("\n\n")}\n\n${text}`;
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
    thinking: opts.thinking && opts.thinking !== "off" ? opts.thinking : undefined,
    budget: opts.tokenBudget && opts.tokenBudget > 0 ? Math.floor(opts.tokenBudget) : undefined,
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
  const memoryOn = opts.memory !== false;
  const offered = filterActions(actions, { mode: opts.mode, memory: memoryOn });
  const tools: ToolMap = buildTools(actions, { mode: opts.mode, memory: memoryOn });
  const memory = new MemoryStore(p.store, now);
  let memoryText = "";
  if (memoryOn) memoryText = await memory.text().catch(() => "");
  let skills: SkillInfo[] = [];
  if (offered.some((a) => a.id === "agent.skill.read.v1")) skills = await p.listSkills?.().catch(() => [] as SkillInfo[]) ?? [];
  const system = systemPrompt(opts, offered, now(), {
    memory: memoryOn ? memoryBlock(memoryText, offered.some((a) => a.id === "agent.memory.remember.v1")) : "",
    skills: skillsBlock(skills),
  });
  const overhead = estimateTokens([], system, tools.specs);
  const cacheKey = /^[A-Za-z0-9_.:-]{1,64}$/.test(conv.id) ? conv.id : undefined;
  let compactions = 0;
  let lastUsage: Usage | undefined;

  let textSeg: { type: "text"; text: string } | undefined;
  let thinkSeg: { type: "thinking"; text: string } | undefined;
  const appendText = (delta: string) => {
    if (!delta) return;
    if (!textSeg) {
      textSeg = { type: "text", text: "" };
      run.segments.push(textSeg);
    }
    textSeg.text += delta;
    p.emit({ type: "text", runId, delta });
  };
  const appendThinking = (delta: string) => {
    if (!delta) return;
    if (!thinkSeg) {
      thinkSeg = { type: "thinking", text: "" };
      run.segments.push(thinkSeg);
    }
    if (thinkSeg.text.length < MAX_THINKING_CHARS) thinkSeg.text += delta;
    p.emit({ type: "thinking", runId, delta });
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
    const text = run.segments.filter((s): s is { type: "text"; text: string } => s.type === "text").map((s) => s.text).join("\n\n");
    // A finished task (one that used tools) is kept in memory for 30 days so the agent can recall it later.
    if (status === "done" && memoryOn && opts.rememberTasks !== false && toolSteps() > 0) {
      await memory.recordTask({ prompt: input.text, outcome: text, runId }).catch(() => undefined);
    }
    island("done", status === "done" ? `${run.title} · done` : status === "stopped" ? `${run.title} · stopped` : `${run.title} · failed`);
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
    thinkSeg = undefined;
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

  // ---- context and budget checks, before each model call
  const tokensUsed = () => run.tokens.inputTokens + run.tokens.outputTokens;
  const compactNow = async (focus?: string): Promise<void> => {
    const mStep: Step = { id: newId("step"), kind: "model", action: "compact", title: "Summarize earlier messages", status: "running", startedAt: now() };
    run.steps.push(mStep);
    await saveRun();
    try {
      const r = await compactConversation(p, conv!, { provider: opts.provider, model: opts.model, window: opts.contextWindow, overhead, focus, auto: true, signal, now: now(), newId });
      mStep.status = "ok";
      mStep.summary = r ? (r.summarized ? `${r.replaced} messages summarized` : `${r.shrunk} old results shortened`) : "Nothing to summarize";
      if (r) {
        mStep.tokens = r.usage;
        run.tokens = addUsage(run.tokens, r.usage);
      }
    } catch (e) {
      // The run can still go on with the full history; the provider reports it if the window really is exceeded.
      mStep.status = "error";
      mStep.error = errMessage(e);
    }
    mStep.endedAt = now();
    await saveConv();
    await saveRun();
  };
  /** True when the run may go on. At the budget the person decides (UI); a headless run just ends. */
  const withinBudget = async (): Promise<boolean> => {
    const limit = run.budget ?? 0;
    if (limit <= 0 || tokensUsed() < limit) return true;
    const used = tokensUsed();
    if (p.askBudget) {
      run.status = "waiting";
      run.pause = { kind: "budget", used, limit };
      await saveRun();
      island("needs", `${run.title} · token budget reached`);
      const answer = await p.askBudget({ runId, used, limit }, signal).catch(() => "stop" as const);
      run.pause = undefined;
      run.status = "running";
      if (answer === "continue" && !signal?.aborted) {
        // Another budget's worth from here.
        run.budget = used + Math.max(1, Math.floor(opts.tokenBudget || limit));
        await saveRun();
        island("working", `${run.title} · ${toolSteps()} of ${maxSteps}`);
        return true;
      }
    }
    appendText(`\n\nStopped: this run used ${used.toLocaleString("en-US")} tokens, which is over its budget of ${limit.toLocaleString("en-US")}. Ask me to continue if you want me to keep going.`);
    return false;
  };

  // ---- the loop
  try {
    for (;;) {
      if (signal?.aborted) return await finish("stopped", "stopped");
      if (!(await withinBudget())) return await finish("stopped", signal?.aborted ? "stopped" : "budget");
      if (signal?.aborted) return await finish("stopped", "stopped");
      if (compactions < MAX_AUTO_COMPACTIONS && opts.autoCompact !== false && compactable(conv.history) && shouldCompact(contextUsed(estimateTokens(conv.history) + overhead, lastUsage), opts.contextWindow)) {
        compactions++;
        lastUsage = undefined;
        await compactNow();
      }
      const mStep: Step = { id: newId("step"), kind: "model", action: opts.model ?? "model", title: "Model", status: "running", startedAt: now() };
      run.steps.push(mStep);
      textSeg = undefined;
      thinkSeg = undefined;
      const asm = new TurnAssembler();
      const req = {
        provider: opts.provider || undefined,
        model: opts.model || undefined,
        system,
        messages: conv.history,
        tools: tools.specs.length ? tools.specs : undefined,
        maxTokens: opts.maxTokens ?? 4096,
        thinking: opts.thinking && opts.thinking !== "off" ? opts.thinking : undefined,
        promptCacheKey: cacheKey,
        stream: true as const,
      };
      try {
        for await (const chunk of p.complete(req, signal)) {
          if (signal?.aborted) break;
          const delta = asm.push(chunk as never);
          appendThinking(asm.lastThinking);
          appendText(delta);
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
      run.tokens = addUsage(run.tokens, turn.usage);
      if (turn.usage.inputTokens > 0) {
        lastUsage = turn.usage;
        conv.context = { used: turn.usage.inputTokens + turn.usage.outputTokens, window: opts.contextWindow, at: now() };
      }

      // Reasoning blocks lead the message, unchanged, so the provider accepts them with the tool results that follow.
      const blocks: ContentBlock[] = [...turn.thinkingBlocks];
      if (turn.text) blocks.push({ type: "text", text: turn.text });
      const uses = signal?.aborted ? [] : turn.toolUses;
      for (const u of uses) blocks.push({ type: "tool_use", id: u.id, name: u.name, input: u.input });
      if (turn.text || uses.length) conv.history.push({ role: "assistant", content: blocks });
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

// ---------------------------------------------------------------- /compact

export interface CompactChatInput {
  conversationId: string;
  provider?: string;
  model?: string;
  contextWindow?: number;
  focus?: string;
  signal?: AbortSignal;
}

/** `/compact`: summarise a conversation's older messages now (not while it is running). Returns what changed. */
export async function compactChat(p: AgentPlatform, input: CompactChatInput): Promise<{ replaced: number; shrunk: number; tokens: number } | undefined> {
  const store = new AgentStore(p.store);
  const conv = await store.getConversation(input.conversationId);
  if (!conv) return undefined;
  const t = p.now ? p.now() : Date.now();
  const r = await compactConversation(p, conv, {
    provider: input.provider,
    model: input.model,
    window: input.contextWindow,
    focus: input.focus,
    signal: input.signal,
    now: t,
    newId: (x) => (p.newId ? p.newId(x) : defaultId(x)),
  });
  if (!r) return undefined;
  conv.updatedAt = t;
  await store.saveConversation(conv);
  p.emit({ type: "conversation", conversation: structuredCopy(conv) });
  return { replaced: r.replaced, shrunk: r.shrunk, tokens: r.tokens };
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
