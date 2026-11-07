// Core types for Mini's agent loop. Pure: no DOM, no SDK, so the loop runs in the UI and in the worker.
import type { ActionInfo, InvokeResponse, MiniError, SideEffect } from "@mini/types";

export type { ActionInfo, InvokeResponse, MiniError, SideEffect };

export const AGENT_APP_ID = "dev.mini.agent";

export type Mode = "ask" | "full" | "read";

// ---------------------------------------------------------------- model wire format
// Provider-neutral message format sent to `model/complete` (see docs/CHANGE_REQUESTS.md: agent-app #1).

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string; isError?: boolean }
  // Reasoning blocks go back to the provider unchanged (signature included) while thinking stays on (PAR15).
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string };

/** How hard the model reasons before answering (`model/complete` `thinking`). */
export type Thinking = "off" | "on" | "hard";
export const THINKING_LEVELS: Thinking[] = ["off", "on", "hard"];

export interface ModelMessage {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: unknown;
}

export interface CompleteRequest {
  provider?: string;
  model?: string;
  system: string;
  messages: ModelMessage[];
  tools?: ToolSpec[];
  maxTokens?: number;
  /** Reasoning effort; the host picks the provider's way (adaptive, budget, `reasoning_effort`). */
  thinking?: Thinking;
  /** Groups requests of one conversation for OpenAI prompt caching (host ignores it elsewhere). */
  promptCacheKey?: string;
  stream: true;
}

export interface Usage {
  /** All input tokens of the request, cached ones included. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens read from the provider's prompt cache (part of `inputTokens`). */
  cachedInputTokens?: number;
  /** Input tokens written to the cache (part of `inputTokens`; Anthropic only). */
  cacheWriteInputTokens?: number;
  /** Output tokens spent on reasoning (part of `outputTokens`) when the provider reports them. */
  reasoningTokens?: number;
}

/** Chunks as the host streams them. Field names are tolerant (camelCase preferred, snake_case accepted). */
export type ModelChunk =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "thinking_block"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string }
  | { type: "tool_use"; id?: string; index?: number; name?: string; input?: unknown; inputJson?: string; partialJson?: string }
  | { type: "tool_use_delta"; id?: string; index?: number; partialJson?: string; inputJson?: string }
  | { type: "done"; stopReason?: string; usage?: Partial<Usage> & Record<string, unknown> }
  | { type: "error"; error?: MiniError | string; message?: string }
  | { type: string; [k: string]: unknown };

export interface ModelInfo {
  id: string;
  name?: string;
  provider?: string;
  providerKind?: string;
  contextWindow?: number;
  default?: boolean;
  note?: string;
}

// ---------------------------------------------------------------- persisted state

export type RunStatus = "running" | "waiting" | "done" | "stopped" | "error";
export type StepStatus = "running" | "ok" | "waiting" | "denied" | "error" | "stopped";

export interface Source {
  url: string;
  title?: string;
}

export interface Step {
  id: string;
  kind: "tool" | "model";
  /** Action id (`notes.create.v1`) for tools; model id for model turns. */
  action?: string;
  toolUseId?: string;
  title: string;
  input?: unknown;
  /** Short, display-safe summary of the output. */
  summary?: string;
  /** Output, truncated for storage. */
  output?: unknown;
  status: StepStatus;
  request?: string;
  requestExpiresAt?: number;
  error?: string;
  startedAt: number;
  endedAt?: number;
  tokens?: Usage;
  sources?: Source[];
}

export type Segment = { type: "text"; text: string } | { type: "thinking"; text: string } | { type: "step"; stepId: string };

export interface Run {
  id: string;
  conversationId: string;
  title: string;
  prompt: string;
  status: RunStatus;
  /** Why it stopped: end_turn, max_steps, stopped, error, max_tokens. */
  reason?: string;
  startedAt: number;
  endedAt?: number;
  model?: string;
  provider?: string;
  mode: Mode;
  research: boolean;
  maxSteps: number;
  thinking?: Thinking;
  /** Token budget for this run (input + output over all model calls); 0 or absent: none. Raised when the person continues. */
  budget?: number;
  /** Set while the run waits for the person: the budget was reached. */
  pause?: { kind: "budget"; used: number; limit: number };
  steps: Step[];
  segments: Segment[];
  tokens: Usage;
  /** Action ids allowed through a request during this run (allow_task / allow_once). */
  grantsUsed: string[];
  sources: Source[];
  error?: string;
  /** Who started it: "ui" or "worker" (CLI / external agents through agent.ask.v1). */
  origin: "ui" | "worker";
  context?: unknown;
}

export interface ContextAttachment {
  /** `skill` is a `/name` the person invoked: its instructions go to the model with the message. */
  kind: "page" | "terminal" | "file" | "text" | "skill";
  label: string;
  /** Text included in the prompt. */
  text: string;
}

export type ConvItem =
  | { kind: "user"; id: string; text: string; at: number; attachments?: { kind: string; label: string }[] }
  | { kind: "run"; id: string; runId: string; at: number }
  /** A line in the thread that is not a message, e.g. "Earlier messages were summarized". */
  | { kind: "note"; id: string; text: string; at: number };

/** What the model's context holds now, for the meter. Updated after every model call and every compaction. */
export interface ContextUse {
  /** Tokens in the last request (reported by the provider, or estimated after a compaction). */
  used: number;
  /** The model's window when known. */
  window?: number;
  estimated?: boolean;
  at: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  items: ConvItem[];
  /** What the model sees: user/assistant/tool messages. */
  history: ModelMessage[];
  context?: ContextUse;
  /** How many times older messages were replaced by a summary. */
  compactions?: number;
  lastRunId?: string;
  lastStatus?: RunStatus;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  lastRunId?: string;
  lastStatus?: RunStatus;
}

export interface RunSummary {
  id: string;
  conversationId: string;
  title: string;
  status: RunStatus;
  startedAt: number;
  endedAt?: number;
  steps: number;
  tokens: Usage;
  origin: "ui" | "worker";
}

export interface Recipe {
  id: string;
  title: string;
  prompt: string;
  actions: string[];
  fromRun: string;
  createdAt: number;
  mode: Mode;
  model?: string;
}

// ---------------------------------------------------------------- platform

export interface KvStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface WaitResult {
  status: "allowed" | "denied" | "expired" | "pending";
  decision?: string;
  /** The action's result if the host resumed the invocation (preferred). */
  result?: InvokeResponse;
  note?: string;
}

export type AgentEvent =
  | { type: "run"; run: Run }
  | { type: "text"; runId: string; delta: string }
  | { type: "thinking"; runId: string; delta: string }
  | { type: "conversation"; conversation: Conversation }
  | { type: "island"; state: "working" | "needs" | "done" | "rest"; text: string; progress?: { done: number; total: number } };

export type BudgetQuestion = { runId: string; used: number; limit: number };

export interface AgentPlatform {
  complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk>;
  /** Skills the person or an installed app provides (names and descriptions only). Absent on older hosts. */
  listSkills?(): Promise<SkillInfo[]>;
  readSkill?(id: string): Promise<SkillBody | undefined>;
  /** Ask the person whether a run that reached its token budget may go on. Headless platforms omit it: the run stops. */
  askBudget?(q: BudgetQuestion, signal?: AbortSignal): Promise<"continue" | "stop">;
  listTools(): Promise<ActionInfo[]>;
  invoke(action: string, input: unknown, task: string): Promise<InvokeResponse>;
  waitRequest(id: string, signal?: AbortSignal): Promise<WaitResult>;
  store: KvStore;
  emit(ev: AgentEvent): void;
  /** Tell the host the task ended so "allow for this task" decisions stop applying. */
  endTask?(task: string): Promise<void>;
  now?(): number;
  newId?(prefix: string): string;
}

export interface SkillInfo {
  /** `profile:<name>` or `app:<appId>:<name>`. */
  id: string;
  /** The `/name` in the composer. */
  name: string;
  description: string;
  source: string;
  /** An earlier source already provides this name. */
  shadowed?: boolean;
}

export interface SkillBody extends SkillInfo {
  body: string;
}

export interface RunOptions {
  mode: Mode;
  provider?: string;
  model?: string;
  research: boolean;
  maxSteps: number;
  maxTokens?: number;
  thinking?: Thinking;
  /** The model's context window in tokens when known (for the meter and auto-compaction). */
  contextWindow?: number;
  /** Tokens (input + output, all model calls) one run may use before it pauses and asks. 0 or absent: no limit. */
  tokenBudget?: number;
  /** Use and keep memory (default true). */
  memory?: boolean;
  /** Keep a short record of finished tasks (default true). */
  rememberTasks?: boolean;
  /** Summarise older messages when the context nears 75% of the window (default true). */
  autoCompact?: boolean;
  context?: { workspace?: string; project?: string; workspaceName?: string; projectName?: string };
  origin?: "ui" | "worker";
}
