import { dropPictures } from "./liveboard/pictures";
import { AgentStore, K, unsupportedAtomic, type BotClaim } from "./store";
import { admitDeadLetterRetry, admitTriggerIdempotency, callerTextBlock, ensureDeadLetter, evaluateBotHandoffs, getDeadLetter, noteTriggerFired, recordTriggerIdempotency, settleRetryingDeadLetter, updateBotHealthAfterRun } from "./bot-engine";
import { appendBotRunLedger, ledgerEntryFromRun } from "./bot-ledger";
import { stricterMode } from "./guard";
import type { RunGuard } from "./guard";
import { parseModelKey } from "./tools";
import { verifiedResumeSkills } from "./skillUse";
import { BOARD_TOOLS, CHECK_PLAN, PLAN_STEP_UPDATE, READ_ONLY_VIRTUAL, TODO_TOOL } from "./virtual-names";
import type { ActionInfo, AgentPlatform, AskResult, BotTriggerOutput, ContentBlock, Conversation, DeadLetterEntry, Goal, KvStore, ResumePoint, ResumeTool, Run, RunOptions, RunSummary } from "./types";
import type { TurnResult } from "./loop";
import { chatScope, provideResume, type Queued } from "./session";
import { countGoOn } from "./after-restart";

export const OWNER_ID = globalThis.crypto.randomUUID();
export const HEARTBEAT_MS = 10_000;
export const OWNER_TIMEOUT_MS = 30_000;

type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;

export class ResumeDecisionRequired extends Error {}

const checkpointSupportCache = new WeakMap<KvStore, boolean>();

export async function supportsExecutionCheckpoint(store: AgentStore): Promise<boolean> {
  if (!store.kv.compareExchange) return false;
  const cached = checkpointSupportCache.get(store.kv);
  if (cached !== undefined) return cached;
  try {
    await store.kv.compareExchange(`resume-probe:${OWNER_ID}`, undefined, undefined);
    checkpointSupportCache.set(store.kv, true);
    return true;
  } catch (error) {
    if (unsupportedAtomic(error)) {
      checkpointSupportCache.set(store.kv, false);
      return false;
    }
    throw error;
  }
}

export function goalForModel(goal: Goal): Omit<Goal, "resumeTokens" | "resumeFinals"> {
  const { resumeTokens: _tokens, resumeFinals: _finals, ...visible } = goal;
  return visible;
}

export function forgetGoalRun(goal: Goal, runId: string): Goal | undefined {
  if (!Object.hasOwn(goal.resumeTokens ?? {}, runId) && !Object.hasOwn(goal.resumeFinals ?? {}, runId)) return undefined;
  const tokens = { ...goal.resumeTokens };
  const finals = { ...goal.resumeFinals };
  delete tokens[runId];
  delete finals[runId];
  const { resumeTokens: _tokens, resumeFinals: _finals, ...rest } = goal;
  return { ...rest, ...(Object.keys(tokens).length ? { resumeTokens: tokens } : {}), ...(Object.keys(finals).length ? { resumeFinals: finals } : {}) };
}

/** Runs at work in this process, by the storage they write. Only the process itself knows that one of them is alive. */
const atWork = new WeakMap<KvStore, Set<string>>();
/** Runs of other views whose owner went quiet, seen by a view that was already open then (`AWAKE_MS`). */
const quiet = new WeakMap<KvStore, Map<string, { beat: number; sure: boolean }>>();
/**
 * After a laptop wakes, every view finds every heartbeat old, before the owners get to write the next one. A view that
 * was open when the owner last wrote waits this long, awake, before it believes that the owner is gone.
 */
export const AWAKE_MS = HEARTBEAT_MS + 5_000;

function ownerIsGone(kv: KvStore, runId: string, beat: number): boolean {
  let seen = quiet.get(kv);
  if (!seen) quiet.set(kv, (seen = new Map()));
  const known = seen.get(runId);
  if (known?.beat === beat) return known.sure;
  const look = { beat, sure: false };
  seen.set(runId, look);
  // A timer, not the clock: time asleep must not count.
  setTimeout(() => { look.sure = true; }, AWAKE_MS);
  return false;
}

/** The checkpoint is part of the run record, so parallel results cannot overwrite one another. */
export class ExecutionCheckpoint {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private active = false;

  constructor(private readonly run: Run, private readonly conv: Conversation, private readonly guard: RunGuard, private readonly store: AgentStore, private readonly save: () => Promise<void>) {}

  private guardState(): NonNullable<ResumePoint["guardState"]> {
    return { current: this.guard.current, tabId: this.guard.tabId, refs: [...this.guard.refs], prompts: [...this.guard.prompts], tabs: this.guard.savedTabs() };
  }

  async assertOwned(): Promise<void> {
    const expected = this.run.resume;
    if (!expected) throw new Error("This run was taken over by another owner.");
    let current: Run | undefined;
    let conv: Conversation | undefined;
    if (this.store.kv.getMany) {
      const [rawRun, rawConv] = await this.store.kv.getMany([K.run(this.run.id), K.conv(this.conv.id)]);
      current = rawRun && typeof rawRun === "object" && typeof (rawRun as { id?: unknown }).id === "string" ? rawRun as Run : undefined;
      conv = rawConv && typeof rawConv === "object" && typeof (rawConv as { id?: unknown }).id === "string" ? rawConv as Conversation : undefined;
    } else {
      [current, conv] = await Promise.all([this.store.getRun(this.run.id), this.store.getConversation(this.conv.id)]);
    }
    if (!current?.resume || current.resume.ownerId !== expected.ownerId || current.resume.generation !== expected.generation) {
      throw new Error("This run was taken over by another owner.");
    }
    if (conv?.lastRunId !== this.run.id || conv.executionOwner?.ownerId !== expected.ownerId || conv.executionOwner.generation !== expected.generation || conv.executionOwner.runId !== this.run.id) {
      throw new Error("This conversation is owned by another run.");
    }
  }

  static initial(run: Run, conv: Conversation, options: RunOptions): ResumePoint {
    // `typed` is not saved either: a restored run, or a handoff built from its options, was not typed by the person
    // `onStainKept` neither (round one hundred and fifty-five): it tells the view that started the run, in that view only.
    // (nor `asked`: what a person's own message allows ends with the run they sent it to)
    const { control: _control, parent: _parent, hooks: _hooks, admission: _admission, typed: _typed, asked: _asked, onStainKept: _onStainKept, sharedWork: _sharedWork, ...savedOptions } = options;
    return {
      runId: run.id, conversationId: conv.id, ownerId: OWNER_ID, generation: 0,
      heartbeatAt: Date.now(), historyLength: conv.history.length, stepIndex: run.steps.length, segmentIndex: run.segments.length,
      tokens: { ...run.tokens }, ...(conv.goal ? { goalUsage: { ...conv.goal.usage }, goalState: { id: conv.goal.id, driven: false, mutations: 0 } } : {}), options: savedOptions,
      ...(options.admission ? { admission: options.admission.record } : {}),
    };
  }

  start(): void {
    this.active = true;
    let mine = atWork.get(this.store.kv);
    if (!mine) atWork.set(this.store.kv, (mine = new Set()));
    mine.add(this.run.id);
    const tick = () => {
      this.timer = setTimeout(() => {
        if (!this.active || !this.run.resume) return;
        this.run.resume.heartbeatAt = Date.now();
        void this.save().catch(() => undefined).finally(() => { if (this.active) tick(); });
      }, HEARTBEAT_MS);
    };
    tick();
  }

  stop(): void {
    this.active = false;
    atWork.get(this.store.kv)?.delete(this.run.id);
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Even a crash before the first report is ambiguous: the provider may already have acted. */
  async dispatchProvider(id: string, provider?: string, model?: string): Promise<void> {
    const point = this.run.resume;
    if (!point) return;
    point.heartbeatAt = Date.now();
    point.providerAttempt = { id, provider, model, state: "dispatched", dispatchedAt: point.heartbeatAt };
    // A previous reply (e.g. before a steer) cannot answer the new request.
    delete point.turn;
    await this.save();
    await this.assertOwned();
  }

  async boundary(turn?: ResumePoint["turn"], pendingTools?: ResumeTool[]): Promise<void> {
    const point = this.run.resume;
    if (!point) return;
    point.historyLength = this.conv.history.length;
    point.stepIndex = this.run.steps.length;
    point.segmentIndex = this.run.segments.length;
    point.tokens = { ...this.run.tokens };
    point.goalUsage = this.conv.goal ? { ...this.conv.goal.usage } : undefined;
    point.guardState = this.guardState();
    point.heartbeatAt = Date.now();
    delete point.providerAttempt;
    point.turn = turn;
    point.pendingTools = pendingTools;
    point.pendingTool = pendingTools?.[0];
    await this.save();
  }

  async dispatched(id: string): Promise<void> {
    const tool = this.run.resume?.pendingTools?.find((entry) => entry.toolUseId === id);
    if (!tool || tool.result) return;
    tool.state = "dispatched";
    tool.dispatchedAt = Date.now();
    if (this.run.resume?.pendingTools) {
      this.run.resume.pendingTool = this.run.resume.pendingTools[0];
      this.run.resume.stepIndex = this.run.steps.length;
      this.run.resume.segmentIndex = this.run.segments.length;
      this.run.resume.guardState = this.guardState();
    }
    await this.save();
    await this.assertOwned();
  }

  /** The pending call goes out again under another retry key (or none): saved before it is sent. */
  async rekey(id: string, idempotencyKey: string | undefined): Promise<void> {
    const tool = this.run.resume?.pendingTools?.find((entry) => entry.toolUseId === id);
    if (!tool || tool.result) return;
    if (idempotencyKey) tool.idempotencyKey = idempotencyKey;
    else delete tool.idempotencyKey;
    await this.save();
    await this.assertOwned();
  }

  async result(result: ContentBlock): Promise<void> {
    if (result.type !== "tool_result") return;
    const tool = this.run.resume?.pendingTools?.find((entry) => entry.toolUseId === result.toolUseId);
    if (!tool) return;
    tool.result = result;
    if (this.run.resume) {
      this.run.resume.pendingTool = this.run.resume.pendingTools?.[0];
      this.run.resume.tokens = { ...this.run.tokens };
      this.run.resume.stepIndex = this.run.steps.length;
      this.run.resume.segmentIndex = this.run.segments.length;
      this.run.resume.goalUsage = this.conv.goal ? { ...this.conv.goal.usage } : undefined;
      this.run.resume.guardState = this.guardState();
    }
    await this.save();
  }
}

/** What only sets down how things stand is simply called again: at a stop point of the board the person gets its own question. */
const SET_DOWN = new Set([...BOARD_TOOLS, TODO_TOOL, PLAN_STEP_UPDATE, CHECK_PLAN]);
function readOnly(tool: ResumeTool, actions: readonly ActionInfo[]): boolean {
  return SET_DOWN.has(tool.name) || tool.readOnly === true && (READ_ONLY_VIRTUAL.has(tool.name) || actions.some((a) => a.id === tool.action && a.sideEffect === "none"));
}

export async function recoveryResult(
  tool: ResumeTool,
  actions: readonly ActionInfo[],
  ask: () => Promise<AskResult | undefined>,
  /** What can be found out without the person: a result, or "run" when it is safe to call. */
  find?: () => Promise<ToolResult | "run" | undefined>,
): Promise<ToolResult | undefined> {
  if (tool.result) return tool.result;
  if (tool.state === "intent" || readOnly(tool, actions)) return undefined;
  const known = await find?.();
  if (known) return known === "run" ? undefined : known;
  const answer = await ask();
  if (answer?.status !== "answered") throw new ResumeDecisionRequired("One step may already have happened. The job goes on once you say whether it did.");
  if (answer.choiceId === "retry") return undefined;
  if (answer.choiceId !== "skip" && answer.choiceId !== "done") throw new ResumeDecisionRequired("Say whether the step happened before the job goes on.");
  return {
    type: "tool_result", toolUseId: tool.toolUseId,
    content: answer.choiceId === "done"
      ? "Outcome unknown after interruption. The person checked the action and marked it done; do not repeat it."
      : "Outcome unknown after interruption. The person chose to skip it; do not repeat it.",
    isError: answer.choiceId === "skip",
  };
}

async function publishStatus(store: AgentStore, run: Run): Promise<void> {
  await store.saveRun(run);
  const saved = await store.modifyConversation(run.conversationId, (conv) => {
    if (conv.lastRunId !== run.id) return false;
    conv.lastStatus = run.status;
    conv.updatedAt = Date.now();
    if (run.resume) conv.executionOwner = { runId: run.id, ownerId: run.resume.ownerId, generation: run.resume.generation };
    if (run.status === "stopped" || run.status === "done" || run.status === "error") conv.doneAt = run.endedAt ?? conv.updatedAt;
  });
  if (run.status === "running" && (saved?.lastRunId !== run.id || saved.executionOwner?.generation !== run.resume?.generation || saved.executionOwner?.ownerId !== run.resume?.ownerId)) {
    throw new Error("This chat has changed since the interruption; its newer history was kept.");
  }
}

async function clearBotFollowup(p: AgentPlatform, run: Run): Promise<void> {
  const cas = p.store.compareExchange?.bind(p.store);
  if (!cas) throw new Error("Atomic storage is required to settle the bot claim.");
  const key = K.lock(run.conversationId);
  for (let tries = 0; tries < 50; tries++) {
    const claim = await p.store.get<BotClaim>(key);
    if (!claim || claim.id !== run.id || claim.sealed) throw new Error("The bot claim changed before its follow-ups finished.");
    if (!claim.reconcile) return;
    if (claim.reconcile.runId !== run.id) throw new Error("Another follow-up is still recorded on the bot claim.");
    const { reconcile: _reconcile, ...next } = claim;
    if (await cas(key, claim, next)) return;
  }
  throw new Error("The bot claim changed too often to settle its follow-ups.");
}

async function resumedHandoffs(p: AgentPlatform, store: AgentStore, source: Conversation, original: Run, result: TurnResult): Promise<void> {
  const run = result.run;
  const base = original.resume?.options;
  const payload = base?.triggerPayload ? JSON.stringify(base.triggerPayload) : undefined;
  const chain = [...(run.handoffChain ?? []), source.id];
  const handoffs = evaluateBotHandoffs(source, run, result.text, run.handoffDepth ?? 0, { handoffChain: chain, payloadText: payload });
  const { runTurn } = await import("./engine-entry");
  // a handoff from someone else's work is theirs too (runHandoffs in the worker): quoted as theirs, held to Ask
  const trust = base?.handoffTrust;
  for (const handoff of handoffs) {
    const { rule } = handoff;
    const prompt = trust ? `Do what this bot is for.\n\n${callerTextBlock(handoff.prompt, trust.caller)}` : handoff.prompt;
    const target = await store.getConversation(rule.targetBotId);
    if (!target?.bot) continue;
    const model = target.botTriageModel ?? target.botModel;
    const selected = model ? parseModelKey(model) : { provider: base?.provider, model: base?.model };
    const options: RunOptions = {
      ...base, ...selected, mode: stricterMode(stricterMode(run.mode, target.botMode ?? "read"), trust ? "ask" : undefined), research: run.research,
      maxSteps: Math.min(run.maxSteps, target.botMaxSteps ?? 100), origin: "worker", keepBotClaim: true,
      resumeFollowupGuard: true, triggerSource: `handoff:${source.id}`, handoffDepth: (run.handoffDepth ?? 0) + 1,
      handoffChain: chain, triggerFiring: undefined, triggerPayload: undefined,
      ...(target.botModel ? { primaryModel: target.botModel } : {}),
      ...(target.botThinking ? { thinking: target.botThinking } : {}),
      ...(target.botFallbackModel ? { fallbackModel: target.botFallbackModel } : {}),
      ...(target.botTokenBudget !== undefined ? { tokenBudget: target.botTokenBudget } : {}),
    };
    try {
      const child = await runTurn(p, { text: prompt, conversationId: target.id, mustExist: true, options });
      await settleResumedBot(p, store, child.run, child);
    } catch (error) {
      await ensureDeadLetter(p.store, {
        id: `dlq_handoff_${run.id}_${rule.id}`, conversationId: target.id, botTitle: target.title, status: "pending",
        source: `handoff:${source.id}`, prompt: prompt.slice(0, 100_000), error: (error instanceof Error ? error.message : String(error)).slice(0, 2000),
        errorClass: "unknown", failedAt: Date.now(), attempts: 1,
      });
    }
  }
}

async function settleResumedBot(p: AgentPlatform, store: AgentStore, original: Run, result: TurnResult): Promise<TurnResult> {
  if (!result.botClaimKept) return result;
  if (result.botOutcomeUnknown) {
    p.emit({ type: "island", state: "needs", text: "The bot's action outcome is unknown. Check its claim in the bot's settings." });
    return result;
  }
  const run = result.run;
  const trigger = original.resume?.options?.triggerFiring;
  const admission = original.resume?.admission;
  const now = Date.now();
  const dead: DeadLetterEntry | undefined = run.status === "error" && run.triggerSource && !admission?.deadLetterRetry ? {
    id: `dlq_resume_${run.id}`, conversationId: run.conversationId, status: "pending", source: run.triggerSource,
    prompt: run.prompt.slice(0, 100_000), error: (run.error ?? "The bot run failed.").slice(0, 2000),
    errorClass: run.attempts?.at(-1)?.errorClass ?? "unknown", failedAt: now, attempts: 1, lastRunId: run.id,
    ...(trigger ? { triggerId: trigger.id } : {}),
  } : undefined;
  const outcome: BotTriggerOutput = { fired: true, triggered: true, conversationId: run.conversationId, runId: run.id, status: run.status,
    ...(trigger ? { triggerId: trigger.id } : {}), ...(result.text ? { text: result.text.slice(0, 2000) } : {}), ...(dead ? { deadLetterId: dead.id, reason: "error" } : {}) };
  const retry = admission?.deadLetterRetry;
  const previous = retry ? await getDeadLetter(p.store, retry.deadLetterId) : undefined;
  const retryPatch: Partial<DeadLetterEntry> | undefined = retry ? (run.status === "done"
    ? { status: "resolved", attempts: (previous?.attempts ?? 0) + 1, lastRunId: run.id }
    : { status: "pending", attempts: (previous?.attempts ?? 0) + 1, lastRunId: run.id, error: run.error ?? `The run ended as ${run.status}.`, failedAt: now }) : undefined;
  const repair = {
    ...(dead ? { deadLetters: [dead] } : {}),
    ...(admission?.idempotency ? { idempotency: { key: admission.idempotency.key, fireId: admission.idempotency.fireId, at: now, result: outcome } } : {}),
    ...(retry && retryPatch ? { retry: { deadLetterId: retry.deadLetterId, attemptId: retry.attemptId, patch: retryPatch } } : {}),
  };
  let handoffsComplete = false;
  try {
    await appendBotRunLedger(p.store, ledgerEntryFromRun(run, { source: run.triggerSource ?? "ask", ...(trigger ? { triggerId: trigger.id } : {}), text: result.text })).catch(() => undefined);
    const conv = await store.withBotRecordClaim(run.conversationId, () => store.modifyConversation(run.conversationId, (current) => {
      if (!current.bot) return false;
      updateBotHealthAfterRun(current, run, now);
      if (trigger) noteTriggerFired(current, trigger.id, trigger.fireId, run.status, trigger.firedAt);
    }), run.id);
    if (!conv) throw new Error("The bot record could not be updated.");
    await resumedHandoffs(p, store, conv, original, result);
    handoffsComplete = true;
    if (dead) await ensureDeadLetter(p.store, dead);
    if (admission?.idempotency) await recordTriggerIdempotency(p.store, run.conversationId, admission.idempotency.key, now, outcome, { fireId: admission.idempotency.fireId });
    if (retry && retryPatch) await settleRetryingDeadLetter(p.store, retry.deadLetterId, retryPatch, retry.attemptId);
    await clearBotFollowup(p, run);
    if (result.botAcknowledged) {
      if (!await store.releaseRunClaim(run.conversationId, run.id)) throw new Error("The bot claim changed before release.");
    } else if (!await store.sealRunClaim(run.conversationId, run.id, result.botClaimSeal ?? "run_unfinished")) throw new Error("The bot claim changed before it was sealed.");
    return { ...result, botClaimKept: false };
  } catch (error) {
    await store.sealRunClaim(run.conversationId, run.id, "follow_up_failed", { ...(trigger ? { trigger } : {}), reconcile: { at: now, reason: "follow_up_failed", runId: run.id, error: error instanceof Error ? error.message : String(error), ...(handoffsComplete ? { repair } : {}) } }).catch(() => false);
    throw error;
  }
}

/**
 * The last moment a run is known to have been alive: its owner's last heartbeat or the latest step time, whichever is
 * later, and never before it started.
 */
export function lastAlive(run: Pick<Run, "startedAt" | "steps" | "resume">): number {
  let at = run.startedAt;
  if (run.resume) at = Math.max(at, run.resume.heartbeatAt);
  for (const step of run.steps) at = Math.max(at, step.endedAt ?? step.startedAt);
  return at;
}

/**
 * Fence a stale generation using the exact record observed, never a fresh heartbeat. `openSince`: when the view that asks
 * was opened. An owner that wrote after that may only have slept with this computer (`AWAKE_MS`).
 */
export async function findInterruptedRuns(store: AgentStore, now = Date.now(), openSince?: number): Promise<Run[]> {
  const cas = store.kv.compareExchange?.bind(store.kv);
  if (!cas) return [];
  const interrupted: Run[] = [];
  const chats = new Map((await store.listConversations()).map((conv) => [conv.id, conv]));
  const summaries = await store.listRuns();
  const candidates = new Map<string, Pick<RunSummary, "id" | "conversationId" | "status">>(summaries.map(s => [s.id, s]));
  // Recent activity is bounded. A retained chat's unfinished run can still be recovered after it ages out.
  for (const chat of chats.values()) {
    if (!chat.lastRunId || candidates.has(chat.lastRunId)) continue;
    const status = chat.lastStatus;
    if (status === "running" || status === "waiting" || status === "interrupted") {
      // An unfinished deletion stays visible for retry. Respect the same tombstone filter as listRuns.
      if (await store.isDeleted(chat.id)) continue;
      candidates.set(chat.lastRunId, { id: chat.lastRunId, conversationId: chat.id, status });
    }
  }
  for (const summary of candidates.values()) {
    const chat = chats.get(summary.conversationId);
    const unfinishedChat = chat?.lastRunId === summary.id && (chat.lastStatus === "running" || chat.lastStatus === "waiting" || chat.lastStatus === "interrupted");
    if (summary.status !== "running" && summary.status !== "waiting" && summary.status !== "interrupted" && !unfinishedChat) continue;
    try {
      const run = await store.getRun(summary.id);
      if (!run?.resume || run.conversationId !== summary.conversationId) continue;
      if (run.status === "interrupted") {
        const conv = await store.getConversation(run.conversationId);
        if (summary.status !== run.status || (conv?.lastRunId === run.id && (conv.lastStatus !== run.status || conv.executionOwner?.generation !== run.resume.generation))) {
          await publishStatus(store, run);
          interrupted.push(run);
        }
        continue;
      }
      if (run.status !== "running" && run.status !== "waiting") {
        await store.refreshRunIndex(run.id);
        await store.modifyConversation(run.conversationId, (conv) => {
          if (conv.lastRunId !== run.id || (conv.lastStatus !== "running" && conv.lastStatus !== "waiting" && conv.lastStatus !== "interrupted")) return false;
          conv.lastStatus = run.status;
          conv.doneAt = run.endedAt;
          if (run.endedAt) conv.updatedAt = Math.max(conv.updatedAt, run.endedAt);
        });
        interrupted.push(run);
        continue;
      }
      if (summary.status !== run.status) await store.refreshRunIndex(run.id);
      if (now - run.resume.heartbeatAt <= OWNER_TIMEOUT_MS) continue;
      // The view's own run is at work, however long this computer slept: its next heartbeat is on the way.
      if (run.resume.ownerId === OWNER_ID && atWork.get(store.kv)?.has(run.id)) continue;
      if (openSince !== undefined && run.resume.heartbeatAt >= openSince && !ownerIsGone(store.kv, run.id, run.resume.heartbeatAt)) continue;
      // The run ended when its owner was last seen, not when the loss was noticed: the silence after it is not run time.
      // Its steps keep their state: resuming reads a step still waiting on a request, and discarding says how each was left.
      const next: Run = { ...run, status: "interrupted", reason: "interrupted", endedAt: lastAlive(run), resume: { ...run.resume, generation: run.resume.generation + 1 } };
      if (!await cas(K.run(run.id), run, next)) continue;
      await publishStatus(store, next);
      interrupted.push(next);
    } catch {
      // A chat read or repair can fail independently. Leave it for a later scan, not the other chats.
    }
  }
  return interrupted;
}

/**
 * The host cannot query an external agent for a definitive outcome. Ask before claiming, so an
 * unanswered question leaves the exact interrupted record available for inspection or discard.
 * A model that Mini only asks for words cannot have acted: its lost reply is simply asked for again.
 * Older checkpoints have no attempt ID but may have saved model or agent steps past the boundary.
 */
async function reconcileProvider(p: AgentPlatform, run: Run & { resume: ResumePoint }, signal?: AbortSignal) {
  const point = run.resume;
  const observed = run.steps.slice(point.stepIndex).filter(s => s.kind === "model" || s.kind === "agent");
  // An older local agent could already be running before it saved its first report.
  if (!point.providerAttempt && !observed.length && !(run.provider?.startsWith("acp_") && !point.turn)) return run;
  const reports = observed.filter(s => s.kind === "agent");
  // Outside agents are registered under acp_*. A call that names no provider went to the host's own choice, which may be one.
  const asked = point.providerAttempt?.provider;
  if (asked && !asked.startsWith("acp_") && !reports.length && point.providerAttempt?.state === "dispatched") {
    const resume = { ...point };
    delete resume.providerAttempt;
    delete resume.turn;
    return { ...run, resume };
  }
  const last = reports.at(-1);
  const detail = last ? ` The last external action was reported as ${last.status}. Review its details in the run.` : "";
  const prompt = `The provider turn stopped before Mini saved a complete reply. Its outcome is unknown.${detail} Check for changes outside Mini. Retrying could repeat work. If it already ran, keep this run interrupted and discard it after review.`;
  if (!p.ask || signal?.aborted) throw new ResumeDecisionRequired(prompt);
  const answer = await p.ask(run.id, {
    prompt, allowText: false,
    choices: [{ id: "hold", label: "Keep interrupted" }, { id: "retry", label: "I checked. Retry this turn" }],
  }, () => {}, signal);
  if (answer.status !== "answered" || answer.choiceId !== "retry" || signal?.aborted) throw new ResumeDecisionRequired(prompt);

  // Preserve the observed work, without treating an incomplete stream as a model answer.
  const steps = [...run.steps.slice(0, point.stepIndex), ...observed];
  const segments = run.segments.slice(0, point.segmentIndex);
  // A Customs stop is the loop's own row, not provider output. The loop deduplicates it by its saved step.
  const markers = new Set(run.segments.slice(point.segmentIndex).flatMap(s => s.type === "step" ? [s.stepId] : []));
  for (const step of observed) {
    const border = step.kind === "model" && step.action === "customs" && step.status === "ok" && step.customs && markers.has(step.id);
    if (step.kind === "agent" || border) segments.push({ type: "step", stepId: step.id });
  }
  segments.push({ type: "notice", kind: "info", text: "The earlier provider turn had an unknown outcome. You reviewed it and chose to retry." });
  const resume = { ...point, stepIndex: steps.length, segmentIndex: segments.length };
  delete resume.providerAttempt;
  delete resume.turn;
  return { ...run, steps, segments, resume };
}

/**
 * Whether the claim on a bot is this cut-off run's own, and the run may take it over and go on. Only for the person's own message to
 * the bot, as for any chat: its record was fenced when it was found cut off (`findInterruptedRuns`), and each step it was in the
 * middle of is settled from the host's receipts or by asking (core/after-restart.ts). A firing, an unfinished follow-up, a sealed
 * claim and a request that none of its steps names keep the explicit recovery (`AgentStore.recoverBotLock`).
 */
export function ownClaim(p: Pick<AgentPlatform, "callOutcome">, claim: BotClaim, run: Run): boolean {
  if (claim.id !== run.id || run.origin !== "ui" || run.triggerSource || run.parentRunId || run.mail || run.resume?.admission) return false;
  if (claim.sealed || claim.reconcile || claim.recovering || claim.trigger || claim.admission || claim.initialRun || claim.kind) return false;
  const asked = new Set(run.steps.flatMap((s) => (s.status === "waiting" && s.request ? [s.request] : [])));
  const cut = (run.resume?.pendingTools ?? []).filter((t) => !t.result);
  // `unnamed:<action>:<id>`: a call that was on its way. The host's receipt says what became of it.
  return (claim.unresolvedRequests ?? []).every((r) => asked.has(r) || (!!p.callOutcome && cut.some((t) => r.startsWith(`unnamed:${t.action}:`))));
}

/** The person's message that this cut-off run answers is in the chat with it, so its copy among the unsent ones goes. */
export async function settleSent(store: AgentStore, run: Pick<Run, "id" | "conversationId">): Promise<void> {
  const conv = await store.getConversation(run.conversationId);
  const at = conv?.items.findIndex((i) => i.kind === "run" && i.runId === run.id) ?? -1;
  if (!conv?.bot || at < 1 || conv.items[at - 1]?.kind !== "user") return;
  const mine = (q: Queued) => q?.admitted === run.id && !q.transfer;
  const kept = await store.kv.get<unknown>(K.outbox(conv.id));
  if (Array.isArray(kept) && (kept as Queued[]).some(mine)) await store.updateOutbox<Queued>(conv.id, (items) => items.filter((q) => !mine(q)));
}

/** Claim the interrupted generation and continue the original run with its original limits. */
export async function resumeRun(p: AgentPlatform, runId: string, input: { options?: Partial<RunOptions>; signal?: AbortSignal; byItself?: boolean; onRun?: (run: Run, conv: Conversation) => void } = {}) {
  const store = new AgentStore(p.store);
  const cas = p.store.compareExchange?.bind(p.store);
  if (!cas) throw new Error("Atomic storage is required to resume a run safely.");
  const run = await store.getRun(runId);
  if (!run?.resume || run.status !== "interrupted") throw new Error("This run is not available to resume.");
  // The portal may already have granted a different attempt ownership. The ordinary Resume
  // path has no task renewal loop, even when this device still owns the local chat.
  if (run.work || run.resume.options?.work) throw new Error("Return to the task to check its claim and start it again after reviewing any changes.");
  const conv = await store.getConversation(run.conversationId);
  if (!conv || conv.lastRunId !== runId) throw new Error("This chat has changed since the interruption; the run cannot replace its newer history.");
  const claim = conv.bot ? await p.store.get<BotClaim>(K.lock(conv.id)) : undefined;
  if (claim && !ownClaim(p, claim, run)) throw new Error("Recover the bot's existing claim and any pending approvals before resuming this run.");
  const stoppedBeforeClaim = (): TurnResult => ({ run, conversation: conv, text: "" });
  const actions = await p.listTools();
  if (input.signal?.aborted) return stoppedBeforeClaim();
  if (!p.ask && !p.callOutcome && (run.resume.pendingTools ?? []).some((tool) => !tool.result && tool.state === "dispatched" && !readOnly(tool, actions))) {
    throw new Error("This host cannot ask what to do with the interrupted action.");
  }
  const options: RunOptions = { ...run.resume.options, ...input.options, mode: run.mode, research: run.research, maxSteps: run.maxSteps };
  await verifiedResumeSkills(p, run, chatScope(conv, options));
  if (input.signal?.aborted) return stoppedBeforeClaim();
  const reviewed = await reconcileProvider(p, { ...run, resume: run.resume }, input.signal);
  // Stop during read-only preparation must not consume the recoverable checkpoint.
  if (input.signal?.aborted) return stoppedBeforeClaim();
  const next: Run = { ...reviewed, status: "running", reason: undefined, endedAt: undefined, resume: { ...reviewed.resume, ownerId: OWNER_ID, generation: run.resume.generation + 1, heartbeatAt: Date.now(), ownerView: input.options?.ownerView, cutAt: lastAlive(run), byItself: input.byItself ? countGoOn(run) : undefined } };
  if (!await cas(K.run(runId), run, next)) throw new Error("Another owner already took this run.");
  try {
    await publishStatus(store, next);
    const { runTurn } = await import("./engine-entry");
    if (options.keepBotClaim) options.resumeFollowupGuard = true;
    if (!input.options?.permissionRules && conv.permissionRules) options.permissionRules = conv.permissionRules;
    const admission = run.resume.admission;
    if (admission) options.admission = { record: admission, admit: async (id) => {
      if (admission.idempotency) await admitTriggerIdempotency(p.store, run.conversationId, admission.idempotency.key, admission.idempotency.fireId, id, Date.now());
      if (admission.deadLetterRetry) await admitDeadLetterRetry(p.store, admission.deadLetterRetry.deadLetterId, admission.deadLetterRetry.attemptId, id);
    } };
    const result = await runTurn(p, { text: run.prompt, conversationId: run.conversationId, mustExist: true, runId, options, resume: next, ...(claim ? { ownClaim: claim } : {}), signal: input.signal, onRun: input.onRun });
    return await settleResumedBot(p, store, run, result);
  } catch (error) {
    const current = await store.getRun(runId);
    if (current?.resume?.ownerId === OWNER_ID && current.resume.generation === next.resume!.generation && (current.status === "running" || current.status === "waiting")) {
      const interrupted: Run = { ...current, status: "interrupted", reason: "interrupted", endedAt: Date.now(), resume: { ...current.resume, generation: current.resume.generation + 1 } };
      if (await cas(K.run(runId), current, interrupted)) await publishStatus(store, interrupted);
    }
    throw error;
  }
}

/** The helpers a discarded run had started end with it: nobody else ends their records, and nobody waits for what they asked. */
async function endHelpers(store: AgentStore, root: Run, endedAt: number): Promise<string[]> {
  const ended = new Set([root.id]), listed = await store.listRuns().catch(() => []);
  const below = async (starter: Run): Promise<void> => {
    // A helper gets its place in the list of runs a while after it starts: until then only its starter's record names it.
    const started = [
      ...starter.steps.flatMap((s) => [s.subRunId, ...(s.children ?? []).map((c) => c.subRunId)]), ...(starter.childJobs ?? []).map((j) => j.runId),
      ...listed.flatMap((r) => (r.parentRunId === starter.id ? [r.id] : [])),
    ];
    for (const id of started) {
      if (!id || ended.has(id)) continue;
      const run = await store.getRun(id).catch(() => undefined);
      if (!run || (run.status !== "running" && run.status !== "waiting")) continue;
      ended.add(id);
      const steps = run.steps.map((s) => s.status === "running" || s.status === "waiting" ? { ...s, status: "stopped" as const, endedAt, error: "Interrupted before its result was recorded." } : s);
      await store.saveRun({ ...run, status: "stopped", reason: "stopped", endedAt, steps }).catch(() => undefined);
      await below(run);
    }
  };
  await below(root);
  return [...ended];
}

/** `p`: the host, which then takes the run's open requests and questions out of the ones that wait for the person. */
export async function discardInterruptedRun(store: AgentStore, runId: string, p?: Pick<AgentPlatform, "endTask">): Promise<Run> {
  const cas = store.kv.compareExchange?.bind(store.kv);
  if (!cas) throw new Error("Atomic storage is required to discard a run safely.");
  const run = await store.getRun(runId);
  if (!run?.resume || run.status !== "interrupted") throw new Error("This run is not interrupted.");
  const endedAt = Date.now();
  const unknown = new Set((run.resume.pendingTools ?? [])
    .filter((tool) => tool.state === "dispatched" && !tool.result).map((tool) => tool.toolUseId));
  const steps = run.steps.map((step): Run["steps"][number] => {
    if (step.status !== "running" && step.status !== "waiting") return step;
    const error = step.kind === "agent" || (step.kind === "model" && run.resume?.providerAttempt)
      ? "Discarded while the provider's outcome was unknown. Check for external changes."
      : step.status === "waiting" && step.request
      ? "Discarded while waiting for approval. Check the original approval separately."
      : step.toolUseId && unknown.has(step.toolUseId)
        ? "Discarded after dispatch. The outcome is unknown; check whether the action ran."
        : "Discarded before this step finished.";
    return { ...step, status: "stopped", endedAt, error };
  });
  const next: Run = { ...run, steps, status: "stopped", reason: "discarded", endedAt, resume: { ...run.resume, generation: run.resume.generation + 1 } };
  if (!await cas(K.run(runId), run, next)) throw new Error("This run changed before it could be discarded.");
  await dropPictures(store.kv, runId).catch(() => undefined);
  await publishStatus(store, next);
  for (const id of await endHelpers(store, run, endedAt)) await p?.endTask?.(id).catch(() => undefined);
  return next;
}

provideResume({ resumeRun });
