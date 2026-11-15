// Core types for Mini's agent loop. Pure: no DOM, no SDK, so the loop runs in the UI and in the worker.
import type { ActionInfo, InvokeResponse, MiniError, SideEffect } from "@mini/types";
import type { MemoryConfig } from "./memory/config";

export type { ActionInfo, InvokeResponse, MiniError, SideEffect };

export const AGENT_APP_ID = "dev.mini.agent";

export type Mode = "ask" | "full" | "read";

// ---------------------------------------------------------------- model wire format
// Provider-neutral message format sent to `model/complete` (see docs/CHANGE_REQUESTS.md: agent-app #1).

export type ImageContentBlock = { type: "image"; mediaType: string; data: string };
export type ToolResultContentBlock = { type: "text"; text: string } | ImageContentBlock;

export type ContentBlock =
  | { type: "text"; text: string }
  | ImageContentBlock
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string | ToolResultContentBlock[]; isError?: boolean }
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
  /** `ask` is the model asking the person (H32); `delegate` runs a sub-agent (H19). Both are tools of the loop itself. */
  virtual?: "ask" | "delegate";
  /** The sub-agent run of a delegate step; its steps are grouped under this one. */
  subRunId?: string;
  /** The Browser did nothing because a page dialog is open (`blocked_by_dialog`); it does not count against the step limit. */
  blocked?: boolean;
  /** For an ask step: what it waits for (sign-in, MFA, captcha) and the question. */
  ask?: { prompt: string; choices?: { id: string; label: string }[]; allowText?: boolean; waitFor?: WaitFor };
}

export type Segment =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "step"; stepId: string }
  /** The person steered the run with a new message while it was going (H2). */
  | { type: "steer"; text: string }
  /** A line Mini adds to the run, e.g. that a page tried to instruct the agent and the run went to Ask mode (H7). */
  | { type: "notice"; kind: "guard" | "info"; text: string };

export type TodoStatus = "pending" | "in_progress" | "done";
export interface TodoItem {
  text: string;
  status: TodoStatus;
}

/** Why a run left its mode: a page it read tried to instruct it (H7). */
export interface GuardInfo {
  flagged: boolean;
  source?: string;
  reasons: string[];
  /** The mode before the run dropped to Ask. */
  downgradedFrom?: Mode;
  at: number;
}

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
  /** The run holds at its checkpoint because the person paused it (H3). Set only once it really stopped; until then it is "pausing". */
  paused?: boolean;
  /** The person took the run over (H8): it is paused and the tab it works in is theirs until they hand it back. */
  takenOver?: boolean;
  /** Set once a page the run read tried to instruct it: the run dropped to Ask for the rest of the task (H7). */
  guard?: GuardInfo;
  /** The checklist the model keeps (H19). */
  todo?: TodoItem[];
  /** A sub-agent run (H19): the run and step that started it. Not listed as a task of its own. */
  parentRunId?: string;
  parentStepId?: string;
  /**
   * The chat a sub-agent run belongs to (its root chat; `conversationId` is the sub-task's own). Deleting that chat takes
   * this run: storage registers it under the root before its first write (`AgentStore.saveRun`).
   */
  rootConversationId?: string;
  /** Sites the person allowed sensitive actions on during this run (H6b), after the first one. */
  sites?: string[];
  /** The site the run started on (H6b). */
  firstSite?: string;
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
  /** The Browser tab this run works in, once it has one (take over opens it). */
  tabId?: string;
  /** Files the run created or replaced (notes, documents), so deleting the chat can remove them (DC3). */
  files?: FileRecord[];
  /** What memory did for this run: items put in front of the model, and what was saved or proposed. */
  memory?: { used: number; saved: number; proposed: number };
}

/** A file an action wrote for a run. `existed` is true when it replaced something that was there before: such a file is never deleted. */
export interface FileRecord {
  action: string;
  app: string;
  id?: string;
  path?: string;
  title?: string;
  existed: boolean;
  /** The action that removes it again (`notes.delete.v1`), when the app has one. Without it the file is listed and left in place. */
  deleteAction?: string;
  at: number;
}

export type WaitFor = { kind: "sign-in" | "mfa" | "captcha" | "other"; appId?: string; tabId?: string };

export interface ContextAttachment {
  /** `skill` is a `/name` the person invoked; `image` is a base64 image block sent directly to `model/complete`. */
  kind: "page" | "terminal" | "file" | "text" | "skill" | "image";
  label: string;
  /** Text included in the prompt (optional caption or empty string for `image`). */
  text: string;
  /** MIME type (`image/png`, `image/jpeg`, `image/webp`, `image/gif`) when `kind === "image"`. */
  mediaType?: string;
  /** Raw base64 payload (without `data:...;base64,` prefix) when `kind === "image"`. */
  data?: string;
}

export type ConvItem =
  | { kind: "user"; id: string; text: string; at: number; attachments?: { kind: string; label: string; mediaType?: string; data?: string }[] }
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
  bot?: boolean;
  botRole?: string;
  botInstructions?: string;
  botMode?: Mode;
  botModel?: string;
  botTriageModel?: string;
  botScheduleHint?: string;
  botAllowedActions?: string[];
  quietChecks?: { count: number; lastAt: number; lastSummary?: string };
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
  /** Chat list (H1c). */
  pinned?: boolean;
  archived?: boolean;
  /** A name the person gave; auto-titling leaves it alone. */
  titleSet?: boolean;
  /** Project name this chat belongs to (what the picker shows). */
  project?: string;
  /** The real project (and the workspace it lives in) the chat is scoped to: its runs and its memory use that context. */
  projectId?: string;
  projectWorkspace?: string;
  /** Memory is off for this chat: nothing is recalled or saved (the chat's "Don't remember" switch). */
  memoryOff?: boolean;
  /** When the last run ended; unread while it is newer than `seenAt`. */
  doneAt?: number;
  seenAt?: number;
  /** The model's checklist for this chat (the last run's), shown above the composer. */
  todo?: TodoItem[];
}

export interface ConversationSummary {
  bot?: boolean;
  botRole?: string;
  botMode?: Mode;
  botModel?: string;
  botTriageModel?: string;
  botScheduleHint?: string;
  botAllowedActions?: string[];
  quietChecks?: { count: number; lastAt: number; lastSummary?: string };
  id: string;
  title: string;
  updatedAt: number;
  lastRunId?: string;
  lastStatus?: RunStatus;
  pinned?: boolean;
  archived?: boolean;
  project?: string;
  projectId?: string;
  memoryOff?: boolean;
  /** A run finished (or needs you) since the chat was last open. */
  unread?: boolean;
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
  paused?: boolean;
  takenOver?: boolean;
  parentRunId?: string;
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
  compareExchange?(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean>;
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** `aboutMe` only matters for the person-wide store: the host refuses writes from an organisation's context without it (D19). */
  set(key: string, value: unknown, o?: { aboutMe?: boolean }): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface WaitResult {
  status: "allowed" | "denied" | "expired" | "pending";
  decision?: string;
  /** For a question (H32): what the person said. */
  answer?: { choiceId?: string; text?: string };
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

/** A question to the person inside a task (CONTRACT § 4, "Questions inside a task"). */
export interface AskQuestion {
  prompt: string;
  choices?: { id: string; label: string }[];
  allowText?: boolean;
  waitFor?: WaitFor;
}

export type AskResult =
  | { status: "answered"; choiceId?: string; text?: string }
  | { status: "cancelled" }
  | { status: "expired" };

export interface AgentPlatform {
  complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk>;
  /** Skills the person or an installed app provides (names and descriptions only). Absent on older hosts. */
  listSkills?(): Promise<SkillInfo[]>;
  readSkill?(id: string): Promise<SkillBody | undefined>;
  /** Ask the person whether a run that reached its token budget may go on. Headless platforms omit it: the run stops. */
  askBudget?(q: BudgetQuestion, signal?: AbortSignal): Promise<"continue" | "stop">;
  listTools(): Promise<ActionInfo[]>;
  /** `mode` is the run's mode now: the host applies it as a downgrade only (CR A4). */
  invoke(action: string, input: unknown, task: string, mode?: Mode, context?: RunContext): Promise<InvokeResponse>;
  waitRequest(id: string, signal?: AbortSignal): Promise<WaitResult>;
  /**
   * Ask the person something and wait (`actions.invoke/ask`). `onRequest` gets the request id as soon as it exists so the
   * run can show it. Rejects with code `not_found` when the host has no such op.
   */
  ask?(task: string, q: AskQuestion, onRequest: (id: string) => void, signal?: AbortSignal): Promise<AskResult>;
  store: KvStore;
  /** Person-wide storage (`storage.person`): absent when the host or the grant has none. */
  personStore?: KvStore;
  emit(ev: AgentEvent): void;
  /** Tell the host the task ended so "allow for this task" decisions stop applying. */
  endTask?(task: string): Promise<void>;
  now?(): number;
  newId?(prefix: string): string;
}

/** The workspace and project a call runs in, when a chat is scoped to a project other than the one the view is open in. */
export interface RunContext {
  workspace?: string;
  project?: string;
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
  /** Actions a caller permits this run to invoke; read-only actions remain available. */
  allowedActions?: string[];
  /** Primary model used when a bot run escalates from its triage model. */
  primaryModel?: string;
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
  context?: { workspace?: string; project?: string; workspaceName?: string; projectName?: string; org?: string };
  /** The context a sub-agent's calls run in: the project its parent's chat is scoped to. */
  scope?: RunContext;
  /** Memory settings (the Agent's settings, read once per run). Absent: the defaults. */
  memoryConfig?: MemoryConfig;
  /** Minutes east of UTC on the person's device, for actions that take a time zone (routines). */
  tzOffsetMinutes?: number;
  origin?: "ui" | "worker";
  /** Pause, resume and steer from outside the loop (the Tasks view, the composer). */
  control?: RunControl;
  /** This run is a sub-agent of another (H19): it shares the parent's guard, signal and control. */
  parent?: ParentLink;
  /** Make the first site of the run a known one (tests, and runs that start from a page). */
  firstSite?: string;
}

/** What the loop needs from the object that pauses and steers it. Implemented in `control.ts`. */
export interface RunControl {
  readonly paused: boolean;
  readonly takenOver?: boolean;
  /** Look for pause, resume and stop requests made elsewhere (headless runs have no view to receive them). Called at each checkpoint. */
  poll?(): Promise<void>;
  /** Resolves when the run may go on (at once if not paused); rejects never. Resolves early when `signal` aborts. */
  whenResumed(signal?: AbortSignal): Promise<void>;
  /** Called when the run starts or ends being paused at a checkpoint. */
  onPausedAt?: (waiting: boolean) => void;
  /** Take the messages the person sent to steer the run (oldest first). */
  takeSteers(): { text: string; attachments?: ContextAttachment[] }[];
  hasSteers(): boolean;
  /** A listener fires when a steer message arrives (to stop the model reply at once). Returns the off function. */
  onSteer(fn: () => void): () => void;
}

export interface ParentLink {
  runId: string;
  stepId: string;
  /** The root chat of the task (`Run.rootConversationId` of the child's run). */
  conversationId?: string;
  /** Shared state of the whole task: effective mode, injection flag, approved sites. */
  guard: import("./guard").RunGuard;
}
