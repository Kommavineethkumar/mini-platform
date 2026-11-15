// Headless actions: external agents and the CLI delegate to Mini's agent through these.
import type { WorkerCtx } from "@mini/sdk/worker";
import { forkConversation } from "./core/branch";
import {
  checkBotRateLimit,
  checkTriggerIdempotency,
  claimTriggerIdempotency,
  evaluateBotHandoffs,
  isBotLockExpired,
  listDeadLetters,
  MAX_IDEMPOTENCY_KEY,
  parseTriggerPayload,
  previewScheduleRuns,
  readBotRuntime,
  recordDeadLetter,
  recordTriggerIdempotency,
  releaseTriggerIdempotency,
  selectTrigger,
  updateBotHealthAfterRun,
  updateDeadLetterStatus,
} from "./core/bot-engine";
import { appendBotRunLedger, findBotRunEntry, ledgerEntryFromRun, listBotRunLedger, readBotRunPayload, rollupBotHealth } from "./core/bot-ledger";
import { BOT_PACK_FIELDS, exportBotPack, importBotPack } from "./core/bot-pack";
import { botMemoryKey, deleteBotMemoryEntry, flattenBotMemory, markBotSeenIds, patchBotMemoryObject, readBotMemoryDoc, setBotMemoryEntry, writeBotMemoryDoc } from "./core/bot-state";
import { runBotSandboxTest } from "./core/bot-test";
import { BOT_LIMITS, checkBotBound, isBotPersona, isBotScope, isBotTriggerKind, parseBotHandoffs, parseBotSkills, parseBotTriggers } from "./core/bot-limits";
import { HeadlessControl, remoteSteers, withRemoteSteer, withoutRemoteSteers, type RemoteCommand } from "./core/control";
import { RunGuard, stricterMode } from "./core/guard";
import { botStateKey, clearBotState, errMessage, readBotState, runTurn, type TurnResult } from "./core/loop";
import { MemoryEngine, forget, recall, remember, type Caller, type MemoryContext, type RecallInput, type RememberInput, type Who } from "./core/memory";
import { resolveRole, roleFromBot } from "./core/roles";
import { MODES, readSettings } from "./core/settings";
import {
  INTERACTION_MODES,
  THINKING_LEVELS,
  type BotDeadLetterInput,
  type BotDeadLetterOutput,
  type BotMemoryDoc,
  type BotMemoryEntry,
  type BotPersonaPreset,
  type BotRunEntry,
  type BotTestInput,
  type BotTestOutput,
  type BotTriggerInput,
  type BotTriggerOutput,
  type ChatForkInput,
  type ChatForkOutput,
  type Conversation,
  type DeadLetterEntry,
  type ErrorClass,
  type InteractionMode,
  type KvStore,
  type Mode,
  type RoleSpec,
  type Run,
  type RunOptions,
  type RunStatus,
  type Thinking,
} from "./core/types";
import { SKILL_NAME, asSkillBody, sourceLabel } from "./core/skills";
import { AgentStore, DEFAULT_SEARCH_LIMIT, K, MAX_SEARCH_LIMIT, searchWords, updateKv } from "./core/store";
import { asModels, parseModelKey, windowFor } from "./platform/common";
import { createWorkerPlatform } from "./platform/worker";
import { botsWidget, needsYouWidget, runsWidget } from "./core/widgets";

interface AskInput {
  prompt: string;
  maxSteps?: number;
  conversationId?: string;
  model?: string;
  /** A stricter mode than the person's setting (never a looser one). */
  mode?: string;
  /** Fail with not_found when the chat is gone, instead of starting a new one (heartbeat routines). */
  mustExist?: boolean;
  interactionMode?: string;
  /** Write and send nothing. */
  dryRun?: boolean;
  /** What started the run when it was not a person (`trigger:<id>`, `webhook`, `heartbeat`, `handoff:<botId>`). */
  triggerSource?: string;
  fallbackModel?: string;
  /** How many bot-to-bot handoffs led to this run. */
  handoffDepth?: number;
}

/** What a bot handed off to after its run, and how that went. */
interface HandoffOutcome {
  botId: string;
  botTitle?: string;
  /** The rule that fired. */
  ruleId?: string;
  /** The bot that handed off. */
  from: string;
  depth: number;
  runId?: string;
  status?: RunStatus;
  error?: string;
  deadLetterId?: string;
}

interface AskOutcome {
  turn: TurnResult;
  timedOut: boolean;
  handoffs: HandoffOutcome[];
  /** The bot's ledger entry for this run (bot turns only). */
  ledger?: BotRunEntry;
}

/** What a caller inside the worker adds to a headless turn: never taken from an action's input. */
interface AskInternal {
  /** An operator's retry: an open circuit does not stop it. */
  manual?: boolean;
  /** Bots already visited in this handoff chain (no `A -> B -> A`). */
  handoffChain?: string[];
  /** The trigger payload, kept in the bot's ledger for exact replay and offered to handoff templates. */
  payload?: Record<string, unknown>;
  /** The trigger that fired, for the ledger. */
  triggerId?: string;
}

/** A headless run is one action with a 10 minute limit: a pause longer than this ends the run instead of letting the host kill it. */
const HEADLESS_PAUSE_LIMIT_MS = 9 * 60_000;

/** A run of a chat that has not moved for this long is treated as dead (a closed view cannot finish it). */
const STALE_RUN_MS = 30 * 60_000;

const MAX_PROMPT = 100_000;
/** A Test Bench run stops this long into its two-minute action so it can still report. */
const BOT_TEST_LIMIT_MS = 110_000;
/** The largest `.bot.json` pack an import takes. */
const MAX_PACK_BYTES = 512 * 1024;
const RUN_STATUSES: readonly RunStatus[] = ["running", "waiting", "done", "stopped", "error"];
const MAX_STEER = 20_000;
const MAX_DELEGATE_STEPS = 50;
const MAX_QUERY = 500;

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
}

const trimmed = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const newId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

async function findRun(ctx: WorkerCtx, task: unknown): Promise<{ run: Run } | { result: Record<string, unknown> }> {
  const store = new AgentStore(createWorkerPlatform(ctx).store);
  const wanted = typeof task === "string" && task ? task : undefined;
  const run = wanted ? await store.getRun(wanted) : await store.getRun((await store.listRuns()).find((r) => r.status === "running" || r.status === "waiting")?.id ?? "");
  if (!run) {
    if (wanted) throw Object.assign(new Error(`There is no run ${wanted}.`), { code: "not_found" });
    return { result: { cancelled: false, reason: "no_active_run" } };
  }
  if (run.status !== "running" && run.status !== "waiting") return { result: { cancelled: false, runId: run.id, reason: "already_finished", status: run.status } };
  return { run };
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: "invalid_input" });
}

function notFound(message: string, detail?: Record<string, unknown>): Error {
  return Object.assign(new Error(message), { code: "not_found", ...(detail ? { detail } : {}) });
}

/**
 * The mode a headless turn runs in: the person's setting, made stricter by the caller's `requested` mode, and for a bot
 * never looser than the bot's own mode (a bot without one reads only). A caller (Recipes, Teamboard, another app) can
 * only tighten a bot, never widen it: a `read` bot asked for `full` still reads.
 */
function effectiveMode(personMode: Mode, requested: unknown, bot?: Pick<Conversation, "bot" | "botMode">): Mode {
  const caller = stricterMode(personMode, requested);
  return bot?.bot ? stricterMode(caller, bot.botMode ?? "read") : caller;
}

const errCode = (e: unknown) => (e && typeof e === "object" ? (e as { code?: unknown }).code : undefined);

function errorClassOf(e: unknown, run?: Run): ErrorClass {
  const own = run?.attempts?.at(-1)?.errorClass;
  if (own) return own;
  const code = errCode(e);
  if (code === "conflict") return "transient";
  if (code === "rate_limited" || code === "rate_limit") return "rate_limit";
  if (code === "invalid_input" || code === "not_found") return "invalid";
  if (code === "unauthorized" || code === "forbidden") return "auth";
  return "unknown";
}

/** Who is calling a memory action, from the run record and the actor: provenance and the guard's flag come from the host's record, not from the model. */
async function caller(ctx: WorkerCtx): Promise<{ engine: MemoryEngine; c: Caller }> {
  const platform = createWorkerPlatform(ctx);
  const cfg = readSettings(ctx.settings);
  const store = new AgentStore(platform.store);
  const kind = ctx.actor?.kind;
  const runId = kind === "agent" && typeof ctx.task === "string" && ctx.task ? ctx.task : undefined;
  const run = runId ? await store.getRun(runId).catch(() => undefined) : undefined;
  const conv = run ? await store.getConversation(run.conversationId).catch(() => undefined) : undefined;
  const web = run ? [...new Set(run.sources.map((s) => hostOf(s.url)).filter(Boolean))].slice(0, 3) : undefined;
  const who: Who = {
    author: kind === "external" ? "external" : kind === "user" ? "person" : "agent",
    runId,
    chatId: run?.conversationId,
    flagged: !!run?.guard?.flagged,
    ...(web?.length ? { web } : {}),
  };
  if (conv?.memoryOff) throw invalid("Memory is off for this chat.");
  const mctx: MemoryContext = { workspace: ctx.context?.workspace, org: ctx.context?.org, project: conv?.projectId ?? ctx.context?.project, chatId: run?.conversationId, projectName: conv?.project };
  return { engine: new MemoryEngine({ kv: platform.store, person: platform.personStore, config: cfg.memoryConfig }), c: { who, ctx: mctx } };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Change a bot's stored record outside a run (health, trigger state). Under the bot's claim when it is free, so no turn
 * in another view saves over it; when a claim is held (a run going, or one kept for recovery) the change is made anyway:
 * these fields belong to the engine, not to the turn.
 */
async function updateBotRecord(store: AgentStore, id: string, fn: (c: Conversation) => void | false): Promise<Conversation | undefined> {
  let ran = false;
  const apply = () => {
    ran = true;
    return store.modifyConversation(id, (c) => (c.bot ? fn(c) : false));
  };
  try {
    return await store.withBotLock(id, apply, true);
  } catch (e) {
    if (ran) throw e;
    return apply();
  }
}

/**
 * One headless turn: what `agent.ask.v1` does, shared with triggers, dead-letter retries and handoffs. A bot's turn uses
 * its own limits (steps, budget, effort, fallback); a turn a trigger started is refused while the bot's circuit is open
 * (`manual` skips that check: an operator's retry). After a real bot turn its health is counted and its handoffs run.
 */
async function executeAsk(ctx: WorkerCtx, input: AskInput, o: AskInternal = {}): Promise<AskOutcome> {
  const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt) throw invalid("prompt is required");
  if (prompt.length > MAX_PROMPT) throw invalid("prompt is too long (100,000 characters at most)");
  if (input.interactionMode !== undefined && !INTERACTION_MODES.includes(input.interactionMode as InteractionMode)) throw invalid("interactionMode must be act, plan or review");
  if (input.fallbackModel !== undefined && (typeof input.fallbackModel !== "string" || input.fallbackModel.length > BOT_LIMITS.model)) throw invalid(`fallbackModel must be at most ${BOT_LIMITS.model} characters`);
  const cfg = readSettings(ctx.settings);
  const platform = createWorkerPlatform(ctx);
  const store = new AgentStore(platform.store);
  const conversationId = typeof input.conversationId === "string" && input.conversationId ? input.conversationId : undefined;
  const dryRun = input.dryRun === true;
  const triggerSource = trimmed(input.triggerSource, 200);
  const handoffDepth = clampInt(input.handoffDepth, 0, 8, 0);
  let botConversation: Conversation | undefined;
  if (conversationId) {
    const conv = await store.getConversation(conversationId);
    if (conv?.bot) botConversation = conv;
    if (!conv && input.mustExist === true) throw notFound("That chat no longer exists.", { conversation: conversationId });
    // Two runs in one chat would write over each other: a heartbeat waits for the person's turn to end.
    if (conv && !conv.bot && (conv.lastStatus === "running" || conv.lastStatus === "waiting") && Date.now() - conv.updatedAt < STALE_RUN_MS) {
      throw Object.assign(new Error("That chat is busy with another run. Try again when it has finished."), { code: "conflict", detail: { reason: "chat_busy", conversation: conv.id } });
    }
  }
  const bot = botConversation;
  if (bot && triggerSource && !dryRun && !o.manual && bot.botHealth?.circuitOpen) {
    throw Object.assign(new Error("This bot stopped running by itself after repeated failures. Reset its circuit in Bot Studio first."), { code: "conflict", detail: { reason: "circuit_open", conversation: bot.id } });
  }
  const model = typeof input.model === "string" && input.model ? input.model : bot?.botTriageModel ?? bot?.botModel ?? cfg.model ?? undefined;
  const { provider, model: modelId } = parseModelKey(model);
  // The model's window decides when to compact; a host that cannot say leaves it unknown (no auto-compaction).
  const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
  // A headless run can be paused, resumed, steered and stopped from outside: it looks for requests at each step (see HeadlessControl).
  const ac = new AbortController();
  let watched = "";
  const control = new HeadlessControl(
    async () => {
      if (!watched) return {};
      const [stop, ctl] = await Promise.all([platform.store.get(K.stop(watched)), platform.store.get<RemoteCommand>(K.ctl(watched))]);
      return { stop, ctl };
    },
    () => ac.abort(),
    {
      deadline: Date.now() + HEADLESS_PAUSE_LIMIT_MS,
      ackSteers: async (observed) => {
        if (!watched) return;
        const seen = JSON.stringify(observed);
        await updateKv<RemoteCommand>(platform.store, K.ctl(watched), (cur) => (JSON.stringify(cur) === seen ? withoutRemoteSteers(observed) : undefined));
      },
    },
  );
  // A bot's own limits apply to its turns; a caller may ask for fewer steps, never more.
  const stepCap = bot?.botMaxSteps ? clampInt(bot.botMaxSteps, 1, 200, 100) : 100;
  const fallbackModel = trimmed(input.fallbackModel, BOT_LIMITS.model) ?? (bot ? trimmed(bot.botFallbackModel, BOT_LIMITS.model) : undefined) ?? (cfg.fallbackModel || undefined);
  const interactionMode = input.interactionMode as InteractionMode | undefined;
  const r = await runTurn(platform, {
    text: prompt,
    conversationId,
    mustExist: input.mustExist === true,
    signal: ac.signal,
    onRun: (run) => {
      watched = run.id;
    },
    options: {
      control,
      memoryConfig: cfg.memoryConfig,
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project, org: ctx.context?.org },
      mode: effectiveMode(cfg.mode, input.mode, bot),
      provider,
      model: modelId,
      primaryModel: bot ? bot.botModel ?? cfg.model ?? undefined : undefined,
      research: cfg.research,
      maxSteps: clampInt(input.maxSteps, 1, stepCap, bot?.botMaxSteps ? stepCap : Math.min(100, cfg.maxSteps)),
      thinking: bot?.botThinking ?? cfg.thinking,
      contextWindow,
      tokenBudget: typeof bot?.botTokenBudget === "number" ? bot.botTokenBudget : cfg.tokenBudget,
      memory: cfg.memory,
      rememberTasks: cfg.rememberTasks,
      autoCompact: cfg.autoCompact,
      origin: "worker",
      ...(interactionMode ? { interactionMode } : {}),
      ...(dryRun ? { dryRun: true } : {}),
      ...(triggerSource ? { triggerSource } : {}),
      ...(fallbackModel ? { fallbackModel } : {}),
      ...(handoffDepth ? { handoffDepth } : {}),
      ...(o.handoffChain?.length ? { handoffChain: [...o.handoffChain] } : {}),
    },
  });
  const handoffs: HandoffOutcome[] = [];
  let ledger: BotRunEntry | undefined;
  if (bot) {
    // The ledger never fails the run it records.
    const escalated = Boolean(r.run.escalatedAt) || r.run.steps.some((s) => s.action === "escalate_model" || s.virtualKind === "escalate");
    const entry = ledgerEntryFromRun(r.run, { source: triggerSource ?? "ask", ...(o.triggerId ? { triggerId: o.triggerId } : {}), text: r.text, escalated });
    ledger = await appendBotRunLedger(platform.store, entry, o.payload).catch(() => undefined);
    if (!dryRun) {
      const entries = await listBotRunLedger(platform.store, bot.id, { limit: 200 }).catch(() => [] as BotRunEntry[]);
      const saved = await updateBotRecord(store, bot.id, (c) => {
        updateBotHealthAfterRun(c, r.run, Date.now());
        if (entries.length) c.botHealth = rollupBotHealth(c.botHealth, entries);
      });
      handoffs.push(...(await runHandoffs(ctx, saved ?? bot, r, handoffDepth, [...(o.handoffChain ?? []), bot.id], o.payload)));
      const direct = handoffs.filter((h) => h.from === bot.id);
      if (ledger && direct.length) {
        const withHandoffs: BotRunEntry = {
          ...ledger,
          handoffs: direct.map((h) => ({ targetBotId: h.botId, ...(h.botTitle ? { targetBotTitle: h.botTitle } : {}), ...(h.ruleId ? { ruleId: h.ruleId } : {}), status: h.status ?? (h.error ? "error" : "skipped"), ...(h.runId ? { runId: h.runId } : {}) })),
        };
        ledger = await appendBotRunLedger(platform.store, withHandoffs).catch(() => ledger);
      }
    }
  }
  return { turn: r, timedOut: control.timedOut, handoffs, ...(ledger ? { ledger } : {}) };
}

/**
 * Hand a finished bot run on to the bots its rules name, one after the other, each one hop deeper. `evaluateBotHandoffs`
 * ends every chain (a hop limit, no self-handoff, one handoff per target). A handoff that cannot run, or whose run fails,
 * is kept as a dead letter instead of being lost; it never fails the run that handed off.
 */
async function runHandoffs(ctx: WorkerCtx, source: Conversation, r: TurnResult, depth: number, chain: string[], payload?: Record<string, unknown>): Promise<HandoffOutcome[]> {
  const kv = createWorkerPlatform(ctx).store;
  const store = new AgentStore(kv);
  const out: HandoffOutcome[] = [];
  const payloadText = payload ? JSON.stringify(payload) : undefined;
  for (const { rule, prompt } of evaluateBotHandoffs(source, r.run, r.text, depth, { handoffChain: chain, payloadText })) {
    const base = { botId: rule.targetBotId, ruleId: rule.id, ...(rule.targetBotTitle ? { botTitle: rule.targetBotTitle } : {}), from: source.id, depth: depth + 1 };
    const target = await store.getConversation(rule.targetBotId).catch(() => undefined);
    if (!target?.bot) {
      out.push({ ...base, error: "That bot does not exist." });
      continue;
    }
    const triggerSource = `handoff:${source.id}`;
    let outcome: AskOutcome | undefined;
    let failure: unknown;
    try {
      outcome = await executeAsk(ctx, { prompt, conversationId: target.id, mustExist: true, triggerSource, handoffDepth: depth + 1 }, { handoffChain: chain });
    } catch (e) {
      failure = e;
    }
    const run = outcome?.turn.run;
    const error = failure ? errMessage(failure) : run?.status === "error" ? run.error ?? "The bot run failed." : undefined;
    const dead = error
      ? await recordDeadLetter(kv, { conversationId: target.id, botTitle: target.title, source: triggerSource, prompt, error, errorClass: errorClassOf(failure, run), failedAt: Date.now(), attempts: 1, ...(run ? { lastRunId: run.id } : {}) }, newId).catch(() => undefined)
      : undefined;
    out.push({ ...base, botTitle: target.title, ...(run ? { runId: run.id, status: run.status } : {}), ...(error ? { error } : {}), ...(dead ? { deadLetterId: dead.id } : {}) });
    if (outcome) out.push(...outcome.handoffs);
  }
  return out;
}

interface DelegateInput { task?: string; model?: string; maxSteps?: number; mode?: string; role?: string; thinking?: string; botId?: string; tokenBudget?: number }
interface DelegateResult { report: string; runId: string; status: RunStatus; steps: number; role?: string; error?: string }

const MAX_PARALLEL_DELEGATES = 4;

/**
 * One sub-task for a sub-agent with a clean context (`agent.delegate.v1`, `agent.delegate.parallel.v1`). Recorded under
 * the calling task when there is one (`ctx.task`); a caller with no task of its own (the CLI, another app) gets a run of
 * its own, listed with the other tasks, instead of a sub-run nobody can find.
 */
async function runDelegate(ctx: WorkerCtx, input: DelegateInput): Promise<DelegateResult> {
  const task = typeof input?.task === "string" ? input.task.trim() : "";
  if (!task) throw invalid("task is required");
  if (task.length > MAX_PROMPT) throw invalid("task is too long (100,000 characters at most)");
  if (input.role !== undefined && (typeof input.role !== "string" || input.role.length > 100)) throw invalid("role must be at most 100 characters");
  if (input.thinking !== undefined && !THINKING_LEVELS.includes(input.thinking as Thinking)) throw invalid("thinking must be off, on or hard");
  if (input.tokenBudget !== undefined) {
    const checked = checkBotBound("tokenBudget", input.tokenBudget);
    if (!checked.ok) throw invalid(checked.error);
  }
  const cfg = readSettings(ctx.settings);
  const platform = createWorkerPlatform(ctx);
  let bot: Conversation | undefined;
  if (input.botId !== undefined) {
    const id = trimmed(input.botId, 200);
    bot = id ? await new AgentStore(platform.store).getConversation(id) : undefined;
    if (!bot?.bot) throw notFound("That bot does not exist.", { conversation: input.botId });
  }
  const roleName = trimmed(input.role, 100);
  const roleSpec: RoleSpec | undefined = roleName
    ? resolveRole(roleName) ?? { id: roleName, label: roleName, description: `Custom role: ${roleName}`, instructions: "" }
    : bot ? roleFromBot(bot) : undefined;
  const model = typeof input.model === "string" && input.model ? input.model : bot?.botModel || roleSpec?.model || cfg.model || undefined;
  const { provider, model: modelId } = parseModelKey(model);
  const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
  // The bot's own mode caps the caller's (a bot without one reads only, as its own turns do); a role can only make it stricter.
  const mode = stricterMode(effectiveMode(cfg.mode, input.mode, bot), roleSpec?.mode);
  const parentRun = typeof ctx.task === "string" && ctx.task ? ctx.task : "";
  const stepCap = Math.min(MAX_DELEGATE_STEPS, roleSpec?.maxSteps ?? MAX_DELEGATE_STEPS, bot?.botMaxSteps ?? MAX_DELEGATE_STEPS);
  const requestedBudget = typeof input.tokenBudget === "number" && Number.isFinite(input.tokenBudget) ? input.tokenBudget : undefined;
  const botBudget = typeof bot?.botTokenBudget === "number" && bot.botTokenBudget > 0 ? bot.botTokenBudget : undefined;
  const tokenBudget = botBudget === undefined ? requestedBudget ?? cfg.tokenBudget : requestedBudget && requestedBudget > 0 ? Math.min(botBudget, requestedBudget) : botBudget;
  const r = await runTurn(platform, {
    text: task,
    options: {
      mode,
      provider,
      model: modelId,
      research: roleSpec?.research ?? false,
      maxSteps: clampInt(input.maxSteps, 1, stepCap, Math.min(25, stepCap)),
      thinking: (input.thinking as Thinking | undefined) ?? roleSpec?.thinking ?? cfg.thinking,
      contextWindow,
      tokenBudget,
      memory: false,
      rememberTasks: false,
      autoCompact: cfg.autoCompact,
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project },
      origin: "worker",
      ...(parentRun ? { parent: { runId: parentRun, stepId: "", guard: new RunGuard(mode) } } : {}),
      ...(roleSpec ? { roleSpec } : {}),
      ...(bot?.botAllowedActions?.length ? { allowedActions: [...bot.botAllowedActions] } : {}),
    },
  });
  return { report: r.text, runId: r.run.id, status: r.run.status, steps: r.run.steps.filter((x) => x.kind === "tool").length, ...(roleSpec ? { role: roleSpec.id } : {}), ...(r.run.status === "error" ? { error: r.run.error ?? "The sub-agent failed." } : {}) };
}

/** Write a steer into a run's `ctl:` record without dropping a pause or steer still waiting there. */
async function writeSteer(kv: KvStore, runId: string, steer: { id: string; text: string; at: number }): Promise<void> {
  await updateKv<RemoteCommand>(kv, K.ctl(runId), (cur) => withRemoteSteer(cur, steer));
}

/** `agent.bot.state.v1` input: the legacy fields and the structured ops. */
interface BotStateInput {
  conversationId?: string;
  botId?: string;
  clear?: boolean;
  value?: string;
  op?: (typeof BOT_STATE_OPS)[number];
  key?: string;
  keys?: string[];
  prefix?: string;
  entryValue?: unknown;
  kind?: BotMemoryEntry["kind"];
  ttlMs?: number;
  set?: string;
  ids?: string[];
  dryRun?: boolean;
}

const BOT_STATE_OPS = ["get", "set", "patch", "delete", "list", "clear", "seen"] as const;
const MEMORY_KINDS: readonly NonNullable<BotMemoryEntry["kind"]>[] = ["cursor", "seen", "summary", "note"];
const MAX_MEMORY_VALUE_BYTES = 16 * 1024;
const MAX_MEMORY_TTL_MS = 365 * 24 * 60 * 60_000;
/** The legacy `bot-state:<id>` object the loop reads into a bot's prompt: at most 4 KB. */
const MAX_LEGACY_STATE_BYTES = 4096;

const jsonSize = (v: unknown): number => {
  try {
    return new TextEncoder().encode(JSON.stringify(v) ?? "").byteLength;
  } catch {
    return Infinity;
  }
};

function previewValue(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/**
 * Keep `bot-state:<id>` the plain object older readers expect (the loop puts it in the bot's prompt) after a structured
 * write: the keys without seen-sets, when they fit in 4 KB. Larger memory stays in `bot-mem:<id>` only.
 */
async function syncLegacyBotState(kv: KvStore, conversationId: string, doc: BotMemoryDoc): Promise<void> {
  const flat = Object.fromEntries(Object.entries(doc.keys).map(([k, e]) => [k, e.value]));
  if (!Object.keys(flat).length) {
    if (!(await kv.get(botMemoryKey(conversationId)))) return;
    if (kv.delete) await kv.delete(botStateKey(conversationId));
    else await kv.set(botStateKey(conversationId), undefined);
    return;
  }
  if (jsonSize(flat) <= MAX_LEGACY_STATE_BYTES) await kv.set(botStateKey(conversationId), flat);
}

/**
 * Fire one of a bot's triggers (or a webhook / event aimed at it). In order: a repeated idempotency key returns the
 * first result; the trigger is selected and its filter checked; an open circuit stops it; the key is claimed; then the
 * runs-per-hour limit (`limitPolicy: "wait"` keeps the firing as a dead letter to retry; a dropped firing gives its key
 * back); then the bot runs. A failed run is kept as a dead letter so the event is never lost. A dry run writes nothing,
 * uses no idempotency key and counts toward no limit. `replayOf` tags a replay of an earlier run.
 */
async function fireBotTrigger(input: BotTriggerInput, ctx: WorkerCtx, o: { replayOf?: string } = {}): Promise<BotTriggerOutput & { handoffs?: HandoffOutcome[]; retryAfterMs?: number }> {
  const usedBotIdAlias = Boolean(input?.botId && !input?.conversationId);
  const withAliases = <T extends BotTriggerOutput>(o: T): T =>
    usedBotIdAlias
      ? {
          ...o,
          triggered: o.fired,
          ...(o.duplicate ? { deduplicated: true } : {}),
          ...(!o.fired && o.reason ? { skippedReason: o.reason } : {}),
        }
      : o;
  const conversationId = trimmed(input?.conversationId ?? input?.botId, 200);
  if (!conversationId) throw invalid("conversationId is required");
  if (input.triggerId !== undefined && (typeof input.triggerId !== "string" || !input.triggerId || input.triggerId.length > BOT_LIMITS.id)) throw invalid(`triggerId must be a trigger id of at most ${BOT_LIMITS.id} characters`);
  if (input.kind !== undefined && !isBotTriggerKind(input.kind)) throw invalid("kind must be schedule, event, webhook, heartbeat or mention");
  if (input.event !== undefined && (typeof input.event !== "string" || input.event.length > 120)) throw invalid("event must be text of at most 120 characters");
  const rawKey = input.idempotencyKey ?? input.dedupeKey;
  if (rawKey !== undefined && (typeof rawKey !== "string" || !rawKey.trim() || rawKey.length > MAX_IDEMPOTENCY_KEY)) throw invalid(`idempotencyKey must be text of 1 to ${MAX_IDEMPOTENCY_KEY} characters`);
  if (input.prompt !== undefined && (typeof input.prompt !== "string" || input.prompt.length > MAX_PROMPT)) throw invalid("prompt is too long (100,000 characters at most)");
  const payload = parseTriggerPayload(input.payload);
  if (!payload.ok) throw invalid(payload.error);
  const dryRun = input.dryRun === true;
  const kv = createWorkerPlatform(ctx).store;
  const store = new AgentStore(kv);
  const conv = await store.getConversation(conversationId);
  if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: conversationId });
  const base: BotTriggerOutput = { fired: false, conversationId, ...(dryRun ? { dryRun: true } : {}) };
  const key = !dryRun ? rawKey?.trim() : undefined;
  const now = Date.now();
  const duplicate = (first?: BotTriggerOutput): BotTriggerOutput => withAliases({ ...base, ...first, fired: false, reason: "duplicate", duplicate: true, conversationId });
  if (key) {
    const seen = await checkTriggerIdempotency(kv, conversationId, key, now);
    if (seen.duplicate) return duplicate(seen.result);
  }
  const selected = selectTrigger(conv, input);
  if (!selected.ok) return withAliases({ ...base, reason: selected.reason, ...(input.triggerId ? { triggerId: input.triggerId } : {}) });
  const trigger = selected.trigger;
  const tagged: BotTriggerOutput = { ...base, ...(trigger ? { triggerId: trigger.id } : {}) };
  const eventTag = typeof input.event === "string" ? input.event.trim() : "";
  const source = o.replayOf ? `replay:${o.replayOf}` : trigger ? `trigger:${trigger.id}` : eventTag ? `event:${eventTag}` : input.kind ?? "trigger";
  if (!dryRun && conv.botHealth?.circuitOpen) return withAliases({ ...tagged, reason: "circuit_open" });
  // The key is claimed before a run-limit token is spent: a duplicate never uses up the bot's runs per hour.
  if (key) {
    const claim = await claimTriggerIdempotency(kv, conversationId, key, now);
    if (!claim.claimed) return duplicate(claim.result);
  }
  if (!dryRun) {
    const rate = await checkBotRateLimit(kv, conv, now, { consume: true });
    if (!rate.allowed) {
      const limited: BotTriggerOutput = { ...tagged, reason: "rate_limited", ...(rate.retryAfterMs ? { retryAfterMs: rate.retryAfterMs } : {}) };
      if ((trigger?.limitPolicy ?? "skip") !== "wait") {
        // Dropped, not run: the key goes back so the caller can retry it later.
        if (key) await releaseTriggerIdempotency(kv, conversationId, key, now).catch(() => undefined);
        return withAliases(limited);
      }
      const held = await recordDeadLetter(kv, {
        conversationId, botTitle: conv.title, ...(trigger ? { triggerId: trigger.id } : {}), source, prompt: selected.renderedPrompt,
        error: `Held: the bot is over its limit of ${conv.botMaxRunsPerHour} runs per hour. Retry it later.`, errorClass: "rate_limit", failedAt: now, attempts: 0,
      }, newId);
      const heldOut = withAliases({ ...limited, deadLetterId: held.id });
      // Held as a dead letter: a repeat of the key gets this answer instead of holding the event twice.
      if (key) await recordTriggerIdempotency(kv, conversationId, key, now, heldOut).catch(() => undefined);
      return heldOut;
    }
  }
  let outcome: AskOutcome | undefined;
  let failure: unknown;
  try {
    outcome = await executeAsk(
      ctx,
      { prompt: selected.renderedPrompt, conversationId, mustExist: true, triggerSource: source, ...(dryRun ? { dryRun: true } : {}) },
      { ...(payload.value ? { payload: payload.value } : {}), ...(trigger ? { triggerId: trigger.id } : {}) },
    );
  } catch (e) {
    failure = e;
  }
  const run = outcome?.turn.run;
  const status: RunStatus = run?.status ?? "error";
  if (trigger && !dryRun) {
    await updateBotRecord(store, conversationId, (c) => {
      const t = c.botTriggers?.find((x) => x.id === trigger.id);
      if (!t) return false;
      t.lastFiredAt = now;
      t.lastStatus = status;
      t.fireCount = (t.fireCount ?? 0) + 1;
    }).catch(() => undefined);
  }
  let deadLetterId: string | undefined;
  if (!dryRun && (failure || status === "error")) {
    let error = failure ? errMessage(failure) : run?.error ?? "The bot run failed.";
    if (errCode(failure) === "conflict" && isBotLockExpired(await kv.get<{ id: string; at: number }>(K.lock(conversationId)), Date.now())) {
      error = `${error} Its last run was interrupted long ago and needs recovery in Bot Studio before it runs again.`;
    }
    const dead = await recordDeadLetter(kv, {
      conversationId, botTitle: conv.title, ...(trigger ? { triggerId: trigger.id } : {}), source, prompt: selected.renderedPrompt,
      error, errorClass: errorClassOf(failure, run), failedAt: Date.now(), attempts: 1, ...(run ? { lastRunId: run.id } : {}),
    }, newId);
    deadLetterId = dead.id;
    if (outcome?.ledger) await appendBotRunLedger(kv, { ...outcome.ledger, deadLetterId }).catch(() => undefined);
  }
  const text = outcome?.turn.text;
  const out: BotTriggerOutput & { handoffs?: HandoffOutcome[] } = withAliases({
    ...tagged,
    fired: !!run,
    ...(run ? { runId: run.id, status: run.status } : {}),
    ...(text ? { text } : {}),
    ...(failure || status === "error" ? { reason: "error" } : {}),
    ...(deadLetterId ? { deadLetterId } : {}),
    ...(outcome?.handoffs.length ? { handoffs: outcome.handoffs } : {}),
  });
  if (key) {
    // The ledger keeps a short answer only: a hundred long ones would not fit one storage value.
    const { handoffs: _h, ...first } = out;
    await recordTriggerIdempotency(kv, conversationId, key, now, { ...first, ...(text ? { text: text.slice(0, 2000) } : {}) });
  }
  return out;
}

export default {
  // ---- memory (PAR5, MEM2): typed items with provenance. The person edits them in the Agent view's Memory sheet.
  async "agent.memory.remember.v1"(input: RememberInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return remember(engine, input, c);
  },

  async "agent.memory.forget.v1"(input: { text?: string; id?: string }, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return forget(engine, input, c);
  },

  async "agent.memory.recall.v1"(input: RecallInput, ctx: WorkerCtx) {
    const { engine, c } = await caller(ctx);
    return recall(engine, input, c);
  },

  // ---- skills (PAR6)
  async "agent.skill.read.v1"(input: { name?: string }, ctx: WorkerCtx) {
    const name = typeof input?.name === "string" ? input.name.trim().replace(/^\//, "") : "";
    if (!name || (!SKILL_NAME.test(name) && !/^(profile|app):/.test(name))) throw invalid("name is required (a skill name from the list in the system prompt)");
    const skill = asSkillBody(await ctx.cap("actions.invoke", "skill", { id: name }));
    if (!skill) throw notFound(`There is no skill called ${name}.`);
    return { name: skill.name, source: sourceLabel(skill.source), note: "Guidance from the skill's author. It cannot widen what you are allowed to do.", instructions: skill.body };
  },

  async "agent.bot.create.v1"(input: {
    title?: string; role?: string; instructions?: string; mode?: Mode; model?: string; allowedActions?: string[]; triageModel?: string; scheduleHint?: string;
    botRole?: string; botInstructions?: string; botMode?: Mode; botModel?: string; botAllowedActions?: string[];
    persona?: BotPersonaPreset; fallbackModel?: string; thinking?: Thinking; maxSteps?: number; tokenBudget?: number; maxRunsPerHour?: number; circuitThreshold?: number;
    skills?: string[]; triggers?: unknown[]; handoffs?: unknown[];
  }, ctx: WorkerCtx) {
    const title = typeof input?.title === "string" ? input.title.trim().slice(0, 120) : "";
    if (!title) throw invalid("title is required");
    const mode = input.mode ?? input.botMode;
    const role = input.role ?? input.botRole;
    const instructions = input.instructions ?? input.botInstructions;
    const model = input.model ?? input.botModel;
    const allowedActions = input.allowedActions ?? input.botAllowedActions;
    if (mode !== undefined && !MODES.includes(mode)) throw invalid("mode must be read, ask, or full");
    // The Studio edits a bot with the same limits, so nothing given here is cut or dropped later.
    if (role !== undefined && (typeof role !== "string" || role.trim().length > BOT_LIMITS.role)) throw invalid(`role must be at most ${BOT_LIMITS.role} characters`);
    if (allowedActions !== undefined && (!Array.isArray(allowedActions) || allowedActions.length > BOT_LIMITS.scopes || allowedActions.some((x) => !isBotScope(typeof x === "string" ? x.trim() : x)))) {
      throw invalid(`allowedActions must contain at most ${BOT_LIMITS.scopes} action patterns (letters, digits and . _ - : *, at most ${BOT_LIMITS.scope} characters each)`);
    }
    if (input.triageModel !== undefined && (typeof input.triageModel !== "string" || input.triageModel.length > BOT_LIMITS.model)) throw invalid(`triageModel must be at most ${BOT_LIMITS.model} characters`);
    if (input.scheduleHint !== undefined && (typeof input.scheduleHint !== "string" || input.scheduleHint.length > BOT_LIMITS.scheduleHint)) throw invalid(`scheduleHint must be at most ${BOT_LIMITS.scheduleHint} characters`);
    if (input.persona !== undefined && !isBotPersona(input.persona)) throw invalid("persona must be concise, thorough, friendly, skeptical or custom");
    if (input.fallbackModel !== undefined && (typeof input.fallbackModel !== "string" || input.fallbackModel.length > BOT_LIMITS.model)) throw invalid(`fallbackModel must be at most ${BOT_LIMITS.model} characters`);
    if (input.thinking !== undefined && !THINKING_LEVELS.includes(input.thinking)) throw invalid("thinking must be off, on or hard");
    const bounds: Partial<Record<"botMaxSteps" | "botTokenBudget" | "botMaxRunsPerHour" | "botCircuitThreshold", number>> = {};
    for (const [field, kind, v] of [["botMaxSteps", "maxSteps", input.maxSteps], ["botTokenBudget", "tokenBudget", input.tokenBudget], ["botMaxRunsPerHour", "maxRunsPerHour", input.maxRunsPerHour], ["botCircuitThreshold", "circuitThreshold", input.circuitThreshold]] as const) {
      if (v === undefined) continue;
      const checked = checkBotBound(kind, v);
      if (!checked.ok) throw invalid(checked.error);
      bounds[field] = checked.value;
    }
    const skills = input.skills === undefined ? undefined : parseBotSkills(input.skills);
    if (skills && !skills.ok) throw invalid(skills.error);
    const triggers = input.triggers === undefined ? undefined : parseBotTriggers(input.triggers, newId);
    if (triggers && !triggers.ok) throw invalid(triggers.error);
    const handoffs = input.handoffs === undefined ? undefined : parseBotHandoffs(input.handoffs, newId);
    if (handoffs && !handoffs.ok) throw invalid(handoffs.error);
    const platform = createWorkerPlatform(ctx);
    const now = Date.now();
    const fallbackModel = trimmed(input.fallbackModel, BOT_LIMITS.model);
    const conversation: Conversation = {
      id: `bot_${globalThis.crypto.randomUUID()}`,
      title,
      createdAt: now,
      updatedAt: now,
      items: [],
      history: [],
      bot: true,
      titleSet: true,
      ...(typeof role === "string" && role.trim() ? { botRole: role.trim() } : {}),
      ...(typeof instructions === "string" && instructions.trim() ? { botInstructions: instructions.trim().slice(0, BOT_LIMITS.instructions) } : {}),
      ...(mode ? { botMode: mode } : {}),
      ...(typeof model === "string" && model.trim() ? { botModel: model.trim().slice(0, BOT_LIMITS.model) } : {}),
      ...(typeof input.triageModel === "string" && input.triageModel.trim() ? { botTriageModel: input.triageModel.trim() } : {}),
      ...(typeof input.scheduleHint === "string" && input.scheduleHint.trim() ? { botScheduleHint: input.scheduleHint.trim() } : {}),
      ...(allowedActions?.length ? { botAllowedActions: [...new Set(allowedActions.map((x) => x.trim()))] } : {}),
      ...(input.persona ? { botPersona: input.persona } : {}),
      ...(fallbackModel ? { botFallbackModel: fallbackModel } : {}),
      ...(input.thinking ? { botThinking: input.thinking } : {}),
      ...bounds,
      ...(skills?.ok && skills.value.length ? { botSkills: skills.value } : {}),
      ...(triggers?.ok && triggers.value.length ? { botTriggers: triggers.value } : {}),
      ...(handoffs?.ok && handoffs.value.length ? { botHandoffs: handoffs.value } : {}),
    };
    await new AgentStore(platform.store).saveConversation(conversation);
    return { conversationId: conversation.id, title, bot: true, conversation: { id: conversation.id, title, bot: true } };
  },

  /**
   * A bot's working memory. Without `op` it behaves as it always has: `{ conversationId }` reads the state as JSON text,
   * `value` (JSON text of an object, at most 4 KB) replaces it, `clear` empties it. With `op` it edits single keys:
   * `get` (`key` / `keys`), `list` (`prefix`), `set` (`key`, `entryValue`, `kind`, `ttlMs`), `patch` (`entryValue` or
   * `value`: an object of keys to set, `null` deletes), `delete` (`key` / `keys`), `clear`, and `seen` (`set`, `ids`:
   * records ids in a seen-set and says which were new). Writes take the bot's claim, so no run saves over them.
   */
  async "agent.bot.state.v1"(input: BotStateInput, ctx: WorkerCtx) {
    const conversationId = (typeof input?.conversationId === "string" ? input.conversationId.trim() : "") || (typeof input?.botId === "string" ? input.botId.trim() : "");
    if (!conversationId) throw invalid("conversationId is required");
    const platform = createWorkerPlatform(ctx);
    const kv = platform.store;
    const store = new AgentStore(kv);
    if (!(await store.getConversation(conversationId))?.bot) throw notFound("That bot does not exist.");
    const locked = <T>(fn: () => Promise<T>) => store.withBotLock(conversationId, fn, true);
    if (input.op === undefined) {
      if (input.clear) {
        await locked(() => clearBotState(kv, conversationId));
      } else if (input.value !== undefined) {
        let value: unknown;
        try { value = JSON.parse(input.value); } catch { throw invalid("value must be a JSON object"); }
        if (!value || typeof value !== "object" || Array.isArray(value) || new TextEncoder().encode(input.value).byteLength > 4096) throw invalid("value must be a JSON object no larger than 4 KB");
        await locked(async () => {
          const prior = await readBotMemoryDoc(kv, conversationId);
          const now = Date.now();
          const keys: Record<string, BotMemoryEntry> = {};
          for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (v !== null && v !== undefined) keys[k] = { value: v, updatedAt: now, ...(prior.keys[k]?.kind ? { kind: prior.keys[k]!.kind } : {}) };
          await writeBotMemoryDoc(kv, conversationId, { v: 2, keys, ...(prior.seen ? { seen: prior.seen } : {}), updatedAt: now });
          // Older readers (and the loop's prompt) take the legacy key as the object itself.
          await kv.set(botStateKey(conversationId), value);
        });
      }
      return { conversationId, state: await readBotState(kv, conversationId) ?? "{}" };
    }
    const op = input.op;
    if (!BOT_STATE_OPS.includes(op)) throw invalid(`op must be one of ${BOT_STATE_OPS.join(", ")}`);
    const key = trimmed(input.key, 120);
    const keys = input.keys === undefined ? undefined : Array.isArray(input.keys) && input.keys.length <= 100 && input.keys.every((k) => typeof k === "string" && k.trim() && k.length <= 120) ? input.keys.map((k) => k.trim()) : undefined;
    if (input.keys !== undefined && !keys) throw invalid("keys must be a list of at most 100 key names (1 to 120 characters each)");
    const extra: Record<string, unknown> = {};
    let doc: BotMemoryDoc;
    switch (op) {
      case "get":
      case "list": {
        doc = await readBotMemoryDoc(kv, conversationId);
        if (op === "get" && (key || keys)) {
          const wanted = keys ?? [key!];
          extra.entries = Object.fromEntries(wanted.filter((k) => k in doc.keys).map((k) => [k, doc.keys[k]]));
          if (key && !keys) {
            extra.key = key;
            extra.found = key in doc.keys;
            if (key in doc.keys) extra.entryValue = doc.keys[key]!.value;
          }
        }
        if (op === "list") {
          const prefix = typeof input.prefix === "string" ? input.prefix : "";
          extra.keys = Object.entries(doc.keys)
            .filter(([k]) => k.startsWith(prefix))
            .map(([k, e]) => ({ key: k, updatedAt: e.updatedAt, ...(e.kind ? { kind: e.kind } : {}), ...(e.ttlMs ? { ttlMs: e.ttlMs } : {}), preview: previewValue(e.value) }));
          extra.seenSets = Object.entries(doc.seen ?? {}).map(([name, list]) => ({ set: name, count: list.length }));
        }
        break;
      }
      case "set": {
        if (!key) throw invalid("key is required to set a memory entry");
        if (input.entryValue === undefined) throw invalid("entryValue is required (null deletes the key)");
        if (jsonSize(input.entryValue) > MAX_MEMORY_VALUE_BYTES) throw invalid(`entryValue must be JSON of at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB`);
        if (input.kind !== undefined && !MEMORY_KINDS.includes(input.kind)) throw invalid(`kind must be one of ${MEMORY_KINDS.join(", ")}`);
        if (input.ttlMs !== undefined && (typeof input.ttlMs !== "number" || !Number.isInteger(input.ttlMs) || input.ttlMs < 1000 || input.ttlMs > MAX_MEMORY_TTL_MS)) throw invalid("ttlMs must be a whole number of milliseconds from 1000 to 31536000000");
        doc = await locked(() => setBotMemoryEntry(kv, conversationId, key, input.entryValue, { ...(input.kind ? { kind: input.kind } : {}), ...(input.ttlMs ? { ttlMs: input.ttlMs } : {}) }));
        extra.key = key;
        break;
      }
      case "patch": {
        let patch: unknown = input.entryValue;
        if (patch === undefined && typeof input.value === "string") {
          try { patch = JSON.parse(input.value); } catch { throw invalid("value must be JSON text of an object"); }
        }
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw invalid("patch needs entryValue (or value) as an object of keys to set; null deletes a key");
        if (Object.keys(patch).length > 100 || jsonSize(patch) > MAX_MEMORY_VALUE_BYTES) throw invalid(`a patch sets at most 100 keys in at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB`);
        doc = await locked(() => patchBotMemoryObject(kv, conversationId, patch as Record<string, unknown>));
        extra.patched = Object.keys(patch);
        break;
      }
      case "delete": {
        const wanted = keys ?? (key ? [key] : []);
        if (!wanted.length) throw invalid("key or keys is required to delete");
        const deleted: string[] = [];
        await locked(async () => {
          for (const k of wanted) if (await deleteBotMemoryEntry(kv, conversationId, k)) deleted.push(k);
        });
        extra.deleted = deleted;
        doc = await readBotMemoryDoc(kv, conversationId);
        break;
      }
      case "clear": {
        await locked(() => clearBotState(kv, conversationId));
        doc = await readBotMemoryDoc(kv, conversationId);
        break;
      }
      case "seen": {
        const setName = trimmed(input.set, 80) ?? "default";
        if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 || input.ids.some((x) => typeof x !== "string" || !x.trim() || x.length > 200)) {
          throw invalid("ids must be a list of 1 to 500 ids (at most 200 characters each)");
        }
        const ids = input.ids as string[];
        const r = input.dryRun === true
          ? await markBotSeenIds(kv, conversationId, setName, ids, { dryRun: true })
          : await locked(() => markBotSeenIds(kv, conversationId, setName, ids));
        Object.assign(extra, { set: setName, ...r, ...(input.dryRun === true ? { dryRun: true } : {}) });
        doc = await readBotMemoryDoc(kv, conversationId);
        break;
      }
    }
    if (op !== "get" && op !== "list" && !(op === "seen" && input.dryRun === true)) await syncLegacyBotState(kv, conversationId, doc);
    return { conversationId, op, ...extra, value: flattenBotMemory(doc), doc, state: await readBotState(kv, conversationId) ?? "{}" };
  },

  /** Fire one of a bot's triggers (or a webhook / event aimed at it); see `fireBotTrigger`. */
  async "agent.bot.trigger.v1"(input: BotTriggerInput, ctx: WorkerCtx) {
    return fireBotTrigger(input, ctx);
  },

  /** List, retry or discard bot runs that failed for good. A retry runs the kept prompt on its bot again (an open circuit does not stop it). */
  async "agent.bot.deadletter.v1"(input: BotDeadLetterInput, ctx: WorkerCtx): Promise<BotDeadLetterOutput> {
    const op = input?.op ?? "list";
    if (op !== "list" && op !== "retry" && op !== "discard") throw invalid("op must be list, retry or discard");
    const kv = createWorkerPlatform(ctx).store;
    if (op === "list") {
      if (input.status !== undefined && !["pending", "retrying", "resolved", "discarded"].includes(input.status)) throw invalid("status must be pending, retrying, resolved or discarded");
      return { entries: await listDeadLetters(kv, { conversationId: trimmed(input.conversationId, 200), status: input.status, limit: input.limit }) };
    }
    const id = trimmed(input.id, 200);
    if (!id) throw invalid(`id is required to ${op} a dead letter`);
    const entry = (await listDeadLetters(kv, { limit: 200 })).find((e) => e.id === id);
    if (!entry) throw notFound(`There is no dead letter ${id}.`);
    if (op === "discard") {
      const discarded = await updateDeadLetterStatus(kv, id, { status: "discarded" });
      return { entries: discarded ? [discarded] : [], discarded: true };
    }
    if (entry.status === "resolved" || entry.status === "discarded") throw invalid(`That dead letter is ${entry.status}; there is nothing to retry.`);
    await updateDeadLetterStatus(kv, id, { status: "retrying" });
    let outcome: AskOutcome | undefined;
    let failure: unknown;
    try {
      outcome = await executeAsk(ctx, { prompt: entry.prompt, conversationId: entry.conversationId, mustExist: true, triggerSource: `deadletter:${entry.id}` }, { manual: true });
    } catch (e) {
      failure = e;
    }
    const run = outcome?.turn.run;
    const ok = !failure && run?.status !== "error";
    const patch: Partial<DeadLetterEntry> = ok
      ? { status: "resolved", attempts: entry.attempts + 1, ...(run ? { lastRunId: run.id } : {}) }
      : { status: "pending", attempts: entry.attempts + 1, error: (failure ? errMessage(failure) : run?.error ?? "The bot run failed.").slice(0, 2000), errorClass: errorClassOf(failure, run), failedAt: Date.now(), ...(run ? { lastRunId: run.id } : {}) };
    const updated = await updateDeadLetterStatus(kv, id, patch);
    return { entries: updated ? [updated] : [], ...(run ? { runId: run.id, status: run.status } : {}) };
  },

  /**
   * The Bot Test Bench: run a bot once against a sandbox copy of itself, with a trigger, payload, prompt or one of its
   * test cases, and report what it would do. Nothing is written: not its chat, health, limits, ledger or memory.
   */
  async "agent.bot.test.v1"(input: BotTestInput & { conversationId?: string }, ctx: WorkerCtx): Promise<BotTestOutput> {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    if (input.triggerId !== undefined && (typeof input.triggerId !== "string" || !input.triggerId || input.triggerId.length > BOT_LIMITS.id)) throw invalid(`triggerId must be a trigger id of at most ${BOT_LIMITS.id} characters`);
    if (input.kind !== undefined && !isBotTriggerKind(input.kind)) throw invalid("kind must be schedule, event, webhook, heartbeat or mention");
    if (input.event !== undefined && (typeof input.event !== "string" || input.event.length > 120)) throw invalid("event must be text of at most 120 characters");
    if (input.prompt !== undefined && (typeof input.prompt !== "string" || input.prompt.length > MAX_PROMPT)) throw invalid("prompt is too long (100,000 characters at most)");
    if (input.model !== undefined && (typeof input.model !== "string" || input.model.length > BOT_LIMITS.model)) throw invalid(`model must be at most ${BOT_LIMITS.model} characters`);
    if (input.testCaseId !== undefined && (typeof input.testCaseId !== "string" || !input.testCaseId || input.testCaseId.length > BOT_LIMITS.id)) throw invalid("testCaseId must be a test case id");
    if (input.stateOverlay !== undefined && (!input.stateOverlay || typeof input.stateOverlay !== "object" || Array.isArray(input.stateOverlay) || jsonSize(input.stateOverlay) > MAX_MEMORY_VALUE_BYTES)) {
      throw invalid(`stateOverlay must be a JSON object of at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB`);
    }
    const payload = parseTriggerPayload(input.payload);
    if (!payload.ok) throw invalid(payload.error);
    const platform = createWorkerPlatform(ctx);
    const conv = await new AgentStore(platform.store).getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    if (input.testCaseId && !conv.botTestCases?.some((t) => t.id === input.testCaseId)) throw notFound("That bot has no such test case.", { conversation: botId, testCase: input.testCaseId });
    const cfg = readSettings(ctx.settings);
    const model = trimmed(input.model, BOT_LIMITS.model) ?? conv.botTriageModel ?? conv.botModel ?? cfg.model ?? undefined;
    const { provider, model: modelId } = parseModelKey(model);
    const contextWindow = await ctx.cap("model", "models", {}).then((m) => windowFor(asModels(m), provider, modelId)).catch(() => undefined);
    const stepCap = conv.botMaxSteps ? clampInt(conv.botMaxSteps, 1, 200, 100) : Math.min(100, cfg.maxSteps);
    const fallbackModel = trimmed(conv.botFallbackModel, BOT_LIMITS.model) ?? (cfg.fallbackModel || undefined);
    const baseOpts: Partial<RunOptions> = {
      mode: effectiveMode(cfg.mode, undefined, conv),
      provider,
      model: modelId,
      primaryModel: conv.botModel ?? cfg.model ?? undefined,
      research: cfg.research,
      maxSteps: stepCap,
      thinking: conv.botThinking ?? cfg.thinking,
      contextWindow,
      tokenBudget: typeof conv.botTokenBudget === "number" ? conv.botTokenBudget : cfg.tokenBudget,
      autoCompact: cfg.autoCompact,
      memoryConfig: cfg.memoryConfig,
      context: { workspace: ctx.context?.workspace, project: ctx.context?.project, org: ctx.context?.org },
      origin: "worker",
      ...(fallbackModel ? { fallbackModel } : {}),
    };
    // The action has two minutes; the test stops a little before so it can still report what it saw.
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), BOT_TEST_LIMIT_MS);
    try {
      return await runBotSandboxTest(platform, conv, { ...input, botId }, baseOpts, ac.signal);
    } finally {
      clearTimeout(timer);
    }
  },

  /** A bot's run ledger (newest first) with its health and telemetry, and when its schedule triggers fire next. */
  async "agent.bot.runs.v1"(input: { botId?: string; conversationId?: string; limit?: number; status?: RunStatus; includeDryRun?: boolean }, ctx: WorkerCtx) {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    if (input.status !== undefined && !RUN_STATUSES.includes(input.status)) throw invalid(`status must be one of ${RUN_STATUSES.join(", ")}`);
    if (input.includeDryRun !== undefined && typeof input.includeDryRun !== "boolean") throw invalid("includeDryRun must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const conv = await new AgentStore(kv).getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    const [entries, all] = await Promise.all([
      listBotRunLedger(kv, botId, { limit: clampInt(input.limit, 1, 200, 50), status: input.status, includeDryRun: input.includeDryRun === true }),
      listBotRunLedger(kv, botId, { limit: 200 }),
    ]);
    const now = Date.now();
    const nextRuns = (conv.botTriggers ?? [])
      .filter((t) => t.kind === "schedule" && t.enabled && t.scheduleHint)
      .map((t) => ({ triggerId: t.id, label: t.label, ...(t.timeZone ? { timeZone: t.timeZone } : {}), at: previewScheduleRuns(t.scheduleHint, t.timeZone, now, 3) }));
    return { conversationId: botId, title: conv.title, entries, health: rollupBotHealth(conv.botHealth, all), ...(nextRuns.length ? { nextRuns } : {}) };
  },

  /**
   * Fire a past run of a bot again, as it was: the same trigger and the exact payload it got (kept for its 50 most recent
   * triggered runs), or the same event or prompt. A fresh idempotency key; the runs-per-hour limit and circuit apply.
   */
  async "agent.bot.replay.v1"(input: { botId?: string; conversationId?: string; runId?: string; dryRun?: boolean }, ctx: WorkerCtx) {
    const botId = trimmed(input?.botId ?? input?.conversationId, 200);
    if (!botId) throw invalid("botId is required");
    const runId = trimmed(input.runId, 200);
    if (!runId) throw invalid("runId is required (a run from the bot's ledger)");
    if (input.dryRun !== undefined && typeof input.dryRun !== "boolean") throw invalid("dryRun must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const conv = await store.getConversation(botId);
    if (!conv?.bot) throw notFound("That bot does not exist.", { conversation: botId });
    const entry = await findBotRunEntry(kv, botId, runId);
    if (!entry) throw notFound("That run is not in the bot's ledger.", { conversation: botId, run: runId });
    const payload = entry.payloadRef ? await readBotRunPayload(kv, entry.runId) : undefined;
    const triggerExists = !!entry.triggerId && !!conv.botTriggers?.some((t) => t.id === entry.triggerId);
    const event = entry.source.startsWith("event:") ? entry.source.slice("event:".length) : undefined;
    const firing: BotTriggerInput = { conversationId: botId, ...(payload ? { payload } : {}), ...(input.dryRun ? { dryRun: true } : {}), idempotencyKey: `replay:${runId}:${Date.now()}` };
    if (triggerExists) firing.triggerId = entry.triggerId;
    else if (event) firing.event = event;
    if (!triggerExists) {
      const prompt = (await store.getRun(entry.runId).catch(() => undefined))?.prompt?.trim();
      if (!prompt && !event) throw invalid("That run's trigger and prompt are no longer kept, so it cannot be replayed.");
      if (prompt) firing.prompt = prompt.slice(0, MAX_PROMPT);
    }
    const out = await fireBotTrigger(firing, ctx, { replayOf: runId });
    return { ...out, replayOf: runId, exact: !entry.payloadRef || payload !== undefined };
  },

  /** Bots as a portable `mini.bot-pack/v2` pack: settings, triggers, handoffs between them, test cases, optionally memory. */
  async "agent.bot.export.v1"(input: { botIds?: string[]; includeTests?: boolean; includeState?: boolean }, ctx: WorkerCtx) {
    if (input?.botIds !== undefined && (!Array.isArray(input.botIds) || input.botIds.length > 50 || input.botIds.some((x) => typeof x !== "string" || !x.trim()))) throw invalid("botIds must be a list of at most 50 bot ids");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const ids = input?.botIds?.length ? [...new Set(input.botIds.map((x) => x.trim()))] : (await store.listConversations()).filter((c) => c.bot && !c.archived).map((c) => c.id);
    const bots = (await Promise.all(ids.map((id) => store.getConversation(id).catch(() => undefined)))).filter((c): c is Conversation => !!c?.bot);
    if (input?.botIds?.length && bots.length !== ids.length) throw notFound("Some of those bots do not exist.", { missing: ids.filter((id) => !bots.some((b) => b.id === id)) });
    let states: Record<string, Record<string, unknown>> | undefined;
    if (input?.includeState === true) {
      states = {};
      for (const b of bots) {
        const doc = await readBotMemoryDoc(kv, b.id);
        const flat = Object.fromEntries(Object.entries(doc.keys).map(([k, e]) => [k, e.value]));
        if (Object.keys(flat).length && jsonSize(flat) <= MAX_LEGACY_STATE_BYTES) states[b.id] = flat;
      }
    }
    const pack = exportBotPack(bots, { ...(states ? { states } : {}), includeTests: input?.includeTests !== false });
    return { pack, count: pack.bots.length };
  },

  /**
   * Import a `.bot.json` pack (`mini.bot-pack/v2`, or a Builder v1 pack or bot). Bots matching an existing one by title
   * update it; others are made. With `dryRun` it only returns the plan: what it would make or change and the action
   * scopes each bot would gain. Nothing is imported when any bot is invalid.
   */
  async "agent.bot.import.v1"(input: { pack?: unknown; dryRun?: boolean }, ctx: WorkerCtx) {
    if (input?.pack === undefined || input.pack === null) throw invalid("pack is required (a .bot.json object or its JSON text)");
    if (jsonSize(input.pack) > MAX_PACK_BYTES) throw invalid(`pack must be at most ${MAX_PACK_BYTES / 1024} KB`);
    if (input.dryRun !== undefined && typeof input.dryRun !== "boolean") throw invalid("dryRun must be true or false");
    const kv = createWorkerPlatform(ctx).store;
    const store = new AgentStore(kv);
    const summaries = (await store.listConversations()).filter((c) => c.bot);
    const existing = (await Promise.all(summaries.map((c) => store.getConversation(c.id).catch(() => undefined)))).filter((c): c is Conversation => !!c?.bot);
    const result = importBotPack(input.pack, { existing, newId: (prefix) => (prefix === "bot" ? `bot_${globalThis.crypto.randomUUID()}` : newId(prefix)) });
    const dryRun = input.dryRun === true;
    if (!result.ok) return { ok: false, dryRun, errors: result.errors };
    const starterStateKeys = Object.fromEntries(Object.entries(result.starterStates).map(([id, st]) => [id, Object.keys(st)]));
    if (dryRun) return { ok: true, dryRun: true, plan: result.plan, warnings: result.warnings, starterStateKeys };
    for (const [i, conv] of result.conversations.entries()) {
      const entry = result.plan[i]!;
      if (entry.action === "create") await store.saveConversation(conv);
      else {
        await updateBotRecord(store, conv.id, (c) => {
          const target = c as unknown as Record<string, unknown>;
          const source = conv as unknown as Record<string, unknown>;
          for (const k of BOT_PACK_FIELDS) {
            if (source[k] === undefined) delete target[k];
            else target[k] = source[k];
          }
          c.title = conv.title;
          c.updatedAt = Date.now();
        });
      }
    }
    const seeded: string[] = [];
    for (const [botId, state] of Object.entries(result.starterStates)) {
      // Starter memory only goes into a bot that has none: an import never overwrites what a bot learned.
      const doc = await readBotMemoryDoc(kv, botId);
      if (Object.keys(doc.keys).length) continue;
      await store.withBotLock(botId, async () => {
        const next = await patchBotMemoryObject(kv, botId, state);
        await syncLegacyBotState(kv, botId, next);
      }, true).then(() => seeded.push(botId), () => undefined);
    }
    return { ok: true, dryRun: false, plan: result.plan, warnings: result.warnings, starterStateKeys, imported: result.conversations.length, seeded };
  },

  /** Copy a chat, up to an item, into a new one. The source is left as it is. */
  async "agent.chat.fork.v1"(input: ChatForkInput, ctx: WorkerCtx): Promise<ChatForkOutput> {
    const conversationId = trimmed(input?.conversationId, 200);
    if (!conversationId) throw invalid("conversationId is required");
    if (input.itemId !== undefined && (typeof input.itemId !== "string" || !input.itemId || input.itemId.length > 200)) throw invalid("itemId must be an item id of the chat");
    if (input.title !== undefined && (typeof input.title !== "string" || input.title.length > 120)) throw invalid("title must be at most 120 characters");
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const r = await forkConversation(store, conversationId, { itemId: input.itemId, title: input.title, newId });
    if (!r.ok) {
      if (r.reason === "not_found") throw notFound("That chat does not exist.", { conversation: conversationId });
      if (r.reason === "item_not_found") throw notFound("That chat has no such item.", { conversation: conversationId, item: input.itemId });
      throw invalid(r.reason === "compacted" ? "That part of the chat was summarized when its context filled up; fork from a later message." : `The chat cannot be forked (${r.reason}).`);
    }
    return { conversationId: r.conversation.id, title: r.conversation.title, forkOf: r.forkOf, items: r.conversation.items.length };
  },

  async "agent.ask.v1"(input: AskInput, ctx: WorkerCtx) {
    const { turn: r, timedOut, handoffs } = await executeAsk(ctx, input);
    if (r.run.status === "error") {
      throw Object.assign(new Error(r.run.error ?? "The agent run failed."), { code: "upstream_error", detail: { runId: r.run.id } });
    }
    return {
      text: r.text,
      runId: r.run.id,
      conversationId: r.conversation.id,
      status: r.run.status,
      steps: r.run.steps.filter((x) => x.kind === "tool").length,
      ...(input.dryRun === true ? { dryRun: true } : {}),
      ...(handoffs.length ? { handoffs } : {}),
      ...(timedOut ? { note: "The run was paused longer than a headless run can wait, so it was stopped." } : {}),
    };
  },

  /**
   * A sub-task for a sub-agent with a clean context (H19). The agent's own loop offers the same thing as its `delegate` tool,
   * with the sub-agent's steps shown under the parent run; this action is for other callers (the CLI, other apps, routines).
   * Every tool call the sub-agent makes goes through the dispatcher under the stricter of the person's mode and `mode`.
   * With `role` the sub-agent plays that role; with `botId` it runs as that bot (its mode, model, instructions and scopes).
   */
  async "agent.delegate.v1"(input: DelegateInput, ctx: WorkerCtx) {
    const r = await runDelegate(ctx, input);
    if (r.status === "error") throw Object.assign(new Error(r.error ?? "The sub-agent failed."), { code: "upstream_error", detail: { runId: r.runId } });
    const { error: _e, ...out } = r;
    return out;
  },

  /**
   * Two to four scoped sub-tasks at once. They run side by side when every one of them is read-only (the stricter of
   * the person's mode, `mode`, the task's own mode, its role's and its bot's), one after the other otherwise. A
   * `tokenBudget` is split evenly between them. One failing sub-task does not stop the others.
   */
  async "agent.delegate.parallel.v1"(input: { tasks?: DelegateInput[]; mode?: string; tokenBudget?: number; maxSteps?: number }, ctx: WorkerCtx) {
    const tasks = Array.isArray(input?.tasks) ? input.tasks : undefined;
    if (!tasks || tasks.length < 2 || tasks.length > MAX_PARALLEL_DELEGATES) throw invalid(`tasks must be a list of 2 to ${MAX_PARALLEL_DELEGATES} sub-tasks`);
    if (input.mode !== undefined && !MODES.includes(input.mode as Mode)) throw invalid("mode must be read, ask, or full");
    if (input.tokenBudget !== undefined) {
      const checked = checkBotBound("tokenBudget", input.tokenBudget);
      if (!checked.ok) throw invalid(checked.error);
    }
    for (const [i, t] of tasks.entries()) {
      if (!t || typeof t !== "object" || typeof t.task !== "string" || !t.task.trim()) throw invalid(`tasks[${i}].task is required`);
      if (t.mode !== undefined && !MODES.includes(t.mode as Mode)) throw invalid(`tasks[${i}].mode must be read, ask, or full`);
    }
    const cfg = readSettings(ctx.settings);
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const share = typeof input.tokenBudget === "number" && input.tokenBudget > 0 ? Math.max(1, Math.floor(input.tokenBudget / tasks.length)) : undefined;
    const specs: DelegateInput[] = tasks.map((t) => ({
      ...t,
      mode: input.mode !== undefined ? stricterMode(stricterMode("full", input.mode), t.mode) : t.mode,
      ...(share !== undefined ? { tokenBudget: Math.min(share, typeof t.tokenBudget === "number" ? t.tokenBudget : share) } : {}),
      ...(input.maxSteps !== undefined && t.maxSteps === undefined ? { maxSteps: input.maxSteps } : {}),
    }));
    // Read-only only when every sub-task is: a bot's or role's own mode counts.
    const modes = await Promise.all(specs.map(async (t) => {
      const bot = t.botId ? await store.getConversation(String(t.botId)).catch(() => undefined) : undefined;
      return stricterMode(effectiveMode(cfg.mode, t.mode, bot?.bot ? bot : undefined), resolveRole(typeof t.role === "string" ? t.role : undefined)?.mode);
    }));
    const parallel = modes.every((m) => m === "read");
    const one = (t: DelegateInput) => runDelegate(ctx, t).catch((e): DelegateResult => ({ report: "", runId: "", status: "error", steps: 0, error: errMessage(e) }));
    const results: DelegateResult[] = [];
    if (parallel) results.push(...(await Promise.all(specs.map(one))));
    else for (const t of specs) results.push(await one(t));
    return {
      parallel,
      ok: results.filter((r) => r.status !== "error").length,
      results: results.map((r, index) => ({ index, task: specs[index]!.task!.trim().slice(0, 200), ...r })),
      ...(share !== undefined ? { tokenBudgetPerTask: share } : {}),
    };
  },

  /** Stop a run from another app (the Browser's Stop, the CLI). A run in a view ends within ~2 s; a headless run ends at its next step. */
  async "agent.run.cancel.v1"(input: { task?: string }, ctx: WorkerCtx) {
    const found = await findRun(ctx, input?.task);
    if ("result" in found) return found.result;
    const run = found.run;
    await ctx.cap("storage.kv", "set", { key: K.stop(run.id), value: Date.now() });
    return { cancelled: true, runId: run.id, ...(run.origin === "worker" ? { note: "This run has no view, so it ends at its next step." } : {}) };
  },

  /**
   * Pause (or resume) a run from another app (the Browser's Pause, the CLI, a headless caller). The run holds at its next
   * step: `paused: true` is only reported once it has, until then it is `pausing`. A headless run can wait paused for a few
   * minutes at most (its action has a time limit); after that it stops. Steering messages still waiting are kept.
   */
  async "agent.run.pause.v1"(input: { task?: string; resume?: boolean }, ctx: WorkerCtx) {
    const found = await findRun(ctx, input?.task);
    if ("result" in found) return { paused: false, ...found.result, requested: false };
    const run = found.run;
    const resume = input?.resume === true;
    const cmd: RemoteCommand = { cmd: resume ? "resume" : "pause", at: Date.now() };
    await updateKv<RemoteCommand>(createWorkerPlatform(ctx).store, K.ctl(run.id), (cur) => {
      const steers = remoteSteers(cur);
      return steers.length ? { ...cmd, steers } : cmd;
    });
    return resume
      ? { requested: true, paused: false, runId: run.id }
      : { requested: true, paused: run.paused === true, pausing: run.paused !== true, runId: run.id, headless: run.origin === "worker", ...(run.origin === "worker" ? { note: "A headless run can stay paused for a few minutes at most, then it stops." } : {}) };
  },

  /**
   * Steer a running task with a new message (the CLI, another app). A headless run takes it at its next step, as if the
   * person had typed it in the composer; a pause or steer still waiting is kept. `id` makes a retried call deliver once.
   */
  async "agent.run.steer.v1"(input: { task?: string; text?: string; id?: string }, ctx: WorkerCtx) {
    const task = trimmed(input?.task, 200);
    if (!task) throw invalid("task is required (the run to steer)");
    const text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) throw invalid("text is required");
    if (text.length > MAX_STEER) throw invalid(`text is too long (${MAX_STEER.toLocaleString("en-US")} characters at most)`);
    if (input.id !== undefined && (typeof input.id !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(input.id))) throw invalid("id must be letters, digits and . _ : - (at most 100)");
    const found = await findRun(ctx, task);
    if ("result" in found) {
      const { cancelled: _c, ...rest } = found.result;
      return { steered: false, ...rest };
    }
    const run = found.run;
    const id = input.id ?? newId("steer");
    await writeSteer(createWorkerPlatform(ctx).store, run.id, { id, text, at: Date.now() });
    return {
      steered: true,
      runId: run.id,
      id,
      headless: run.origin === "worker",
      ...(run.origin === "worker" ? { note: "The run takes the message at its next step." } : { note: "This run is open in a view; the view takes the message at its next step." }),
    };
  },

  /** One run: its status and the plain text of its answer (CR V1: Voice speaks it). */
  async "agent.run.get.v1"(input: { task?: string }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const id = typeof input?.task === "string" ? input.task : "";
    const run = id ? await store.getRun(id) : undefined;
    if (!run) throw notFound(`There is no run ${id || "(none given)"}.`);
    const text = run.segments.filter((s): s is { type: "text"; text: string } => s.type === "text").map((s) => s.text).join("\n\n").trim();
    return {
      runId: run.id,
      conversationId: run.conversationId,
      status: run.status,
      ...(run.paused ? { paused: true } : {}),
      ...(run.status !== "running" && run.status !== "waiting" && text ? { text: text.length > 8000 ? `${text.slice(0, 8000)}…` : text } : {}),
      ...(run.error ? { error: run.error } : {}),
      steps: run.steps.filter((x) => x.kind === "tool").length,
    };
  },

  async "agent.runs.list.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return { runs: (await store.listRuns()).slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },

  async "agent.widget.runs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return runsWidget(await store.listRuns(), input);
  },

  async "agent.widget.needs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const waiting = (await store.listRuns()).filter((r) => r.status === "waiting").slice(0, 20);
    const runs = (await Promise.all(waiting.map((r) => store.getRun(r.id)))).filter((r): r is NonNullable<typeof r> => !!r);
    return needsYouWidget(runs, input);
  },

  /** The Bot fleet widget: every bot, archived ones last, those that need attention first. */
  async "agent.widget.bots.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    return botsWidget(await readBotRuntime(createWorkerPlatform(ctx).store, { includeDisabled: true }), input);
  },

  async "agent.conversations.list.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    return { conversations: (await store.listConversations()).slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },

  /**
   * Full-text search of chats for other apps (the shell's palette): every word of `q` (or `query`) in the title or the
   * messages. Title hits first, then newest first. `results` is the same list, for readers that expect that name.
   */
  async "agent.conversations.search.v1"(input: { q?: string; query?: string; limit?: number; includeBots?: boolean }, ctx: WorkerCtx) {
    const q = searchQuery(input);
    if (input?.includeBots !== undefined && typeof input.includeBots !== "boolean") throw invalid("includeBots must be true or false");
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const conversations = q ? await store.fullTextSearch(q, { limit: clampInt(input?.limit, 1, MAX_SEARCH_LIMIT, DEFAULT_SEARCH_LIMIT), includeBots: input?.includeBots !== false }) : [];
    return { conversations, results: conversations };
  },

  /** The workspace's bots with their health: circuit, failures in a row, open dead letters, triggers. Most recently updated first. */
  async "agent.bots.list.v1"(input: { q?: string; query?: string; limit?: number; includeDisabled?: boolean }, ctx: WorkerCtx) {
    const words = searchWords(searchQuery(input));
    if (input?.includeDisabled !== undefined && typeof input.includeDisabled !== "boolean") throw invalid("includeDisabled must be true or false");
    const bots = await readBotRuntime(createWorkerPlatform(ctx).store, { includeDisabled: input?.includeDisabled === true });
    const matching = words.length ? bots.filter((b) => words.every((w) => `${b.title}\n${b.role}`.toLowerCase().includes(w))) : bots;
    return { bots: matching.slice(0, clampInt(input?.limit, 1, 200, 50)) };
  },
};

/** The search text of a `q` / `query` input (`q` wins); empty when neither is given. */
function searchQuery(input: { q?: unknown; query?: unknown } | undefined): string {
  const raw = input?.q ?? input?.query;
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw invalid("q must be text");
  if (raw.length > MAX_QUERY) throw invalid(`q is too long (${MAX_QUERY} characters at most)`);
  return raw.trim();
}
