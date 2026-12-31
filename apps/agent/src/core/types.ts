// Core types for Mini's agent loop. Pure: no DOM, no SDK, so the loop runs in the UI and in the worker.
import type { ActionInfo, Address, BotAddress, InvokeResponse, MiniError, SideEffect, TrustStain } from "@mini/types";
import type { AskedIn, AskedPart, PageSource, SourceRef } from "@mini/sdk";
import type { MemoryConfig } from "./memory/config";
import type { SkillOffer } from "./skillHints";
import type { WashRecord } from "./stain-wash";

export type { ActionInfo, InvokeResponse, MiniError, SideEffect };

export const AGENT_APP_ID = "dev.mini.agent";

export type Mode = "ask" | "full" | "read";

/** What the agent is doing with a message, independent of the permission `Mode`: act on it, plan first, or review. */
export type InteractionMode = "act" | "plan" | "review";
export const INTERACTION_MODES: InteractionMode[] = ["act", "plan", "review"];

// ---------------------------------------------------------------- model wire format
// Provider-neutral message format sent to `model/complete` (see docs/CHANGE_REQUESTS.md: agent-app #1).

export type ImageContentBlock = { type: "image"; mediaType: string; data: string };
export type ToolResultContentBlock = { type: "text"; text: string } | ImageContentBlock;

export type ContentBlock =
  | { type: "text"; text: string }
  | ImageContentBlock
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string | ToolResultContentBlock[]; isError?: boolean; /** The tools this result loaded, by name (`laterTools`). */ tools?: string[]; /** For the question under way only (one-question.ts); never sent. */ oneQuestion?: true | "table" }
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
  /** Text that changes every turn (goal state, corrections). Sent after the history and its cache breakpoint. */
  tail?: string;
  tools?: ToolSpec[];
  /**
   * Every tool the run may load on the way, the ones in `tools` that it has loaded included: always the same list. With it
   * a provider that takes tools it does not show the model yet keeps its cache when one is loaded; the rest get `tools`.
   */
  laterTools?: ToolSpec[];
  maxTokens?: number;
  /** Reasoning effort; the host picks the provider's way (adaptive, budget, `reasoning_effort`). */
  thinking?: Thinking;
  /** Groups requests of one conversation for OpenAI prompt caching (host ignores it elsewhere). */
  promptCacheKey?: string;
  /** The host says when it waits for a busy service (`waiting` chunks), so the person can be told. */
  tellWaits?: boolean;
  /** Labs (live drawing): tools whose arguments the host also sends while the model writes them (`tool_draft` chunks). */
  toolDrafts?: string[];
  /** The host waits at most this long at a time before it tries again: there is another model to turn to. */
  maxWaitMs?: number;
  /** The project folder a coding agent (Claude Code, Codex) works in for this chat, and whether it may change files there without asking. */
  project?: { folder: string; edit?: boolean };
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
  | { type: "error"; error?: MiniError | string; message?: string; code?: string; detail?: Record<string, unknown> }
  /** A piece of the arguments of a call named in `toolDrafts`, to draw from. The call itself still comes whole, as `tool_use`. */
  | { type: "tool_draft"; id: string; name: string; text: string }
  /** The host waits before it asks the service again. */
  | { type: "waiting"; reason?: string; waitMs?: number; attempt?: number }
  /** A local agent's report on one of its own tool calls. A later report with the same id carries only what changed. */
  | { type: "agent_tool"; id: string; title?: string; kind?: string; status?: string; text?: string }
  /** A local agent's plan for the turn. Each one replaces the one before it. */
  | { type: "agent_plan"; entries: { text: string; status: string }[] }
  /** The agent asked before one of its own steps, and the host put the question to the person. It is silent until they answer. */
  | { type: "agent_asks" }
  | { type: string; [k: string]: unknown };

export interface ModelInfo {
  id: string;
  name?: string;
  provider?: string;
  providerKind?: string;
  contextWindow?: number;
  default?: boolean;
  note?: string;
  /** It answers on the person's own computer or network: what is sent to it goes to no company. */
  local?: boolean;
  /** It is reached through the organization's own gateway. */
  gateway?: boolean;
}

/**
 * What is wrong with a model that did not answer: `busy` (no room, or trouble on their side), `limit` (too many requests from
 * this account), `spent` (no credit, or a spending limit reached), `down` (never reached), `gone` (no such model for this
 * account), `key` (the key was not accepted).
 */
export type ModelTrouble = "busy" | "limit" | "spent" | "down" | "gone" | "key";
/** A run that waits for its model: since when, and when it asks again. Clock times. */
export interface ModelWait { model?: string; trouble?: ModelTrouble; since: number; until: number; tries: number }

/** A provider the model picker groups by: one in effect (`available`), or one the person turned on
 * that cannot be used right now, shown disabled with its `reason`. */
export interface ProviderGroup {
  id: string;
  name?: string;
  kind?: string;
  available: boolean;
  reason?: string;
}

// ---------------------------------------------------------------- persisted state

export type RunStatus = "running" | "waiting" | "interrupted" | "done" | "stopped" | "error";
export type StepStatus = "running" | "ok" | "waiting" | "denied" | "error" | "stopped";

/**
 * How a run met a source: its words were `read` (or attached by the person), it was `opened` without its words being read, a
 * search `found` it, or a page it read only `linked` to it.
 */
export type SourceHow = "read" | "opened" | "found" | "linked";

/** Something an answer rests on, or came past on the way (core/sources.ts). A web page has a `url`; anything else has a `ref`. */
export interface TableSource { path: string; sheet?: string; /** The question as Tables keeps it, and the sentence it reads as. */ ask?: Record<string, unknown>; say?: string }

export interface Source {
  url?: string;
  title?: string;
  /** A PDF, a note or a chat, and the way back to it. */
  ref?: Exclude<SourceRef, PageSource>;
  /** A table file, and what opens Tables at the answer that came from it (core/tableAsks.ts). Its path is about this computer, so it is
   *  no `SourceRef` and leaves the Agent with nothing. */
  table?: TableSource;
  /** Absent on runs saved before it was recorded. */
  how?: SourceHow;
  /** The person attached it to their message. */
  attached?: true;
}

export interface Step {
  id: string;
  /** `agent` is a local agent's report on its own tool call or plan. The agent did that work with its own access:
   * Mini did not run it and cannot check, count, undo or replay it, so it is never a `tool` step. */
  kind: "tool" | "model" | "agent";
  /** Action id (`notes.create.v1`) for tools; model id for model turns; `local_agent.<kind>` for an agent's report. */
  action?: string;
  /** Identifies a model dispatch and the reports that arrived during it, including after recovery. */
  providerAttemptId?: string;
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
  /**
   * Who settled the request this step waited on, as the host's request record names its decider (`decidedBy`): the
   * person (`"user"`, on any of their devices or chats) or an organization admin (`"org:<id>"`). A request the host never
   * left pending (a rule or grant allowed it) is not waited on, so it has none. Absent on steps recorded before this
   * field, and when the host's answer did not name a decider: who settled it is then unknown.
   */
  resolvedBy?: RequestDecider;
  /**
   * When this step waited on a person's answer to its request: each wait's start and, once answered, end (`now()` in the
   * loop). An open wait (no `to`) is still waiting, or was cut short by a stop. Read by "Where the time went" (Labs,
   * ui/timeSplitModel.ts) to tell waiting for the person from the action's own time. Absent on steps that never waited and on
   * steps recorded before this field.
   */
  waits?: { from: number; to?: number }[];
  error?: string;
  startedAt: number;
  endedAt?: number;
  tokens?: Usage;
  sources?: Source[];
  /**
   * Tools of the loop itself: `ask` is the model asking the person (H32); `delegate` runs a sub-agent (H19);
   * `fanout` runs parallel sub-agents under one step; `plan` and `review` record a plan or review artifact;
   * `handoff` passes the task to another bot; `escalate` switches from triage to primary model; `surface` shows the
   * person a surface in the chat (Labs: generative UI).
   */
  virtual?: "ask" | "delegate" | "plan" | "review" | "handoff" | "surface" | "together";
  /** Sub-classification for loop steps (`"fanout"` for `delegate_parallel`, `"escalate"` for `escalate_model`, `"report"` for `report_issue`, `"upkeep"` for the run keeping its own checklist, plan or goal: `UPKEEP_TOOLS`). */
  virtualKind?: "fanout" | "escalate" | "report" | "upkeep";
  /** The step of the script (`run_script`) this call was made for: it is shown under it, and the script as a whole took the one step. */
  batch?: string;
  /** For a change of a script: the key it was sent with, and what it gave back that later changes on the list build on. A script that is run again after a restart finds them here. */
  sentAs?: string;
  gave?: Record<string, string | number | boolean>;
  /** For a script's own step: every change on its list, a line each, before any of them was made. */
  listed?: string[];
  /** The sub-agent run of a delegate step; its steps are grouped under this one. */
  subRunId?: string;
  /** Child sub-agent runs of a parallel `fanout` step (`delegate_parallel`). */
  children?: FanoutChild[];
  /** Storage key (`out:<runId>:<stepId>`) holding the untruncated tool output when `output` was shortened. */
  outputRef?: string;
  /** Storage key holding what the model was shown of this step, once it gave way in the history (core/old-results.ts). */
  keptRef?: string;
  /** Total character length of the untruncated tool output when shortened. */
  outputChars?: number;
  /** Set when a mutating tool call was simulated rather than executed (`dryRun` / Bot Test Bench). */
  simulated?: boolean;
  /**
   * The host's invocation id of a call it ran (`InvokeResponse.invocation`). Its `action.invoke` activity row carries the same
   * id, and names the Trust line that let it run without a card (TRUST-SPEC.md 5.9, "the mark left after a permission").
   */
  invocation?: string;
  /** The Browser did nothing because a page dialog is open (`blocked_by_dialog`); it does not count against the step limit. */
  blocked?: boolean;
  /** The action answered `settled: false` or `outcome: "unknown"`: it was started, and whether it took effect is not known. */
  unsettled?: boolean;
  /** What speaks against a change its app answered with "ok" (core/change-held.ts). Taken off once it was put right. */
  check?: import("./change-held").ChangeCheck;
  /** The call was refused for its input (a wrong date, a missing field), so it never ran. */
  malformed?: true;
  /** The app's answer, or the file read back, shows what this change saved. */
  shown?: true;
  /** For an ask step: what it waits for (sign-in, MFA, captcha) and the question. `questions` carries several at once. */
  ask?: { prompt: string; choices?: { id: string; label: string }[]; allowText?: boolean; waitFor?: WaitFor; questions?: AskQuestionPart[] };
  /** What the sub-agent of this step waits on the person for right now. Written only for a chat's own board (liveboard/now.ts). */
  held?: HeldOnPerson;
  /** How risky the call is, as classified before it ran. */
  risk?: RiskClass;
  /** What a write changes (or changed), for the preview. */
  diff?: StepDiff;
  /** For a delegate or handoff step: the role of the sub-agent, and the bot it went to. */
  subRole?: string;
  subBotId?: string;
  subBotTitle?: string;
  /** The attempt of the run (`Run.attempts`) this step belongs to. */
  attempt?: number;
}

/** One child task inside a `delegate_parallel` (`fanout`) parent step. */
export interface FanoutChild {
  id: string;
  subRunId: string;
  task: string;
  /** What it does, in a few words the agent gave it for the person. */
  title?: string;
  role?: string;
  model?: string;
  mode?: Mode;
  status: RunStatus;
  summary?: string;
  tokens?: Usage;
  startedAt: number;
  endedAt?: number;
  lastAction?: string;
  held?: HeldOnPerson;
}

/** A request that a sub-agent's run holds on the person, as the run that started it passes it on: a question (`ask`) or an approval. */
export interface HeldOnPerson { request: string; title: string; ask?: Step["ask"] }

/** One question of a multi-question ask (`AskQuestion.questions`). */
export interface AskQuestionPart {
  id: string;
  prompt: string;
  choices?: { id: string; label: string; description?: string; recommended?: boolean }[];
  multiSelect?: boolean;
  allowText?: boolean;
}

export type Segment =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "step"; stepId: string }
  /** The person steered the run with a new message while it was going (H2). */
  | { type: "steer"; text: string; /** The id it was sent with from outside the chat (`agent.run.steer.v1`). */ id?: string; /** The model reply it came after, by step; absent when it came before the first. */ after?: string }
  /** A line Mini adds to the run, e.g. that a page tried to instruct the agent and the run went to Ask mode (H7). */
  /** `rules`: about one of the person's rules, so the line offers the way to them. */
  | { type: "notice"; kind: "guard" | "info"; text: string; rules?: true; /** An automatic check or the goal sent the agent on after a reply (`after`, by step), with these words. */ sentBack?: { after: string; by: "check" | "goal"; said: string } };

export type TodoStatus = "pending" | "in_progress" | "done" | "blocked";
export interface TodoItem {
  id?: string;
  text: string;
  status: TodoStatus;
  note?: string;
  blockedReason?: string;
  owner?: string;
  updatedAt?: number;
  /**
   * When the item first appeared on the checklist, when it was first worked on, and when it was marked done (`now()` in the
   * loop, core/todoTimes.ts). `planned` marks an item that was on the run's first checklist, not added along the way.
   * Read by "How the plan went" (Labs, ui/planActualModel.ts). Absent on items saved before these fields.
   */
  addedAt?: number;
  startedAt?: number;
  doneAt?: number;
  planned?: true;
}

export interface GoalCriterion {
  id: string;
  text: string;
  met: boolean;
  /** Written note. Goals stored before steps were tied to criteria hold only this. */
  evidence?: string;
  /** The step of this run the harness found for the tool the model named when it marked the criterion met. */
  evidenceStep?: string;
  /** Action id of that step. */
  evidenceAction?: string;
  /** Declared on a criterion that only a written reply can show; it is met by `evidence` alone. */
  answer?: boolean;
}

export interface Goal {
  id: string;
  objective: string;
  successCriteria: GoalCriterion[];
  status: "active" | "paused" | "complete" | "blocked";
  createdAt: number;
  updatedAt: number;
  limits: { maxCostUsd?: number; maxTokens?: number; maxMinutes?: number; maxContinuations: number };
  usage: { unpriced?: boolean; usd?: number; tokens: number; ms: number; continuations: number };
  blockedReason?: string;
  stopReason?: string;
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
  pause?: { kind: "budget"; used: number; limit: number; money?: true };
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
  /** The skills that governed this run, with the version each had then (see `RunSkill`). */
  skills?: RunSkill[];
  /** The workspace and project the run listed its skills in, to check later whether a version was superseded. */
  skillsContext?: RunContext;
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
  /** It answered the person's own message (`RunOptions.asked`), so sending that message again is their ask too. */
  asked?: true;
  origin: "ui" | "worker";
  /** A message it was given carried something private (`ContextAttachment.private`): it counts as a run that read it (`runWasPrivate`). */
  private?: true;
  /** Someone else's work whose results the bot's rules hold for the owner (`HandoffTrust`): only the owner reads its answer and files. */
  resultsHeld?: true;
  context?: unknown;
  /** The Browser tab this run works in, once it has one (take over opens it). */
  tabId?: string;
  /** Files the run created or replaced (notes, documents), so deleting the chat can remove them (DC3). */
  files?: FileRecord[];
  /** What memory did for this run: items put in front of the model, and what was saved or proposed. */
  memory?: {
    used: number;
    saved: number;
    proposed: number;
    /** Notebook (labs, recorded only with it on): the notes put in front of the model for this run, so the notebook can show which lines it used. Ids only. */
    ids?: string[];
  };
  /** Act, plan or review (absent: act). */
  interactionMode?: InteractionMode;
  /** The plan a plan-mode run produced, or the approved plan an act-mode run executes. */
  plan?: PlanArtifact;
  /** The run turned out to be a big job and only looks from here on, until its plan is started (core/plan-first.ts). */
  planning?: { why: "list" | "spread" | "asked"; at: number };
  /** The project playbook revision this run follows (core/playbooks.ts), so the result shows which version made it. */
  playbook?: PlaybookRef;
  /** The report of a review-mode run. */
  review?: ReviewReport;
  /** Each try of the run: the first, and every retry, compaction retry or model fallback after it. */
  attempts?: RunAttempt[];
  /** The model the run falls back to when its own keeps failing. */
  fallbackModel?: string;
  /** Set while the run waits for a model that is busy or cannot be reached. */
  modelWait?: ModelWait;
  /** Nothing is written or sent: writes are recorded as what they would have done. */
  dryRun?: boolean;
  /** What started the run when it was not a person: `trigger:<id>`, `webhook`, `heartbeat`, `handoff:<botId>`. */
  triggerSource?: string;
  /** Reports of sub-agents and whether the parent has taken them in. */
  deliveries?: SubagentDelivery[];
  /** How many bot-to-bot handoffs led to this run (0 or absent: none). */
  handoffDepth?: number;
  /** Visited bot conversation ids in the current handoff chain, preventing A -> B -> A cycles. */
  handoffChain?: string[];
  /** Timestamp when `escalate_model` switched this run from its triage model to its primary model. */
  escalatedAt?: number;
  /** Why `escalate_model` switched models. */
  escalationReason?: string;
  /** Structured JSON output parsed from a bot run when `botOutputSchema` or `submit_result` is used. */
  result?: unknown;
  /** Sandbox / Test Bench run against an ephemeral clone: does not mutate the real chat or global run index. */
  ephemeral?: boolean;
  /** The checkpoint taken when the run started (`Conversation.checkpoints`). */
  checkpointId?: string;
}

/** A file an action wrote for a run. `existed` is true when it replaced something that was there before: such a file is never deleted. */
export interface FileRecord {
  action: string;
  app: string;
  id?: string;
  path?: string;
  title?: string;
  /** Bytes a path writer said it wrote (`editor.write.v1`'s `bytes`), for `agent.ask.v1`'s list of files. */
  bytes?: number;
  existed: boolean;
  /** The action that removes it again (`notes.delete.v1`), when the app has one. Without it the file is listed and left in place. */
  deleteAction?: string;
  at: number;
}

export type WaitFor = { kind: "sign-in" | "mfa" | "captcha" | "other"; appId?: string; tabId?: string };

/**
 * A command that failed in a Terminal session, as the person ran it, and where. It comes only with the person's own hand-off from the
 * Terminal ("Ask the Agent about it") and is never read by a model: it is what "Put in Terminal" offers once files changed.
 */
export interface RanCommand { command: string; cwd?: string; session?: string }

/**
 * The app that handed this over and what it can take back: "Use as commit message" sends the answer there on the person's press
 * (core/commitMessage.ts). `ref` is the app's own word for what it was about and goes back as it came. Not part of the prompt.
 */
export interface ReplyTo { app: string; intent: string; ref?: string }

export interface ContextAttachment {
  /** `skill` is a `/name` the person invoked; `image` is a base64 image block sent directly to `model/complete`. */
  kind: "page" | "terminal" | "file" | "text" | "skill" | "image" | "memory" | "bot" | "run" | "doc" | "chat";
  label: string;
  /** The id of the thing a `memory`, `bot`, `run`, `doc` or `chat` attachment points at. */
  refId?: string;
  /** Roughly how many tokens it adds to the prompt. */
  tokenEstimate?: number;
  /** Text included in the prompt (optional caption or empty string for `image`). */
  text: string;
  /** MIME type (`image/png`, `image/jpeg`, `image/webp`, `image/gif`) when `kind === "image"`. */
  mediaType?: string;
  /** Raw base64 payload (without `data:...;base64,` prefix) when `kind === "image"`. */
  data?: string;
  /** The skill a `skill` attachment carries, as it was when the person invoked it. */
  skill?: Pick<SkillInfo, "id" | "name" | "source" | "version" | "scope" | "scopeId">;
  /** Provenance of a hand-off from another app (a Browser page or selection): the source URL and the excerpt the person chose. */
  url?: string;
  excerpt?: string;
  /** Where the text came from, and the way back to it (docs/design/sources.md): it goes to the model with the text, and is the run's source. */
  from?: SourceRef;
  /**
   * Bytes a headless caller handed in with `agent.ask.v1` (a file sent to a chat, D63): data, never instructions. The model
   * sees it under the same notice as a web page (`userContent`), an image included.
   */
  untrusted?: true;
  /** It holds what only the person can see, and says so itself (a private event from Schedule): a run that is given it counts as private (`runWasPrivate`). */
  private?: true;
  /** Of a `terminal` attachment: the command that failed, to offer it again (ui/afterChanges.tsx). Not part of the prompt. */
  ran?: RanCommand;
  /** Who waits for the answer (ui/answerBack.tsx). */
  reply?: ReplyTo;
  /** When the note a `doc` chip from the split holds last changed (`notes.get.v1`'s `updatedAt`), so a write to it can be guarded. */
  updatedAt?: number;
  /** Of a source gathered in a note or on a board and asked about ("Ask about these", askSet.ts): where, and how much of it the text holds. */
  askedIn?: AskedIn;
  part?: AskedPart | "start" | "whole";
}

/** Longest excerpt kept as provenance on a saved chat item (the full text still goes to the model). */
export const MAX_PROVENANCE_EXCERPT = 2_000;

export type ConvItem =
  | { kind: "user"; id: string; text: string; at: number; attachments?: { kind: string; label: string; mediaType?: string; data?: string; url?: string; excerpt?: string; from?: SourceRef; private?: true; ran?: RanCommand; reply?: ReplyTo; /** Of a teammate's shared chat: which one it is. */ refId?: string; askedIn?: AskedIn; part?: ContextAttachment["part"] }[] }
  | { kind: "run"; id: string; runId: string; at: number }
  /** A line in the thread that is not a message, e.g. "Earlier messages were summarized". */
  | { kind: "note"; id: string; text: string; at: number };

/** Project instruction files (`AGENTS.md`, `.mini/AGENT.md`) auto-discovered for a conversation. */
export interface ProjectContextInfo {
  source?: string;
  files: { path: string; bytes: number; loadedAt: number }[];
  text: string;
  /** Instruction files the host refused to read (access denied), as opposed to files that do not exist. */
  denied?: string[];
}

/** What the model's context holds now, for the meter. Updated after every model call and every compaction. */
export interface ContextUse {
  /** Tokens in the last request (reported by the provider, or estimated after a compaction). */
  used: number;
  /** The model's window when known. */
  window?: number;
  estimated?: boolean;
  at: number;
  /** Where the tokens go, when it was worked out. */
  breakdown?: ContextBreakdown;
  /** Estimated tokens taken by loaded project instruction files (`AGENTS.md`). */
  projectTokens?: number;
  /** Loaded project instruction files in front of the model. */
  projectFiles?: { path: string; bytes: number }[];
  /** Active skill names loaded into this chat/bot turn. */
  activeSkills?: string[];
}

/** Estimated tokens of each part of the model's context. */
export interface ContextBreakdown {
  system: number;
  tools: number;
  memory: number;
  pinned: number;
  history: number;
  toolResults: number;
}

/** The git worktree a chat works in (a "worktree thread"): its own folder and branch, made with `host.git worktreeAdd`. */
export interface WorktreeInfo {
  /** The worktree's folder (absolute). */
  path: string;
  branch: string;
  /** What the branch started from (a branch name or commit), for "changes against base". */
  base?: string;
  /** Immutable commit at creation; base remains the display label. */
  baseCommit?: string;
  /** The main checkout it belongs to. */
  repo: string;
  createdAt: number;
  /**
   * The setup script of `.mini/worktree.json` the person approved for this worktree (Labs: Worktree setup file): the hash
   * they approved, the host task running it, or why it was not run.
   */
  setup?: { hash: string; taskId?: string; startedAt: number; skipped?: "changed" | "unavailable" | "blocked" };
  /** What the host linked and copied from the main checkout when the worktree was made, and what it left out. */
  seeded?: import("@mini/types").GitWorktreeSeeded[];
}

export interface Conversation {
  bot?: boolean;
  /** A mail thread's chat of bot `mailOf` (core/mail.ts `mailThreadChat`): runs as that bot, from its address, with none of its owner's chat. */
  mailOf?: string;
  /** "Also accept mail from": senders besides the owner and the owner's bots whose mail starts the bot without asking. */
  botMailAllow?: Address[];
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
  /**
   * The person deleted this chat a moment ago and can still undo it (`AgentStore.leaveConversation`): no list, search, view or
   * agent sees it meanwhile. `going`: the time is over and it is being removed, so it can no longer come back.
   */
  leaving?: { token: string; until: number; going?: true };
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
  /** Labs (Live board): the side the person left the chat's Chat | Canvas switch on. Absent: never moved, so the setting decides. */
  canvas?: boolean;
  /** When the last run ended; unread while it is newer than `seenAt`. */
  doneAt?: number;
  seenAt?: number;
  /** The model's checklist for this chat (the last run's), shown above the composer. */
  todo?: TodoItem[];
  /** The persistent objective for this chat. */
  goal?: Goal;
  /** Changes when the goal is edited, so a run's older copy cannot overwrite a control action. */
  goalRevision?: string;
  /** The mode the composer is in for this chat (absent: act). */
  interactionMode?: InteractionMode;
  /** The setup chosen for this chat, as it was when it was last used here (core/setups.ts). Never on a bot's chat. */
  setup?: import("./setups").Setup;
  /** How much this chat asks before it changes anything, when that is not the person's default (core/chat-mode.ts). */
  permission?: Mode;
  /** The plan this chat is working from. */
  activePlan?: PlanArtifact;
  /** Whether this chat shows a plan before a big job, when the person chose it here (core/plan-first.ts). Absent: their setting. */
  planFirst?: boolean;
  /** The same-project task graph this chat proposed (`task-graph:<id>`, core/task-graph.ts), shown in the Plan tab. */
  activeGraphId?: string;
  /** The chat this one was forked from. */
  forkOf?: { conversationId: string; title: string; itemId?: string; at: number };
  /** A worktree thread: the chat's runs work in this git worktree. */
  worktree?: WorktreeInfo;
  /** The project folder the person gave this chat, by name: a coding agent works there (core/project-folder.ts). Never on a bot's chat. */
  projectFolder?: string;
  /** Branches of this chat. The active one's state is the chat's own `items` and `history`; the others are kept here. */
  branches?: BranchInfo[];
  activeBranchId?: string;
  /** The last "Rewind to here" (the checkpoint picker, or Replay in labs), kept so "Undo rewind" works after a reload. */
  replayUndo?: ReplayUndoRecord;
  /** Replay (labs): the last step-level take-back (Take back this step, Rewind files to here, or through an app), kept so its Undo outlasts the panel and a reload until the next message (core/replay-step-undo.ts). */
  replayStepUndo?: ReplayStepUndoRecord;
  /** Replay (labs): the take-backs before `replayStepUndo`, oldest first, so Undo goes back one at a time, newest first (core/replay-step-undo.ts `stepUndoLadder`). */
  replayStepUndoEarlier?: ReplayStepUndoRecord[];
  /** What the person's rewinds and undos did to files since the agent last ran; told to the agent with the next message, then cleared (core/rewind-files.ts `takeFileNotes`). */
  fileNotes?: string[];
  /** Context that stays in front of the model across compactions. */
  pinnedContext?: PinnedContextItem[];
  /** Allow / ask / deny rules that apply to this chat or bot. */
  permissionRules?: PermissionRule[];
  /** Points the chat can be rolled back to, newest last. */
  checkpoints?: RunCheckpoint[];
  /** Checkpoints the person added by name ("Add a checkpoint"), oldest first: each marks a point in the thread. */
  marks?: ChatMark[];
  /** Cached workspace instruction files (`AGENTS.md`, `.mini/AGENT.md`) discovered for this chat. */
  projectContext?: ProjectContextInfo;
  botPersona?: BotPersonaPreset;
  botFallbackModel?: string;
  botThinking?: Thinking;
  botMaxSteps?: number;
  /** Tokens one run of the bot may use. */
  botTokenBudget?: number;
  botMaxRunsPerHour?: number;
  /** Failures in a row before the bot's circuit opens and it stops running by itself. */
  botCircuitThreshold?: number;
  botSkills?: string[];
  botTriggers?: BotTrigger[];
  botHandoffs?: BotHandoffRule[];
  botHealth?: BotHealth;
  /** When the bot's chat was last started fresh (`AgentStore.startBotFresh`). The chat open now may hold no run, but the
   * bot has had one before it, filed under Past chats. */
  freshAt?: number;
  /** Optional JSON Schema describing structured output expected from this bot. */
  botOutputSchema?: Record<string, unknown>;
  /** Saved Test Bench cases & assertions for regression-testing this bot in Bot Studio. */
  botTestCases?: BotTestCase[];
  /** Tagline, about, greeting, starters and look (absent: the look comes from the bot's id). */
  botIdentity?: BotIdentity;
  /** How it may look around by itself, as the person agreed with Start (core/bot-looks.ts). Absent: it does nothing by itself. */
  botLooks?: import("./bot-looks").BotLooks | import("./bot-looks").LooksOff;
}

export interface ConversationSummary {
  /** Absent for a mail thread's chat (`mailOf`) or a task's chat (`workOf`), which are listed as chats, never as more bots. */
  bot?: boolean;
  mailOf?: string;
  workOf?: string;
  /** The setup it works by (core/setups.ts), when that one says how to work. */
  setup?: { id: string; name: string };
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
  /** Deleted a moment ago (`Conversation.leaving`): such an entry is in storage only, and `listConversations` never gives it. */
  leaving?: Conversation["leaving"];
  pinned?: boolean;
  archived?: boolean;
  project?: string;
  projectId?: string;
  projectWorkspace?: string;
  memoryOff?: boolean;
  /** A run finished (or needs you) since the chat was last open. */
  unread?: boolean;
  interactionMode?: InteractionMode;
  permission?: Mode;
  planFirst?: boolean;
  forkOf?: { conversationId: string; title: string };
  branchCount?: number;
  worktree?: WorktreeInfo;
  botPersona?: BotPersonaPreset;
  botHealth?: BotHealth;
  /** A bot's: when something last happened in its chat (`botLastActiveAt`), so the chat list orders bots the way the
   * Bots page does. Rows written before it existed lack it; readers fall back to `botHealth.lastRunAt`. */
  lastActiveAt?: number;
  /** A bot's: the last thing it wrote, on one short line, for its row in the Agent's own list. It leaves the app nowhere (worker.ts, `agent.conversations.list.v1`). */
  botSaid?: string;
  /** The bot's chat was started fresh at this time: it has run before, whatever its open chat holds. */
  freshAt?: number;
  botTriggersCount?: number;
  /** The bot has triggers and every one is turned off, so nothing starts it by itself: it is drawn as switched off. */
  botTriggersOff?: boolean;
  /** What a row draws of the bot's identity. The about, greeting and starters stay with the bot, out of the list. */
  botIdentity?: Pick<BotIdentity, "tagline" | "look">;
  botLooks?: import("./bot-looks").BotLooks | import("./bot-looks").LooksOff;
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
  interactionMode?: InteractionMode;
  model?: string;
  dryRun?: boolean;
  triggerSource?: string;
  error?: string;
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

// ---------------------------------------------------------------- plans and reviews

export interface PlanStep {
  id: string;
  text: string;
  status: "pending" | "in_progress" | "done" | "blocked";
  files?: string[];
  /** How to tell the step worked. */
  verification?: string;
  /** A skill's step where the run checks with the person before going on (core/skillSteps.ts). */
  stop?: true;
  /** What came of the step when the result was checked against the plan (core/plan-check.ts). */
  outcome?: PlanOutcome;
  /** One plain sentence with it: what shows it was done, or what is missing and why. */
  note?: string;
  /** What Mini itself recorded that speaks against "done" (a change that was refused or failed). */
  doubt?: string;
}

export type PlanOutcome = "done" | "partly" | "not_done";

export interface PlanArtifact {
  id: string;
  title: string;
  summary: string;
  steps: PlanStep[];
  risks?: string[];
  /** `dropped`: the person said not now. */
  status: "draft" | "approved" | "executing" | "completed" | "revised" | "dropped";
  createdAt: number;
  approvedAt?: number;
  /** What the run had already changed when it showed this plan, in words (core/plan-first.ts). */
  before?: string[];
  /** The person changed the steps before they started it. */
  edited?: true;
  /** The result was held against the plan: by the agent (`check_plan`), or by Mini from its own record when the agent did not. */
  check?: { at: number; by: "agent" | "mini" };
  /** The skill whose steps these are, by name (core/skillSteps.ts): its words are the skill's, so they never go in the system prompt. */
  skill?: string;
}
/** Which published playbook revision a run follows: id, revision number and the content hash pinned at start. */
export interface PlaybookRef {
  projectId: string;
  id: string;
  title: string;
  revision: number;
  hash: string;
  /** Portal-authenticated publisher for a shared revision; absent on local runs. */
  portalPublisherId?: string;
}

export interface ReviewFinding {
  id: string;
  severity: "critical" | "warning" | "suggestion" | "praise";
  title: string;
  body: string;
  file?: string;
  line?: number;
  /** A prompt that asks the agent to fix this finding. */
  fixPrompt?: string;
}

export interface ReviewReport {
  summary: string;
  verdict: "approve" | "changes_requested" | "comment";
  findings: ReviewFinding[];
  /** What was reviewed (a file, a diff, a run). */
  target?: string;
  createdAt: number;
}

// ---------------------------------------------------------------- resilience, risk and permissions

export type ErrorClass = "transient" | "rate_limit" | "context_overflow" | "auth" | "invalid" | "no_progress" | "unknown";

export interface RunAttempt {
  /** 1 for the first try. */
  attempt: number;
  model?: string;
  provider?: string;
  startedAt: number;
  endedAt?: number;
  errorClass?: ErrorClass;
  error?: string;
  /** The history was compacted before this attempt. */
  compacted?: boolean;
  /** This attempt used the backup model the person chose. */
  fallback?: boolean;
  /** The person moved the run to this model while the one before did not answer. */
  asked?: true;
  /** What was wrong with the model, when that is known, and when it said to come back. */
  trouble?: ModelTrouble;
  until?: number;
  /** The chosen backup was not used, and why. */
  notUsed?: { model: string; why: import("./backup-model").BackupRefusal };
  /** Another model took over: it read this many tokens of chat anew, for about this much. */
  reread?: { tokens: number; usd?: number };
  /** How often this model call has waited for a model that cannot be reached or is busy, this time included. */
  waits?: number;
}

export type RiskClass = "read" | "write_local" | "write_external" | "send_publish" | "destructive" | "credential";
export type PermissionDecision = "allow" | "ask" | "deny";
export type PermissionScope = "once" | "run" | "chat" | "bot" | "workspace";

export interface PermissionRule {
  id: string;
  /** An action pattern (`notes.*`, `mail.send.v1`, `*`). */
  actionPattern: string;
  /** Applies only when the input's main text (a path, a command) starts with this. */
  inputPrefix?: string;
  /** Applies only to this site. */
  host?: string;
  decision: PermissionDecision;
  scope: PermissionScope;
  createdAt: number;
  note?: string;
}

export interface StepDiff {
  /** False when input or rendered output was capped. */
  complete?: boolean;
  path: string;
  title?: string;
  additions: number;
  deletions: number;
  /** The change as a unified diff. */
  unified: string;
  isNew?: boolean;
  beforeText?: string;
  afterText?: string;
}

// ---------------------------------------------------------------- sub-agent roles

export type SubagentRoleId = "explore" | "planner" | "worker" | "reviewer" | "researcher" | "custom";

/** What a sub-agent of a given role runs with. `id` is a `SubagentRoleId` or a name the person gave a custom role. */
export interface RoleSpec {
  allowedActions?: string[];
  skills?: string[];
  id: string;
  label: string;
  description: string;
  mode?: Mode;
  thinking?: Thinking;
  model?: string;
  /** A bot's own backup model. */
  fallbackModel?: string;
  maxSteps?: number;
  research?: boolean;
  instructions: string;
}

/** A sub-agent's report on its way to the parent run. */
export interface SubagentDelivery {
  stepId: string;
  subRunId: string;
  role?: string;
  botId?: string;
  status: RunStatus;
  state: "delivered" | "acknowledged" | "disposed";
  summary: string;
  at: number;
}

// ---------------------------------------------------------------- branches, checkpoints and pinned context

export interface PinnedContextItem {
  id: string;
  kind: "file" | "note" | "text" | "url" | "memory";
  label: string;
  content: string;
  addedAt: number;
}

/** A file as it was before and after an action of a run, so a checkpoint can put it back. */
export interface FileSnapshot {
  action: string;
  app: string;
  id?: string;
  path?: string;
  title?: string;
  existed: boolean;
  beforeContent?: string;
  afterContent?: string;
  /** Out-of-band KV ref (`snap:<runId>:<n>:before`) holding untruncated before-content. */
  contentRef?: string;
  /** Out-of-band KV ref (`snap:<runId>:<n>:after`) holding untruncated after-content. */
  afterRef?: string;
  sha256?: string;
  afterSha256?: string;
  size?: number;
  /** True when inline `beforeContent` was capped at storage time and cannot safely overwrite a larger file. */
  truncated?: boolean;
  /** Action id used to delete a newly created item on restore (`notes.delete.v1`). */
  deleteAction?: string;
  /**
   * Out-of-band KV ref holding the person's own later version, kept when they chose to replace it while going back, so
   * undoing that writes their version again and not the agent's.
   */
  mineRef?: string;
  /** Replay (labs): when the person let go of this snapshot's texts to free space; what it was about stays (core/replay-copies.ts). */
  letGoAt?: number;
  at: number;
}

export interface RunCheckpoint {
  id: string;
  runId: string;
  label: string;
  /** Lengths of `Conversation.items` and `Conversation.history` when it was taken. */
  itemCount: number;
  historyLength: number;
  createdAt: number;
  files: FileSnapshot[];
  /** Files the run changed whose copies were not kept because it changed too many: they stay as they are when going back. */
  lost?: string[];
  /** The person undid this run's changes from its reply: the files that went back, by label, so Redo can write them again. */
  undone?: { at: number; files: string[]; /** Of those, the ones that held the person's own later version, kept to come back. */ mine?: string[] };
}

/**
 * A checkpoint the person named ("Add a checkpoint", core/checkpoints.ts): the point in the thread right after item
 * `afterItemId`. It holds no files of its own; rewinding to it goes through the kept run checkpoints of the later turns.
 * A mark whose item is not in the shown thread (another branch) is hidden, never dropped.
 */
export interface ChatMark {
  id: string;
  label: string;
  /** The last item of the thread when it was added. */
  afterItemId: string;
  at: number;
}

/** A branch of a chat: its own thread and model history from the item it forked at. Nothing is deleted to make one. */
/**
 * What "Undo rewind" needs to take a chat's last rewind back (the checkpoint picker's, or Replay's in labs). Kept on the
 * chat itself; dropped when Undo runs, when a branch it names is dropped, and when the person dismisses the note that it
 * can no longer be undone.
 */
export interface ReplayUndoRecord {
  /** The person's message the chat was rewound to just before. */
  itemId: string;
  /** The branch the rewind made (the chat's state right after it) and the one it set aside. */
  branchId: string;
  parentBranchId: string;
  /** The chat kept no branch list before the rewind: Undo leaves it without one again. */
  hadBranches: boolean;
  /** Items in the chat right after the rewind: a message sent since grows it, and Undo is gone. */
  itemCount: number;
  /** The runs set aside; their checkpoints hold the copies Undo writes back. */
  runIds: string[];
  /** The files the rewind actually put back; absent until it has. */
  changed?: string[];
  /** Of those, the ones that held the person's own later version, replaced at their word: Undo brings that version back. */
  mine?: string[];
  /**
   * Steps of the set-aside turns the rewind took back through their own apps, in the order they ran (newest first), each
   * with the app's own way back from that: Undo puts them back in the reverse order (core/replay-turn-apps.ts).
   */
  apps?: import("./replay-to-step-apps").AppTakeBackDone[];
  /** Where taking steps back through their apps stopped (refused, or waiting for an OK in Requests); the toast says so. */
  appsStopped?: import("./replay-to-step-apps").AppStop;
  /** Steps their app would not take back, each with why: they stay done. */
  appsRefused?: import("./replay-to-step-apps").AppStop[];
  /** How the toast names the message. */
  text: string;
  at: number;
}

/** Where a kept snapshot is: its checkpoint and what it was taken for. Never its text. */
export interface ReplayStepUndoSnap {
  checkpointId: string;
  at: number;
  action: string;
  path?: string;
  id?: string;
}

/**
 * What the Undo of Replay's last step-level take-back needs (core/replay-step-undo.ts): kept on the chat until a message
 * is sent, the branch changes, Undo runs, or the person dismisses it.
 */
export interface ReplayStepUndoRecord {
  id: string;
  /** "step": Take back this step; "to-step": Rewind files to here; "inverse": a step taken back through its app. */
  kind: "step" | "to-step" | "inverse";
  /** `WorldStep.id` of the step pressed on. */
  stepId: string;
  /** How the toast names the step, and its turn. */
  title: string;
  turn: number;
  /** Items in the chat when it ran: a message sent since ends Undo. */
  itemCount: number;
  /** The branch shown when it ran ("" for the main thread). */
  branchId: string;
  /** The snapshots whose after-copies Undo writes again, and the labels the take-back actually put back. */
  files?: ReplayStepUndoSnap[];
  changed?: string[];
  /** Steps taken back through their apps by Rewind files to here, newest first, each with its app's own way back. */
  apps?: import("./replay-to-step-apps").AppTakeBackDone[];
  /** A step taken back through its app: the take-back's action and the app's own way back from it. */
  inverse?: { appName: string; from: string; again: import("./undo-hint").UndoHint };
  at: number;
}

export interface BranchInfo {
  id: string;
  label: string;
  parentBranchId?: string;
  forkedAtItemId?: string;
  createdAt: number;
  updatedAt: number;
  /** The person gave it its name; otherwise a name is taken from its first own message (ui/run/branches.ts). */
  named?: true;
  /** What was in the message box when the person left it, put back when they return. */
  draft?: string;
  items: ConvItem[];
  history: ModelMessage[];
  summary?: string;
  context?: ContextUse;
  compactions?: number;
  todo?: TodoItem[];
  activePlan?: PlanArtifact;
}

// ---------------------------------------------------------------- bots: triggers, handoffs, health

export type BotPersonaPreset = "concise" | "thorough" | "friendly" | "skeptical" | "custom";
export type BotTriggerKind = "schedule" | "event" | "webhook" | "heartbeat" | "mention";

/** How a bot's avatar is drawn. Every part is optional: a bot with none gets its look from its id. */
export interface BotLook {
  /** What the generated artwork is drawn from; the bot's id when absent. "Shuffle" writes a new one. */
  seed?: string;
  /** 0-359; taken from the seed when absent. */
  hue?: number;
  /** One character or emoji drawn in place of the generated artwork. */
  glyph?: string;
  /** Which of Mini's bot icons it wears (`botIcons.ts` of `@mini/kit`); absent: the one that goes with its job (`botIconFor`). */
  icon?: string;
  /** A picture is stored under the bot's picture key (never inline, and never in a pack). */
  picture?: boolean;
  /** That picture is an icon drawn for this bot (core/bot-icon.ts), shown in its own outline. Goes with `picture` and never without it. */
  drawn?: boolean;
}

/**
 * Who a bot is to the person meeting it: replaced whole on save (core/bot-limits.ts `parseBotIdentity`). Display only:
 * none of it is shown to the model.
 */
export interface BotIdentity {
  /** One line under the name; the bot's role stands in when absent. */
  tagline?: string;
  /** A short paragraph for the profile. */
  about?: string;
  /** The bot's first words in an empty chat. */
  greeting?: string;
  /** Suggested first messages. */
  starters?: string[];
  look?: BotLook;
}

export interface BotTrigger {
  id: string;
  kind: BotTriggerKind;
  label: string;
  enabled: boolean;
  scheduleHint?: string;
  /** Optional IANA timezone for schedule triggers (e.g. `America/Los_Angeles`, `Asia/Kolkata`). */
  timeZone?: string;
  eventTopic?: string;
  /** Payload fields that must match for an event or webhook to fire it. */
  filter?: Record<string, string>;
  /** When the bot should stop firing on this trigger, in words. */
  stopCondition?: string;
  /**
   * Firings missed while Mini was closed or background work was paused: drop them (`skip`), run the newest once (`once`, the
   * default; `run_once` is its older name), or run each of them, the newest `missedCap` (`each`). Mini's host applies it.
   */
  missedPolicy?: "skip" | "once" | "each" | "run_once";
  /** `each`: the most missed firings made up (1 to 100, default 10). */
  missedCap?: number;
  /** A firing over the bot's run limit: hold it, or drop it. */
  limitPolicy?: "wait" | "skip";
  prompt?: string;
  lastFiredAt?: number;
  lastStatus?: RunStatus;
  fireCount?: number;
  /** The firing last counted in `fireCount`: a retried or recovered count of the same firing changes nothing. */
  lastFireId?: string;
  /**
   * Who made the trigger (or last changed what it says) when it was not the bot's owner: `app:<id>` or `agent`, as the host
   * verified the caller. Its own words are quoted as theirs and its firings follow their rule (core/work.ts), never the
   * `schedule` row. Absent: the owner's (Bot Studio, the person's own calls).
   */
  createdBy?: string;
}

export interface BotHandoffRule {
  id: string;
  targetBotId: string;
  targetBotTitle?: string;
  on: "always" | "escalation" | "keyword" | "explicit";
  /** Optional run outcome filter when `on === "always"`: fire only on `"success"` or `"error"`. */
  whenStatus?: "any" | "success" | "error";
  keyword?: string;
  /** Substrings (case-insensitive, all required) that must appear in the bot's output. */
  whenContains?: string[];
  /** Substrings (case-insensitive) that prevent the handoff when present in the bot's output. */
  whenNotContains?: string[];
  /** Dot-path glob predicates matched against `run.result` JSON output. */
  whenJson?: Record<string, string>;
  instruction?: string;
  /** Optional template (`{{output}}`, `{{bot.title}}`, `{{run.id}}`, `{{run.status}}`, `{{payload}}`). */
  template?: string;
  maxHops?: number;
}

export interface BotHealth {
  consecutiveFailures: number;
  /** The bot stopped running by itself after too many failures in a row. */
  circuitOpen?: boolean;
  circuitOpenedAt?: number;
  circuitReason?: string;
  totalRuns: number;
  successRuns: number;
  failedRuns: number;
  lastRunAt?: number;
  lastSuccessAt?: number;
  lastError?: string;
  totalTokens?: number;
  avgDurationMs?: number;
  p95DurationMs?: number;
  avgTokens?: number;
  escalationCount?: number;
  /** The latest runs already counted (newest last, at most `MAX_COUNTED_RUN_IDS`): a run is counted once, however often its health update is retried. */
  countedRunIds?: string[];
}

/** A bot run that failed for good, kept so it can be retried or discarded. */
export interface DeadLetterEntry {
  id: string;
  conversationId: string;
  botTitle?: string;
  triggerId?: string;
  source: string;
  prompt: string;
  error: string;
  errorClass?: ErrorClass;
  failedAt: number;
  attempts: number;
  status: "pending" | "retrying" | "resolved" | "discarded";
  lastRunId?: string;
  /**
   * The retry that owns a `retrying` entry: taken atomically from `pending` (`claimDeadLetterRetry`), fenced to its run
   * under the bot's claim (`runId`, `admitDeadLetterRetry`), and the only retry whose result may settle the entry.
   */
  retryAttempt?: { id: string; at: number; runId?: string };
  /**
   * The retry's run ended without proof of what it did (an action's outcome is unknown, or its holder vanished): the entry
   * stays `retrying` and is never retried by itself; a person decides (`reconcileDeadLetterRetry`).
   */
  outcomeUnknown?: { at: number; runId?: string; error: string };
  /**
   * Set on reads only: kept by an older version (`K.botDlqLegacy`) and not imported yet. Read only: retrying, discarding
   * or reconciling it fails closed (`legacy_dead_letter`) until it is imported (`op: "import_legacy"`).
   */
  legacy?: true;
}

/** What admitted a bot run, kept on its claim (`RunOptions.admission`). */
export interface BotRunAdmission {
  /** A keyed trigger firing: its idempotency key and the firing's admission id. */
  idempotency?: { key: string; fireId: string };
  /** A dead-letter retry: the entry and the retry attempt. */
  deadLetterRetry?: { deadLetterId: string; attemptId: string };
}

export interface PromptTemplate {
  model?: string;
  mode?: Mode;
  id: string;
  name: string;
  description: string;
  argumentHint?: string;
  body: string;
  interactionMode?: InteractionMode;
  createdAt: number;
  builtin?: boolean;
  /** A message the person kept to send again (core/templates.ts `savedPrompt`): "/" puts its words in the box. */
  saved?: boolean;
  /** What the prompt library shows of a saved prompt (core/promptLibrary.ts). One saved from a message has none of these until it is edited. */
  title?: string;
  folder?: string;
  /** What each `{{blank}}` in its words asks for. Without this list "{{" is plain text, as it was in the message it came from. */
  blanks?: PromptBlank[];
  updatedAt?: number;
}

/** What a blank of a prompt takes: words, one of a few, a day, or something from another app of Mini. */
export type PromptBlankKind = "text" | "long" | "choice" | "date" | "note" | "task" | "event" | "app";
export interface PromptBlank {
  /** Its name as it stands between the braces, and what the form asks. */
  name: string;
  kind: PromptBlankKind;
  options?: string[];
  /** What it holds when the form opens; for a day also "today" or "tomorrow". */
  start?: string;
  /** May be left empty. */
  optional?: boolean;
}

/** A message sent while a run is going, waiting its turn (`queue`) or about to steer the run (`steer`). */
export interface QueuedMessage {
  id: string;
  text: string;
  how: "queue" | "steer";
  attachments?: ContextAttachment[];
  interactionMode?: InteractionMode;
  targetBotId?: string;
  queuedAt: number;
}

// ---------------------------------------------------------------- platform

export interface KvStore {
  compareExchange?(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean>;
  /** Atomic multi-key compare-and-swap (a key with `value === undefined` is checked only unless `expected !== undefined`, in which case it is deleted). */
  compareExchangeMany?(ops: readonly { key: string; expected: unknown | undefined; value: unknown | undefined }[]): Promise<boolean>;
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** Several keys in one round trip, in `keys`' order (missing keys are `undefined`). Optional: callers fall back to `get`. */
  getMany?(keys: readonly string[]): Promise<unknown[]>;
  /** The keys that begin with `prefix`. Optional: only finding the chats again needs it (`AgentStore.chatList`). */
  list?(prefix: string): Promise<string[]>;
  /** `aboutMe` only matters for the person-wide store: the host refuses writes from an organisation's context without it (D19). */
  set(key: string, value: unknown, o?: { aboutMe?: boolean }): Promise<void>;
  delete?(key: string): Promise<void>;
}

/** Who decided a request the run waited on (`Step.resolvedBy`). */
export type RequestDecider = "person" | "admin";

export interface WaitResult {
  status: "allowed" | "denied" | "expired" | "pending";
  decision?: string;
  /** Who decided it, read from the request record's `decidedBy` (`decidedByOf`); absent when the record does not say. */
  decidedBy?: RequestDecider;
  /** For a question (H32): what the person said. */
  answer?: { choiceId?: string; text?: string };
  /** The action's result if the host resumed the invocation (preferred). */
  result?: InvokeResponse;
  /**
   * What an `allowed` answer without a `result` says about the action, as the platform knows its host's contract:
   * - `"not_run"`: the host only recorded the approval. The action has not run and runs only when the caller invokes it
   *   again (once: the approval is used up by that call). Stopping before that call proves it never ran.
   * - absent: unknown. A host may resume the held invocation on approval and run the action before (or while) it
   *   answers, with the result lost on the way back. Mini then never invokes it again (that could repeat its side effect)
   *   and never reports it as not run: the outcome is left for a person to check.
   * Ignored for any other status, or when `result` is present (the result is what ran).
   */
  execution?: "not_run";
  /**
   * Stain (labs): with `execution: "not_run"`, the input the approval covers when the host rewrote the request while it
   * waited (the person swapped a page's address for one of theirs on the card, `actions.invoke/swap`). The caller invokes
   * with this input, not the one it first sent: the approval is bound to it, and the first input would ask again.
   */
  input?: Record<string, unknown>;
  note?: string;
}

export type AgentEvent =
  /** Labs (Live board): the person asked for a drawing in words, so the run moved their chat to Canvas. The view's own copy of the side follows. */
  | { type: "canvas"; conversationId: string }
  | { type: "run"; run: Run }
  /** The work panel of a chat changed (core/harness/). */
  | { type: "work"; conversationId: string; work: import("./harness/types").WorkState }
  | { type: "text"; runId: string; delta: string }
  | { type: "thinking"; runId: string; delta: string }
  /** Labs (live drawing): the next piece of the surface that is being written for a step, or `again`: it is written anew from its start. */
  | { type: "surface_draft"; runId: string; stepId: string; text: string; again?: undefined }
  | { type: "surface_draft"; runId: string; stepId: string; again: true; text?: undefined }
  | { type: "conversation"; conversation: Conversation }
  | { type: "island"; state: "working" | "needs" | "done" | "rest"; text: string; progress?: { done: number; total: number } }
  /** A run ended and everything that follows it (memory, delivery, hooks) is finished. `skillOffer`: the person has now typed this kind of task often enough to be offered a skill (never stored with the run). */
  | { type: "settled"; conversationId: string; runId: string; status: RunStatus; skillOffer?: SkillOffer }
  /** The messages waiting behind the chat's current run changed. */
  | { type: "queue"; conversationId: string; items: QueuedMessage[] };

/**
 * A run reached what it may use. `used` and `limit` are tokens, or USD with `money`: then `raised` is the limit it goes on
 * with, `about` says that `used` rests on an estimated price, and `used` can be under `limit` when the next step may not fit.
 */
export type BudgetQuestion = { runId: string; used: number; limit: number; money?: { raised: number; about?: true } };

/** A question to the person inside a task (CONTRACT § 4, "Questions inside a task"). */
export interface AskQuestion {
  prompt: string;
  choices?: { id: string; label: string }[];
  allowText?: boolean;
  waitFor?: WaitFor;
  /** Several questions asked together. `prompt` stays the headline (and the whole question on hosts that show only one). */
  questions?: AskQuestionPart[];
}

export type AskResult =
  | { status: "answered"; choiceId?: string; text?: string }
  | { status: "cancelled" }
  | { status: "expired" };

export interface AgentPlatform {
  complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk>;
  /** The models the host has, with each one's provider kind. A dry run asks, so that it never starts an outside agent (core/rehearsal.ts). */
  listModels?(): Promise<ModelInfo[]>;
  /**
   * Skills the person, an installed app or the team provides (names and descriptions only). Absent on older hosts.
   * `context` lists them for a run's own workspace and project instead of the active one.
   */
  listSkills?(context?: RunContext): Promise<SkillInfo[]>;
  /** The current Portal-backed catalog, never an offline fallback. */
  listSkillsForResume?(context: RunContext): Promise<SkillInfo[]>;
  /** The text of a skill in use. Rejects (`skill_not_in_use`) for one that is off or that the person has not read. */
  readSkill?(id: string, context?: RunContext): Promise<SkillBody | undefined>;
  /** Any skill's text, for the person to read. Never for a run. */
  peekSkill?(id: string, context?: RunContext): Promise<SkillBody | undefined>;
  /** Whether the host would take a skill saved from here (the `skills.write` grant, a personal workspace). False on any error. */
  canSaveSkills?(): Promise<boolean>;
  /** Save a skill the person has read to the profile. Rejects with the host's refusal (see `saveRefusal` in skillDraft). */
  saveSkill?(s: import("./skillDraft").SkillDraft): Promise<{ id: string; name: string; hash?: string }>;
  /** Ask the Mini shell to open its explicit review dialog to copy a team skill into Personal (`POST /api/v1/skills/personal`). */
  copySkillToPersonal?(skill: { name: string; description: string; body: string; from?: string }): void;
  /**
   * Change the description and steps of a skill the person has saved; for a starter skill, save their own copy that wins its
   * name. `copied` says which. Rejects with the host's refusal (see `saveRefusal`).
   */
  /** `was` is the hash of the words the change was made from: refused (`changed`) when the skill says something else by now. */
  updateSkill?(s: import("./skillDraft").SkillDraft & { was?: string }): Promise<{ id: string; name: string; copied: boolean; hash?: string }>;
  /** Remove the person's copy of a starter skill so the original shows again. `reset` is false when there was no copy. */
  resetSkill?(name: string): Promise<{ name: string; reset: boolean }>;
  /** Remove a skill the person saved. Answers with its words, so it can be put back. */
  removeSkill?(name: string): Promise<import("./skillDraft").SkillDraft>;
  /** Ask the person whether a run that reached its token or cost budget may go on. Headless platforms omit it: the run stops. */
  askBudget?(q: BudgetQuestion, signal?: AbortSignal): Promise<"continue" | "stop">;
  /** Display labels for an exact match with the foreground scope. Never persisted on the run. */
  promptLabels?(scope: RunContext): { workspace: string; project?: string; person?: string } | undefined;
  listTools(): Promise<ActionInfo[]>;
  /**
   * `mode` is the run's mode now: the host applies it as a downgrade only (CR A4). `extra.stain` (Labs: Stain) says the input
   * carries text read from other sites; the host then always asks, and offers only Allow once and Don't allow.
   */
  /** `task` names the run the call belongs to; without one it is the Agent app's own call, for a press of the person's. */
  invoke(action: string, input: unknown, task: string | undefined, mode?: Mode, context?: RunContext, extra?: InvokeExtra, signal?: AbortSignal): Promise<InvokeResponse>;
  /**
   * Long-poll an approval request. An `allowed` answer carries the action's `result` when the host ran it, or says
   * `execution: "not_run"` only when the host's contract guarantees it did not; otherwise the action may have run (see
   * `WaitResult.execution`).
   */
  waitRequest(id: string, signal?: AbortSignal): Promise<WaitResult>;
  /** Invalidate a deferred project-hooks read if its own view changes account, workspace or project. */
  watchHookContext?(invalidate: () => void): () => void;
  /**
   * Withdraw a pending approval request so the host never runs its action. Resolves with the request's status as the host
   * settled it: only `cancelled`, `denied` or `expired` prove the action never ran; anything else (`allowed`, `pending`,
   * or a rejection) leaves its outcome unknown. Absent on hosts with no such op: a run stopped while a side-effect
   * request is pending then cannot prove the action will not run when someone approves it later.
   */
  cancelRequest?(id: string): Promise<{ status: "cancelled" | WaitResult["status"] }>;
  /**
   * Ask the person something and wait (`actions.invoke/ask`). `onRequest` gets the request id as soon as it exists so the
   * run can show it. Rejects with code `not_found` when the host has no such op.
   */
  ask?(task: string, q: AskQuestion, onRequest: (id: string) => void, signal?: AbortSignal): Promise<AskResult>;
  store: KvStore;
  /** Person-wide storage (`storage.person`): absent when the host or the grant has none. */
  personStore?: KvStore;
  /** Labs (Stain): the person's washes still in force for a run (its lead run's), so a stained call can tell the host. */
  stainWashes?(runId: string): WashRecord | undefined;
  emit(ev: AgentEvent): void;
  /** Tell the host the task ended so "allow for this task" decisions stop applying. */
  endTask?(task: string): Promise<void>;
  /**
   * Labs (Stain): tell the host which chat a run belongs to (`actions.invoke/stainChat`), so its origin index starts the run
   * with what it kept for earlier runs of that chat; `null` takes the run out of its chat (./stain-chat.ts).
   */
  stainChat?(task: string, chat: string | null): Promise<void>;
  now?(): number;
  newId?(prefix: string): string;
}

/** The workspace and project a call runs in, when a chat is scoped to a project other than the one the view is open in. */
export interface RunContext {
  workspace?: string;
  project?: string;
}

/** Where a team skill was published in the portal; the closest one wins a clashing name (project, workspace, org). */
export type SkillScope = "org" | "workspace" | "project";

export interface SkillInfo {
  /** `profile:<name>`, `app:<appId>:<name>`, `team:<org>:<name>` or `team:<org>:<scope>:<scopeId>:<name>`. */
  id: string;
  /** The `/name` in the composer. */
  name: string;
  description: string;
  source: string;
  /** An earlier source already provides this name. */
  shadowed?: boolean;
  /** The portal's version of a team skill; profile and app skills have none. */
  version?: number;
  /** A team skill's portal scope and that scope's portal id. */
  scope?: SkillScope;
  scopeId?: string;
  /** The host's fingerprint of its name, description and text. */
  hash?: string;
  /** It came with Mini. */
  bundled?: boolean;
  /** What the person decided about it (core/skillChoices.ts). A skill that is not `on` is also `shadowed`: it answers to no name. */
  state?: SkillState;
}

/** `new`: someone else's, not read yet. `changed`: its words are not the ones the person read. Neither is used until they say so. */
export type SkillState = "on" | "off" | "new" | "changed";

/** How a skill governed a run: offered in its prompt, read in full (by the model, a bot or a delegation), or invoked as `/name`. */
export type SkillUseKind = "listed" | "read" | "invoked";

/** A skill as a run used it, kept with the run: a later republish or retraction never rewrites it. */
export interface RunSkill {
  id: string;
  name: string;
  source: string;
  version?: number;
  scope?: SkillScope;
  scopeId?: string;
  uses: SkillUseKind[];
}

export interface SkillBody extends SkillInfo {
  body: string;
}

export interface RunOptions {
  /** Save the run while it writes its answer, so its reader in another call can show the words so far (`agent.ask.v1` with `live`). */
  saveWords?: boolean;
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
  /** The message that started this run was typed by the person in the composer and sent unchanged. Set per message, never for the whole session. */
  typed?: boolean;
  /**
   * The message is the person's own ask: they typed it in the composer (a skill's name too), changed an earlier message, or pressed
   * to send one of their own again. Set per message like `typed`, never saved for a resumed run; what it allows is in core/tableAsks.ts.
   */
  asked?: boolean;
  /** Count finished typed runs, to offer a skill for a task typed again and again (default true). */
  suggestSkills?: boolean;
  /** Summarise older messages when the context nears 75% of the window (default true). */
  autoCompact?: boolean;
  /**
   * Where the run is. `room` and `roomName`: the Room the shell's window is in, sent only while the Customs lab is on
   * (`labs.customs`); notes the run saves are tagged with it and it reads only shared notes and that Room's
   * (core/memory/rooms.ts). Kept on the run (`Run.context`), so a memory action the run calls reads the same Room.
   */
  context?: {
    workspace?: string; project?: string; workspaceName?: string; projectName?: string; org?: string; room?: string; roomName?: string;
    /** Customs (labs), round fifty-nine: the new chat came across the wall (core/customs-arrival.ts); untrusted, cleaned by the loop. */
    customsCrossed?: { from?: string; chars: number; fresh: boolean };
  };
  /** The context a sub-agent's calls run in: the project its parent's chat is scoped to. */
  scope?: RunContext;
  /** Memory settings (the Agent's settings, read once per run). Absent: the defaults. */
  memoryConfig?: MemoryConfig;
  /** Minutes east of UTC on the person's device, for actions that take a time zone (routines). */
  tzOffsetMinutes?: number;
  /** The name of the time zone on the person's device, like `Europe/Paris`: with it a day after a clock change is right too. */
  timeZone?: string;
  origin?: "ui" | "worker";
  /**
   * Which view of the app runs this (`RunOwnerView`): kept on the run's checkpoint (`ResumePoint.options`), so another
   * view showing the chat can say where the task runs. Absent: not known (older records, other writers).
   */
  ownerView?: RunOwnerView;
  /** Pause, resume and steer from outside the loop (the Tasks view, the composer). */
  control?: RunControl;
  /** This run is a sub-agent of another (H19): it shares the parent's guard, signal and control. */
  parent?: ParentLink;
  /** Make the first site of the run a known one (tests, and runs that start from a page). */
  firstSite?: string;
  /** Act, plan or review (absent: act). */
  interactionMode?: InteractionMode;
  /** The setup a new chat starts with (core/setups.ts). A chat that exists has its own (`Conversation.setup`). */
  setup?: import("./setups").Setup;
  /** What the person filled in, in the work panel of a chat that does not exist yet, and why Mini picked its setup (core/harness/). */
  harness?: import("./harness/types").HarnessStart;
  /** The project folder a new chat starts with. A chat that exists has its own (`Conversation.projectFolder`). */
  projectFolder?: string;
  /** `mode` is what the person picked for this chat, so it stands as it is; absent, the chat's setup can make it stricter. */
  modePicked?: true;
  /** What the person set this chat's `permission` to, kept on the chat; null: their default again. Absent: left as it is. */
  keepPermission?: Mode | null;
  /** The chat is a worktree thread: work in this folder and branch (the system prompt says so). */
  worktree?: Pick<WorktreeInfo, "path" | "branch" | "base">;
  /** The backup model the person chose, for when the run's own keeps failing (core/backup-model.ts). */
  fallbackModel?: string;
  /** Silence from the model stream, in ms, after which the call is retried: before its first chunk, and between chunks. */
  modelFirstChunkMs?: number;
  modelIdleMs?: number;
  /** Write nothing: record what each write would have done. */
  dryRun?: boolean;
  /** Run against an ephemeral conversation clone: skip CAS lock, skip saving `conv:<id>`, and omit from global run index. */
  ephemeral?: boolean;
  /** Post-edit verification nudge policy (`"off"` | `"remind"` | `"require"`). */
  verify?: "off" | "remind" | "require";
  triggerSource?: string;
  /** An operator's retry of a triggered run: it runs even while the bot's circuit is open (checked under the bot's claim). */
  circuitBypass?: boolean;
  /**
   * A bot turn hands its claim to the caller, clean or not, whether it returns (`TurnResult.botClaimKept`) or throws
   * (the error's `botClaimKept`, see `keptClaimOf`). The caller records the run (health, dead letter, idempotency record)
   * under it, then releases it (`AgentStore.releaseRunClaim`) only when the run was clean and every one of those writes is
   * confirmed saved, and seals it (`AgentStore.sealRunClaim`) otherwise; an outcome-unknown run's claim stays unsealed.
   * No other run can start, or read a stale circuit, before the run is counted. A caller that sets this must settle it.
   */
  keepBotClaim?: boolean;
  /**
   * The trigger firing a bot run counts (`noteTriggerFired`), written with the bot's claim before the turn starts so the
   * claim's release can count it however the turn ends (`BotClaim.trigger`).
   */
  triggerFiring?: { id: string; fireId: string; firedAt: number };
  /**
   * What admitted this bot run (a keyed trigger firing, a dead-letter retry attempt): `record` is written with the bot's
   * claim before anything runs, so a recovery can tell which admission the claim belongs to (`BotClaim.admission`), and
   * `admit` is called under the claim, before the turn starts, to fence the admission to this run (`runId`). An `admit`
   * that throws stops the turn before anything runs and gives the claim back: the admission was revoked meanwhile.
   */
  admission?: { record: BotRunAdmission; admit: (runId: string) => Promise<void> };
  /** The role a sub-agent run plays. */
  roleSpec?: RoleSpec;
  handoffDepth?: number;
  /** Visited bot conversation ids in the current handoff chain. */
  handoffChain?: string[];
  /** In-memory overlay for bot working memory during sandbox / dry-run tests. */
  botStateOverlay?: Record<string, unknown>;
  permissionRules?: PermissionRule[];
  /** This run's rules may only tighten: it takes the workspace's ask and deny rules, not its allow rules (core/workspace-rules.ts). */
  rulesNarrowed?: boolean;
  pinnedContext?: PinnedContextItem[];
  /** The approved plan this run executes. */
  activePlan?: PlanArtifact;
  /** What the person chose for a new chat before its first message (`Conversation.planFirst`), kept on the chat. */
  keepPlanFirst?: boolean;
  /** Someone is there to say yes, and wants a plan before a big job: the run holds its changes until they started one (core/plan-first.ts). */
  planFirst?: boolean;
  hooks?: AgentHooks;
  /** The playbook revision this run follows (core/playbook-run.ts sets it): recorded on the run as `Run.playbook`. */
  playbook?: PlaybookRef;
}

type MaybePromise<T> = Promise<T> | T;

/** Callbacks the loop makes at fixed points. A hook can tighten or redirect a call, never widen what the mode allows. */
export interface AgentHooks {
  callbackTimeoutMs?: number;
  inheritedProjectInstructions?: ProjectContextInfo;
  /** A line for the person at the start of the run, such as a project's commands waiting for their yes (hook-config.ts). */
  notice?: string;
  /** The person's own rules (person-rule-run.ts). The gate asks them about every call, whatever the hooks said; a child keeps its parent's. */
  rules?: import("./person-rule-run").RuleGuard;
  onEvent?: (event: HookEvent, payload: Record<string, unknown>) => MaybePromise<HookOutput | void>;
  beforeToolCall?: (ctx: { mode?: Mode; action: string; input: unknown; risk: RiskClass; run: Run }) => MaybePromise<{ decision?: PermissionDecision; input?: unknown; reason?: string; hookId?: string } | void>;
  afterToolResult?: (ctx: { mode?: Mode; action: string; input: unknown; result: InvokeResponse; step: Step; run: Run }) => MaybePromise<void>;
  beforeCompact?: (ctx: { conversation: Conversation; reason: "manual" | "threshold" | "overflow" }) => MaybePromise<{ focus?: string; skip?: boolean } | void>;
  onSettled?: (ctx: { run: Run; conversation: Conversation }) => MaybePromise<void>;
}

export interface AgentPlatform {
  hookSettings?: () => Promise<unknown>;
  fileAgentSettings?: () => Promise<unknown>;
  fileCommandSettings?: () => Promise<unknown>;
  /** The run-health setting as stored (`true`/`false`/unset). Only an explicit `false` means off. Run health asks at each settle. */
  runHealthSetting?: () => Promise<unknown>;
  /** Who may call report_issue: "off" | "bots" | "all" (see core/run-health-reports reportScopeOf). Absent means not offered. */
  selfReportScope?: () => Promise<unknown>;
  runHookCommand?: (input: { command: string; args?: string[]; stdin: string; timeoutMs: number; cwd?: string }, scope?: RunContext) => Promise<unknown>;
}

export type HookEvent = "SessionStart" | "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "Stop" | "SubagentStop" | "PreCompact" | "Notification";
export type HookSpec = { id: string; actionPattern?: string; timeoutMs?: number; handler: { kind: "command"; command: string; args?: string[] } | { kind: "builtin"; name: string } };
export type HookConfig = { version: 1; events: Partial<Record<HookEvent, HookSpec[]>> };
export type HookOutput = { hookId?: string; decision?: PermissionDecision | "continue"; reason?: string; updatedInput?: unknown; additionalContext?: string };

/** What the loop needs from the object that pauses and steers it. Implemented in `control.ts`. */
export interface RunControl {
  readonly paused: boolean;
  /** Hold at the next checkpoint: the person asked to look before this part of the work (core/harness/run.ts). */
  pause?(): void;
  readonly takenOver?: boolean;
  /** Look for pause, resume and stop requests made elsewhere (headless runs have no view to receive them). Called at each checkpoint. */
  poll?(): Promise<void>;
  /** Resolves when the run may go on (at once if not paused); rejects never. Resolves early when `signal` aborts. */
  whenResumed(signal?: AbortSignal): Promise<void>;
  /** Called when the run starts or ends being paused at a checkpoint. */
  onPausedAt?: (waiting: boolean) => void;
  /** Take the messages the person sent to steer the run (oldest first). */
  takeSteers(): { text: string; id?: string; attachments?: ContextAttachment[]; picture?: string }[];
  hasSteers(): boolean;
  /** A listener fires when a steer message arrives (to stop the model reply at once). Returns the off function. */
  onSteer(fn: () => void): () => void;
  /** Take the model the person moved this run to while it waited for its own, and hear when they do. */
  takeModel?(): { provider?: string; model: string } | undefined;
  onModel?(fn: () => void): () => void;
}

export interface ParentLink {
  runId: string;
  stepId: string;
  /** The root chat of the task (`Run.rootConversationId` of the child's run). */
  conversationId?: string;
  /** Shared state of the whole task: effective mode, injection flag, approved sites. */
  guard: import("./guard").RunGuard;
}

// ---------------------------------------------------------------- worker action contracts (v2 & v3)
// Input and output of the actions the worker gains with triggers, dead letters, forks, checkpoints, test bench, ledgers and packs.

/** `agent.bot.trigger.v1`: fire one of a bot's triggers (or a webhook / event aimed at it). */
export interface BotTriggerInput {
  conversationId?: string;
  /** A schedule's firing: when it was due (unix ms). A run that waits for the owner is kept once per trigger and time. */
  scheduledFor?: number;
  /** Alias for `conversationId` used by cross-app callers (Recipes, Team board, Shell palette). */
  botId?: string;
  /** Event name for cross-app event firings (e.g. `teamboard.task.assigned`, `recipes.step`). */
  event?: string;
  /** The trigger to fire. Absent: the first enabled trigger of `kind`. */
  triggerId?: string;
  kind?: BotTriggerKind;
  /** A second call with the same key does not run again; it returns the first result with `duplicate: true`. */
  idempotencyKey?: string;
  /** Alias for `idempotencyKey` used by cross-app callers. */
  dedupeKey?: string;
  /** The event or webhook body as JSON text of an object or a plain object (at most 16 KB), matched against the trigger's `filter`. */
  payload?: string | Record<string, unknown>;
  /** Write and send nothing. */
  dryRun?: boolean;
  /** Replaces the trigger's own prompt for this firing. */
  prompt?: string;
}
export interface BotTriggerOutput {
  fired: boolean;
  /** The run's answer is not returned: the bot's rules hold results of this caller's work for its owner (who reads it in the Agent). */
  resultsHeld?: boolean;
  triggered?: boolean;
  /** Why it did not fire: `duplicate`, `disabled`, `filtered`, `circuit_open`, `rate_limited`, `not_found`, `not_due` (a day the schedule's words do not ask for, as every other week), `idempotency_full` (too many keyed firings held within the last 24 hours; try again later), `admission_revoked` (its key was recovered before the run started; nothing ran), `precheck_nothing` (the schedule's check said there was nothing to do) or `precheck_failed` (the check itself failed or timed out; `core/bot-precheck.ts`). */
  reason?: string;
  skippedReason?: string;
  duplicate?: boolean;
  deduplicated?: boolean;
  dryRun?: boolean;
  conversationId: string;
  triggerId?: string;
  runId?: string;
  status?: RunStatus;
  text?: string;
  /** The dead-letter entry recorded when the run failed. */
  deadLetterId?: string;
  /** It waits for the owner's Start on this device (the Work page): the waiting run's id. */
  queued?: boolean;
  queuedId?: string;
}

/** `agent.bot.deadletter.v1`: list, retry or discard failed bot runs. */
export interface BotDeadLetterInput {
  /**
   * `reconcile`: recover a dead letter stuck `retrying` (`reconcileDeadLetterRetry`). `keys`: a bot's pending trigger
   * idempotency keys. `recover_key`: recover one that looks orphaned (`recoverTriggerIdempotency`). `import_legacy`: move
   * the dead letters an older version kept into this version's store, once every older version has stopped
   * (`oldWritersStopped`, `importLegacyDeadLetters`).
   */
  op?: "list" | "get" | "retry" | "discard" | "reconcile" | "inspect_retry" | "keys" | "recover_key" | "import_legacy";
  /** For import_legacy: the caller's word that no older version of the agent writes dead letters any more. */
  oldWritersStopped?: boolean;
  /** For get, retry, discard and reconcile: the entry (looked up directly by id, whatever how many are kept). */
  id?: string;
  /** For recover_key: the idempotency key (with `conversationId`). */
  key?: string;
  /** For recover_key of a key whose run's outcome is unknown: `ran` keeps it as fired; `rerun` gives it back. */
  keyDecision?: "ran" | "rerun";
  /**
   * For reconcile of a retry whose outcome is unknown: the person's word on what the run did. `resolved`: it did the
   * work; `pending`: it did not (or repeating it is safe), so it may be retried; `discarded`: drop it.
   */
  decision?: "resolved" | "pending" | "discarded";
  /** The exact evidence from inspect_retry that the person reviewed. Required with a decision. */
  reviewedRetry?: { attemptId: string; runId: string; unknownAt: number };
  /** Only this bot's entries. Absent: the whole workspace. */
  conversationId?: string;
  status?: DeadLetterEntry["status"];
  limit?: number;
}
export interface BotDeadLetterOutput {
  entries: DeadLetterEntry[];
  /** Read-only, exact retry evidence; no prompt, tool args, outputs, or full trace. */
  retryEvidence?: {
    available: boolean;
    binding?: NonNullable<BotDeadLetterInput["reviewedRetry"]>;
    startedAt?: number;
    status?: RunStatus;
  };
  /** After a retry: the run it started. */
  runId?: string;
  status?: RunStatus;
  discarded?: boolean;
  /** After a reconcile that needs the person's decision: why. */
  needsDecision?: string;
  /** For keys: the bot's pending idempotency keys, oldest first. */
  keys?: { key: string; at: number; fireId?: string; source?: string; triggerId?: string; runId?: string; heldAs?: string; unknownSince?: number }[];
  /**
   * For recover_key: what the recovery did (`held`, `released`, `queued`, `unknown`, `decided`, `settled`, `absent`).
   * An `unknown` key names its run (`runId`), the dead letter it was held as and is missing (`deadLetterId`), or is an
   * older version's with no firing recorded (`legacy`).
   */
  keyRecovery?: { status: string; reason?: string; runId?: string; decision?: string; deadLetterId?: string; legacy?: boolean };
  /** For import_legacy: what was imported, skipped (and why), and left with the older version for want of room. */
  legacyImport?: { imported: string[]; skipped: { id: string; reason: "present" | "fenced" | "bot_deleted" }[]; remaining: string[] };
}

/** `agent.chat.fork.v1`: copy a chat, up to an item, into a new one. The source is left as it is. */
export interface ChatForkInput {
  conversationId: string;
  /** The last item to keep. Absent: the whole chat. */
  itemId?: string;
  title?: string;
  /** Live board (Labs): go on from this moment of one of its tasks instead (core/liveboard/moments.ts). */
  moment?: { task: string; id: string };
}
export interface ChatForkOutput {
  conversationId: string;
  title: string;
  forkOf: { conversationId: string; title: string; itemId?: string; at: number };
  items: number;
}

/** `agent.chat.export.v1`: a chat as Markdown, for another app or an agent to save. Nothing is changed or written. */
export interface ChatExportInput {
  conversationId: string;
  /** Under each answer, one short line per action its run took, and the names of what each message carried. Default true. */
  steps?: boolean;
  /** The reader's time zone as minutes east of UTC, for the day under the title. Absent: the host's. */
  tzOffsetMinutes?: number;
}
export interface ChatExportOutput {
  conversationId: string;
  title: string;
  /** A name for the file, made from the title: "trip-plan.md". */
  fileName: string;
  markdown: string;
  /** How many of the person's messages and of the agent's answers the chat holds. */
  messages: number;
  answers: number;
}

// ---------------------------------------------------------------- checkpoints, bot working memory, test bench, ledger & packs

export interface RewindConflict {
  path: string;
  action: string;
  reason: "modified_since_run" | "truncated_legacy" | "missing_restore_action";
}

export interface RewindPlanStep {
  path: string;
  action: string;
  op: "restore" | "delete" | "skip";
  input?: unknown;
  reason?: string;
  /** What a person calls it, when it has no path (a note's title). */
  title?: string;
  /** Left as it is because it is already as it was before the run, so there is nothing to put back. */
  already?: boolean;
  /** Somebody else changed it between two of the changes that go back, so that change goes with them (`reason` says so). */
  between?: true;
}

export interface RewindReviewedFile {
  path: string;
  action: string;
  /** Digest of the current bytes; null means the file was known to be missing. */
  sha256: string | null;
}

export interface RewindFilesResult {
  checkpointId: string;
  plan: RewindPlanStep[];
  restored: number;
  deleted: number;
  skipped: number;
  conflicts: RewindConflict[];
  reviewedFiles?: RewindReviewedFile[];
  errors: string[];
  /** Labels (path, or note title) whose restore or delete action returned ok, in the order they ran. */
  changed: string[];
  /** The person's own versions this replaced at their word, kept under `ref` (`FileSnapshot.mineRef`). */
  mine?: { path: string; ref: string }[];
}

export interface BotMemoryEntry {
  value: unknown;
  updatedAt: number;
  kind?: "cursor" | "seen" | "summary" | "note";
  ttlMs?: number;
  /**
   * Customs (labs), round sixty-one: the Room a run wrote this value in (`core/customs-botmem.ts`). A run elsewhere never
   * reads it. Absent for a value written with no Room, in the hallway, or by the person.
   */
  room?: string;
  /** That Room's name when the value was written. */
  roomName?: string;
  /**
   * Customs (labs), round sixty-three: the values the same key holds in other Rooms (and the shared one), older than this
   * one, each with its own tag and never an `others` of its own (`core/bot-state.ts` `botMemorySlots`). Absent for a key
   * with one value.
   */
  others?: BotMemoryEntry[];
}

export interface BotMemoryDoc {
  v: 2;
  keys: Record<string, BotMemoryEntry>;
  seen?: Record<string, string[]>;
  updatedAt: number;
}

export interface BotTestCase {
  id: string;
  label: string;
  triggerId?: string;
  kind?: BotTriggerKind;
  event?: string;
  prompt?: string;
  payload?: Record<string, unknown> | string;
  expect?: {
    contains?: string[];
    notContains?: string[];
    maxSteps?: number;
    noMutations?: boolean;
  };
}

export interface BotTestInput {
  botId: string;
  triggerId?: string;
  kind?: BotTriggerKind;
  event?: string;
  payload?: string | Record<string, unknown>;
  prompt?: string;
  stateOverlay?: Record<string, unknown>;
  model?: string;
  testCaseId?: string;
}

export interface BotTestOutput {
  runId: string;
  botId: string;
  dryRun: true;
  status: RunStatus;
  triggerMatched: boolean;
  triggerId?: string;
  triggerLabel?: string;
  filterReason?: string;
  renderedPrompt: string;
  triage?: { triageModel?: string; finalModel?: string; escalated: boolean; reason?: string };
  trace: {
    stepId: string;
    title: string;
    action?: string;
    risk?: RiskClass;
    status: StepStatus;
    durationMs: number;
    simulated?: boolean;
    summary?: string;
    diff?: StepDiff;
  }[];
  proposedMutations: { stepId: string; action: string; title: string; input: unknown; diff?: StepDiff }[];
  stateDiff: { before: Record<string, unknown>; after: Record<string, unknown>; changedKeys: string[] };
  handoffPreview: {
    ruleId: string;
    targetBotId: string;
    targetBotTitle?: string;
    on: string;
    wouldFire: boolean;
    renderedPrompt?: string;
    reason?: string;
  }[];
  assertions?: { passed: boolean; checks: { label: string; ok: boolean; detail?: string }[] };
  metrics: { durationMs: number; steps: number; tokens: Usage };
  text: string;
  error?: string;
}

export interface BotRunEntry {
  runId: string;
  conversationId: string;
  at: number;
  endedAt?: number;
  durationMs?: number;
  triggerId?: string;
  source: string;
  payloadPreview?: string;
  payloadRef?: string;
  status: RunStatus;
  reason?: string;
  steps: number;
  tokens: Usage;
  model?: string;
  escalated?: boolean;
  dryRun?: boolean;
  summary?: string;
  error?: string;
  handoffs?: { targetBotId: string; targetBotTitle?: string; ruleId?: string; status: string; runId?: string }[];
  deadLetterId?: string;
}

export interface BotPackBotSpec {
  slug: string;
  title: string;
  role?: string;
  persona?: BotPersonaPreset;
  instructions?: string;
  mode?: Mode;
  model?: string;
  triageModel?: string;
  fallbackModel?: string;
  thinking?: Thinking;
  limits?: { maxSteps?: number; tokenBudget?: number; maxRunsPerHour?: number; circuitThreshold?: number };
  allowedActions?: string[];
  skills?: string[];
  scheduleHint?: string;
  triggers?: Omit<BotTrigger, "lastFiredAt" | "lastStatus" | "fireCount" | "lastFireId">[];
  handoffs?: (Omit<BotHandoffRule, "targetBotId"> & { targetSlug?: string; targetBotId?: string })[];
  outputSchema?: Record<string, unknown>;
  starterState?: Record<string, unknown>;
  samplePayload?: Record<string, unknown>;
  testCases?: BotTestCase[];
  /** Absent in packs made before bots had one. The picture never travels: `look.picture` is not exported or imported. */
  identity?: BotIdentity;
}

export interface BotPackV2 {
  schema: "mini.bot-pack/v2";
  exportedAt: number;
  bots: BotPackBotSpec[];
}


// Background process state is stored with its owning run.
export interface Run { bgTasks?: import("./bg-tasks").BgTask[] }
/** The skill whose stop makes every send, publish and delete in this run ask (core/skillSteps.ts); kept so a resumed run asks too. */
export interface Run { heldBySkill?: string }
export interface AgentPlatform {
  bgStart?(input: import("./bg-tasks").BgStart, scope?: RunContext): Promise<{ taskId: string }>;
  bgStatus?(taskId: string): Promise<import("./bg-tasks").BgStatus>;
  bgRead?(taskId: string, cursor?: number): Promise<import("./bg-tasks").BgRead>;
  bgKill?(taskId: string): Promise<unknown>;
}

export interface ChildJob {
  id: string;
  parentRunId: string;
  runId: string;
  /** A bounded worker cannot own a job beyond its invocation deadline. */
  ownerDeadlineAt?: number;
  state: "running" | "done" | "stopped" | "error";
  startedAt: number;
  endedAt?: number;
  resultRef?: string;
  delivered: boolean;
}
export interface Run { childJobs?: ChildJob[] }
export interface RunOptions {
  /** This recipient may use its own tools but may not pass a restricted task on. */
  restrictedRecipient?: boolean;
  childDepth?: number;
  childRootRunId?: string;
  /** Shortened outputs of the parent run that this sub-agent's task names, which it may read back with read_output. */
  outputRefs?: string[];
  /** For a sub-agent: the parent's calls whose results were shortened (call key to full text), so the child is not shown one again. */
  spilledCalls?: ReadonlyMap<string, string>;
}
export interface AgentPlatform {
  statPath?(path: string): Promise<{ kind?: string }>;
  /** Read a text file under the workspace (`host.fs read`). Rejects with code `not_found` when there is no such file. */
  readPath?(path: string): Promise<{ content?: string }>;
  asyncChildren?: boolean;
  /** Host invocation deadline. Leave time for cancellation and durable saves before it. */
  deadlineAt?: number;
  /** Runs a script in a thread that can be ended (core/script-thread.ts). Absent: the loop runs it itself. */
  runScript?: import("./script-engine").ScriptEngine;
  createWorktree?(input: { branch: string; base?: string }): Promise<{ path: string; branch: string; head?: string; repo: string; workspaceFolder?: string }>;
  finishChildWorktree?(worktree: { path: string; branch: string; head?: string; repo: string }): Promise<boolean>;
}

/** App-owned recurring prompt, kept separately from Recipes routines. */
export interface ChatSchedule {
  id: string;
  chatId: string;
  expression: string;
  prompt: string;
  enabled: boolean;
  bot: boolean;
  timeZone?: string;
  nextRunAt: number;
  lastRunAt?: number;
  lastStatus?: "started" | "skipped" | "deferred";
}

export interface Step { cause?: import("./observability").StepCause }
export interface Run { cost?: import("./pricing").Cost; costBudgetUsd?: number }
/** The settings it started with that change how it goes on (core/ran-with.ts). Absent on runs from before it was kept. */
export interface Run { ranWith?: import("./ran-with").RanWith }
/** Easy steps of this run that a cheaper model did (core/easy-steps.ts). Absent: none did. */
export interface Run { easy?: import("./easy-steps").EasyUse }
export interface RunOptions {
  /** Summaries, the tidy of memory and look-ups may run on a cheaper model: the one named here, else one Mini picks. Absent: off. */
  easySteps?: { model?: string };
  /** At its step limit a run whose checklist is getting done goes on by itself, up to `GO_ON_TIMES` as far. Absent: it stops there. */
  goOn?: boolean;
}
export interface Step {
  /** The model this step ran on, when it is not the run's own. */
  model?: string;
}
export interface RunOptions { costBudgetUsd?: number; modelPrices?: unknown; costLedger?: import("./pricing").CostLedger; cause?: import("./observability").StepCause }

/** A tool call remains here until its result is durably recorded. */
export interface ResumeTool {
  toolUseId: string;
  action: string;
  name: string;
  input: unknown;
  readOnly?: boolean;
  /** The retry key the call is sent with (core/invoke-key.ts). A checkpoint from a build before keys has none. */
  idempotencyKey?: string;
  state: "intent" | "dispatched";
  dispatchedAt?: number;
  result?: Extract<ContentBlock, { type: "tool_result" }>;
}

/**
 * The kind of view that owns a run: the side panel (`panel`), the full view (`main`), or Remote's headless worker
 * (`worker`, no view at all). Named as the app names its views (`init.view.id`) and the worker its runs (`origin`).
 */
export type RunOwnerView = "panel" | "main" | "worker";

/** A step that was cut off after it was sent and that nobody can vouch for (core/after-restart.ts). `left`: the person said to leave it. */
export interface UnsureStep { action: string; title: string; input: unknown; at: number; left?: true }
/** How a call the host has a receipt for went (CONTRACT "Invoke body"). */
export interface CallOutcome { state: "not_started" | "running" | "done" | "unknown"; outcome?: "ok" | "error"; errorCode?: string; startedAt?: number }
/** `unsure`: for a helper, the steps of its parent that may already have happened (`ResumePoint.unsure`). */
export interface RunOptions { unsure?: UnsureStep[] }
export interface AgentPlatform {
  /** How this run's own call with that retry key went, asked without sending it again. Undefined when the host cannot tell. */
  callOutcome?(task: string, idempotencyKey: string): Promise<CallOutcome | undefined>;
}

export interface ResumePoint {
  runId: string;
  conversationId: string;
  ownerId: string;
  generation: number;
  heartbeatAt: number;
  /**
   * The kind of view of the owner that writes `heartbeatAt` now (`RunOwnerView`). Optional: older records and owners
   * that do not say leave it out. A first owner says it through `options.ownerView` (generation 0); this field is for an
   * owner that takes the run over later (`resumeRun`), whose generation is higher.
   */
  ownerView?: RunOwnerView;
  historyLength: number;
  stepIndex: number;
  segmentIndex: number;
  tokens: Usage;
  goalUsage?: Goal["usage"];
  /** Present from before provider dispatch until the complete reply and its intents are checkpointed. */
  providerAttempt?: { id: string; state: "dispatched" | "reported"; dispatchedAt: number; provider?: string; model?: string };
  goalState?: { id: string; driven: boolean; previousFinal?: string; mutations: number };
  guardState?: { current?: string; tabId?: string; refs: [string, { role: string; name: string }][]; prompts: [string, { tabId: string; kind: string; message: string }][]; tabs?: import("./guard").SavedTab[] };
  pendingTool?: ResumeTool;
  /** Parallel model calls can have more than one outstanding tool. */
  pendingTools?: ResumeTool[];
  turn?: { text: string; stopReason?: string };
  /** When the run was last alive before the cut it is going on from (core/after-restart.ts). */
  cutAt?: number;
  /** How often it went on without the person's press since it last finished a step, and how many it had finished then. */
  byItself?: { finished: number; times: number };
  /** Steps that may already have happened: repeating one asks the person first, whatever the mode. */
  unsure?: UnsureStep[];
  options?: Omit<RunOptions, "control" | "parent" | "hooks" | "admission" | "onStainKept">;
  admission?: BotRunAdmission;
}

export interface Run {
  resume?: ResumePoint;
}

export interface Conversation {
  /** Generation of the run allowed to write this conversation's execution history. */
  executionOwner?: { runId: string; ownerId: string; generation: number };
}

export interface Step {
  /** Recovery bookkeeping is visible in the trace but does not consume another model tool step. */
  countsTowardLimit?: boolean;
}

export interface Goal {
  /** Token watermark per run, saved atomically with the goal's usage. */
  resumeTokens?: Record<string, number>;
  resumeFinals?: Record<string, { stepId: string; text?: string; driven: boolean; decision: { continue: true; message: string } | { continue: false; reason: string } }>;
}

/**
 * A run that was not the owner's own (an app's, an agent's, or one of theirs the owner started from the queue): who it came
 * from in the gate's words (`app:<id>`, `agent`) and its results rule. The bots it hands off to run as that work too.
 */
export interface HandoffTrust { caller: string; results: "free" | "ask" }

export interface RunOptions {
  /** Trigger data needed when a resumed bot renders an automatic handoff. */
  triggerPayload?: Record<string, unknown>;
  /** The run is someone else's work (`HandoffTrust`): kept for a resumed run's handoffs, which then run as that work too. */
  handoffTrust?: HandoffTrust;
  /** Preserve the worker's post-run obligations on a resumed bot claim. */
  resumeFollowupGuard?: boolean;
}

// ---------------------------------------------------------------- bot mail (core/mail.ts)

/** The mail that started a bot run. Untrusted: the run is held to Ask and only answering in this thread is free. */
export interface MailTrigger {
  messageId: string;
  conversation: string;
  from: Address;
  /** The bot's own address: answers go out from it. */
  to: BotAddress;
  subject?: string;
  hops: number;
  /** Everyone in the thread. */
  members: Address[];
  /** The gate's word on what the bot sends back (core/work.ts): `free` lets its answer in the thread go without the owner. */
  results?: "free" | "ask";
}
export interface RunOptions { mail?: MailTrigger }
export interface Run { mail?: Pick<MailTrigger, "messageId" | "conversation" | "from" | "hops"> }

export type MailSent = { queued: true } | { queued: false; id: string; conversation: string; hops: number };

/** Mail as a bot, where this platform reaches the portal: `mini.messages` in the view, `portal.api` in the worker. */
export interface MailPort {
  /** The bot's address, or undefined where it has none (a personal workspace, signed out, no grant). */
  address(botId: string): BotAddress | undefined;
  /** New mail: a conversation of its own, hop 0. */
  send(m: { from: BotAddress; to: Address[]; subject: string; body: string }): Promise<MailSent>;
  /** An answer in `conversation`, one hop past `replyTo`. */
  reply(m: { from: BotAddress; conversation: string; replyTo: string; subject?: string; body: string }): Promise<MailSent>;
}
export interface AgentPlatform { mail?: MailPort }

// ---------------------------------------------------------------- bot work (core/work.ts, core/work-run.ts)

/** The task a bot run was given. Its words are untrusted: the run is held to Ask, and in a chat of its own. */
export interface WorkTrigger {
  taskId: string;
  /** Links copies of this trigger to the claim being renewed in this process. */
  leaseId?: string;
  /** The bot's own address: it reports as this. */
  bot: BotAddress;
  /** What the bot is called: its subtasks say they came via it. */
  botName: string;
  /** How many parents the task has (a lead bot's subtasks); a subtask of it would be one deeper. */
  depth: number;
  /** The owner (or one of the owner's bots) gave it: a lead bot may split it without asking. */
  own: boolean;
  /** Where the task's board is: a subtask goes on the same board. */
  workspaceId: string;
  projectId: string | null;
}
export interface RunOptions { work?: WorkTrigger }
export interface Run { work?: { taskId: string } }
/** Prompt 27: a dry run's proposed writes as one reviewable change set, kept on the run so a reload can still revert it. */
export interface Run { changeSet?: import("./change-set").RunChangeSet }
export interface Conversation {
  /** "Can take work": registered at the portal, so the owner's and teammates' tasks can be assigned to it. */
  botTakesWork?: boolean;
  /** Who sees it and may give it work while the org shares bots: `owner` (default), `team` or `org`. */
  botAcceptsFrom?: import("./work").AcceptsFrom;
  /**
   * The owner's rules for its work, one row per source (core/work.ts `WorkRules`, `resolveRules`): which start on their own,
   * wait for the owner's Start, or are never taken, and whose results wait for the owner. Set only by the person
   * (`checkRules`), never by an import, a template or a run.
   */
  botWorkRules?: import("./work").WorkRules;
  /** "May assign work": a lead bot, offered `task_assign` on the tasks it is given. */
  botMayAssign?: boolean;
  /** A task's chat of bot `workOf` (core/work.ts `workChat`): runs as that bot, with none of its owner's chat. */
  workOf?: string;
}

/** A registered bot, as `GET /orgs/{org}/bots/members` lists it. */
export interface BotMemberInfo { address: BotAddress; name: string; role?: string; acceptsFrom: import("./work").AcceptsFrom; colleagues?: import("./work").StartRule; mine: boolean; workspaceId?: string | null; owner?: { id: string; name: string } }

/** What `task_assign` needs, where this platform reaches the portal. */
export interface WorkAssignPort {
  /** The registered bots the owner sees in this org (theirs have `mine`). */
  members(): Promise<BotMemberInfo[]>;
  /** A subtask of `parentId` on the parent's board, assigned to `to`, created as the lead bot `as`. */
  /** A lead bot's subtask, written as the bot (`as`): no `via` with its name, which every board reader would see. */
  subtask(t: { parentId: string; workspaceId: string; projectId: string | null; to: BotAddress; as: BotAddress; title: string; notes: string }): Promise<{ id: string; title: string }>;
}
export interface AgentPlatform { work?: WorkAssignPort }

/** Prompt 35: what a run that went through a context review actually sent, left out, or why it did not start. */
export interface Run { consumedContext?: import("./context-review").ConsumedContext }
/** Customs (labs): what a run in a Room was given when it started, by where each thing is kept (core/customs-carried.ts). Counts only. */
export interface Run { carrying?: import("./customs-carried").Carrying }

/** Changes a finished run tried and that did not happen (`Send mail (denied)`), so its reply cannot pass them off as done. */
export interface Run { unresolved?: string[] }

/** Labs (Live board): how much an agent that Mini starts was told of the board in this chat (core/liveboard/words.ts), so that it is told once. */
export interface Conversation { boardTold?: "may" | "on" }
/** Labs (Live board): what the person set for this chat on its board: percent of the window to compact at, and helpers at once. */
export interface Conversation { tune?: { compactAt?: number; atOnce?: number; /** In use after the last compaction at the mark. */ floor?: number; /** Lines the person wrote into what is kept: they come through every compaction. */ own?: string[]; /** Stop points that nobody has let it past yet. */ gates?: import("./liveboard/gates").StopPoint[]; /** USD that one task may cost before it asks. */ spendAt?: number } }
/** Labs (Live board): the board that the chat's first run starts from: another way from an earlier moment of another chat. */
export interface Conversation { boardSeed?: import("./liveboard/moments").BoardSeed }
/** Labs (Live board): how full the run's window is, what its last compaction kept, and the helpers on its board (core/liveboard/tune.ts). */
export interface Run { tune?: import("./liveboard/tune").RunTune }
/** Labs (Live board): the board this run draws on and the edits people made there (core/liveboard/). Absent: no board. */
export interface Run { liveBoard?: import("./liveboard/types").LiveBoardState }
export interface RunOptions {
  /** Labs (off by default, app setting `labsLiveBoard`): draw the run's thinking on a Canvas board. Absent: the feature is off. */
  liveBoard?: import("./liveboard/types").LiveBoardOptions;
  /** Set for a sub-agent by the run that started it: the person's stop points and spending limit hold for it too. */
  atStopPoint?: (risk: string, title: string, call: { key: string; input: unknown }) => Promise<string | undefined>;
  withinSpend?: () => Promise<boolean>;
}

/**
 * A bot's earlier chat, filed by "Start fresh" (`AgentStore.startBotFresh`): what its list shows. A filed chat is
 * read-only, is stored under the bot's id beside its record (never in it), and is deleted with the bot.
 */
export interface BotPastChatSummary {
  id: string;
  /** The first thing the person wrote, cut short; empty when the chat had no message of theirs. */
  title: string;
  filedAt: number;
  /** When its first and last items were written. */
  startedAt: number;
  endedAt: number;
  /** The person's messages and the bot's turns on the thread that was open. */
  messages: number;
  runs: number;
}

/** A filed chat in full: the thread, its kept branches (their items only), and the checkpoints whose file copies it now holds. */
export interface BotPastChat extends BotPastChatSummary {
  items: ConvItem[];
  branches?: { id: string; label: string; items: ConvItem[] }[];
  checkpoints?: RunCheckpoint[];
}

/**
 * Why a bot was not started fresh: it has a run that is going, waiting or interrupted (`running`), messages saved to send
 * (`unsent`), work queued for it (`queued`), a deletion begun (`deleting`), as many past chats as it may keep (`full`),
 * or nothing in its chat (`empty`).
 */
export type StartFreshRefusal = "not_found" | "not_a_bot" | "empty" | "running" | "unsent" | "queued" | "deleting" | "full";
export type StartFreshResult = { ok: true; past: BotPastChatSummary; conversation: Conversation } | { ok: false; reason: StartFreshRefusal };

// ---------------------------------------------------------------- Labs: Stain (core/stain.ts)

/**
 * What else goes with an `actions.invoke`: a stained call's `stain`, in the shape the host accepts (TRUST-HOST.md Part 2),
 * and the call's retry key (core/invoke-key.ts), with which the host never runs a side-effecting action twice.
 */
export interface Step {
  /** Of a `change_together` step: its list (core/together.ts). */
  together?: import("./together").Together;
  /** What this step changed was put back with the rest of its group: it is not there to undo again. */
  takenBack?: true;
}
export interface AgentPlatform {
  /**
   * List several changes and, when the mode would ask about any of them, raise the one request for all (`actions.invoke/together`,
   * CONTRACT § 4.3). `itself`: that one still asks when it is made. Rejects with code `not_found` when the host has no such op.
   */
  changeTogether?(task: string, o: { mode: Mode; changes: { action: string; input: unknown; stays?: true }[] }, context?: RunContext): Promise<{ request?: string; expiresAt?: number; changes: { asks: "no" | "list" | "itself" }[] }>;
}

export interface InvokeExtra {
  stain?: TrustStain;
  idempotencyKey?: string;
  /** Tables (core/tableAsks.ts): this call is for the person's own message. Only the loop says so; the platform tells Tables. */
  askedByPerson?: true;
  /** The person is in this chat and can answer: for an action that asks before every run (`asks: "every-time"`, CONTRACT § 4.2). */
  attended?: boolean;
  /** A hook or a rule wants the person's yes for this very call: the host asks even where they allowed the action for good. */
  mustAsk?: true;
  /** The call would show others something private the task read (core/private-facts.ts): the host asks, and its card says what and to whom. */
  private?: import("./private-facts").PrivateNote;
  /** Mini's own read of what this call is about to replace, not one the model asked for (core/shared-work.ts). Never sent to the host. */
  beforeWrite?: true;
}

export interface RunOptions {
  /** What keeps helpers that work at once out of each other's way; made for the run a person started, handed down to its helpers. */
  sharedWork?: import("./shared-work").SharedWork;
  /** Labs (off by default, app setting `labsStain`): text read from web pages keeps its site, and a call that would send it says so. */
  labsStain?: boolean;
  /**
   * A bot looking around by itself (core/bot-look-run.ts): it is offered `bring_update`, whose every check is `bring`'s, and it
   * keeps its work to itself (no hand-off, no helper). `level` says whether it may bring something ready made.
   */
  look?: { level: import("./bot-looks").LookLevel; bring: (input: unknown, runId: string) => Promise<import("./bot-updates").Added> };
  /** Labs (off by default, app setting `labsWakeLater`): a bot run gets the tools to set its own next run (core/bot-wakes.ts). */
  labsWakeLater?: boolean;
  /** Called after a bot run set or cancelled a wake-up, so Mini's host scheduler takes the change. */
  onBotWakesChanged?: () => Promise<void>;
  /**
   * Labs (Stain, round one hundred and fifty-five): called, with the run's workspace, once a value from a web page or a new
   * note or file for one that the run (or its sub-agents) keeps (core/stain-carry.ts `CarryBook.onKept`) was written to the
   * Agent's own storage, so the view's memory sheet reads its list again. In-process only; never with the lab off.
   */
  onStainKept?: (workspace: string) => void;
  /**
   * Labs (Crew, off by default): how many sub-agents of one `delegate_parallel` call run at once, 1 to 4, counting the
   * ones that take turns. Absent: the loop's own limit. It can only make a fan-out narrower, never wider.
   */
  fanoutConcurrency?: number;
}
export interface Step {
  /** Labs (Stain): this call would send text read from a web page out of Mini. Set before the call; the host's request for it is `request`. */
  stain?: import("./stain").StainFlag;
}

// ---------------------------------------------------------------- Labs: Customs, the wall (core/memory/customs.ts)

export interface Step {
  /**
   * Labs (Customs): this read reached for a note kept in another Room. The run was given the customs note instead of the
   * content; the UI shows a "Customs" chip whose press (the person's only) brings that one note into the run's Room.
   * With `kind: "results"`, this chat holds tool results read in another Room, which the run did not see
   * (core/customs-results.ts); the press lets them into the run's Room.
   */
  customs?: import("./memory/customs").CustomsStop;
}

// ---------------------------------------------------------------- Labs: generative UI (core/surface.ts)

export interface RunOptions {
  /** Labs (off by default, app setting `labsGenUi`): offer `show_ui` to a run a person started in a view. */
  labsGenUi?: boolean;
  /** Labs (off by default, app setting `labsLiveUi`): what `show_ui` shows is drawn while the model writes it (core/surface-draft.ts). */
  labsLiveUi?: boolean;
}
export interface Step {
  /** For a surface step: what `show_ui` showed and, once the person acted, what they did. */
  surface?: import("./surface").SurfaceShown;
}
export interface AgentPlatform {
  /**
   * Labs (generative UI): wait for what the person does with a surface the view is showing. Rejects when `signal`
   * aborts. Headless platforms omit it: nobody is there to look, so `show_ui` is not offered.
   */
  surfaceAction?(surfaceId: string, signal?: AbortSignal): Promise<import("./surface").SurfaceOutcome>;
  /**
   * Labs (Projects): the names of the person's projects, or of what is in the one named `project`; null when Mini's window does not
   * answer. `offered` says whether there is something to look up. Headless platforms omit it.
   */
  projectNames?: {
    offered(): boolean;
    look(project?: string, signal?: AbortSignal, workspace?: string): Promise<import("@mini/types/projectNames").NamesAnswer | null>;
    /** May this chat ask that project. `allow` only once the person pressed Allow on the card in this run. */
    pair?(o: { chat: string; project: string; workspace?: string; allow?: true }, signal?: AbortSignal): Promise<import("@mini/types/projectNames").PairAnswer | null>;
  };
  /**
   * The chats the person's team shared, as they can read them where the window is now. `offered` says whether there is a team.
   * Headless platforms omit it: a shared room belongs to an open window.
   */
  teamChats?: {
    offered(): boolean;
    /** `from` is the run that asks: its chat, and the place it runs in, which must be where the window is. */
    look(ask: import("./team/look").LookAsk, from: { chat: string; scope: { workspace?: string | undefined; project?: string | undefined }; signal?: AbortSignal }): Promise<import("./team/look").Look>;
  };
}

// ---------------------------------------------------------------- Labs: Compare sources (core/compare.ts)

export interface RunOptions {
  /** Labs (off by default, app setting `labsCompare`): answer "Compare these 3 sources." with a table whose quotes are checked. */
  labsCompare?: boolean;
}
export interface Run {
  /** What a running comparison was asked; taken off when the run ends. */
  comparing?: import("./compare").CompareAsk;
  /** The answer is about sources gathered in a note or on a board: where, so it can go back there (askSet.ts). */
  askedIn?: AskedIn;
  /** The finished table, every quote already looked for in its source on this device. */
  comparison?: import("./compare").Comparison;
}

/** What was said in a chat the person brought in from another assistant (core/brought.ts). It is never part of `items`. */
export interface Conversation { brought?: import("./brought").BroughtChat }

/** When the person deleted what this run's steps read, wrote and sent (`AgentStore.clearRunRecord`). Its answer, time and cost stay. */
export interface Run { cleared?: number }
