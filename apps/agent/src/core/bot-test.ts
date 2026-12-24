// The Bot Test Bench: run a bot once against a sandbox, see what it would do, and change nothing.
//
// The run goes to a copy-on-write view of storage: reads fall through to the real store, every write (the chat, the run,
// the run index, the bot's claim, its working memory) stays in memory and is dropped afterwards. Writes to apps are
// simulated (`dryRun`), and an action that declares a side effect is answered with a dry-run receipt even if the loop
// would have sent it. The real bot's chat, health, rate-limit and idempotency ledgers and `bot-mem:<id>` are never
// touched; nothing is shown in the person's views (events are not forwarded) and the bot is never asked anything.
import { parseTriggerPayload, previewBotHandoffs, selectTrigger } from "./bot-engine";
import { botMemoryKey, botStateKey, flattenBotMemory, readBotMemoryDoc } from "./bot-state";
import { runAnswerText } from "./bot-ledger";
import { stricterMode } from "./guard";
import { refuseOutsideAgent } from "./rehearsal";
import { loadEngine } from "./session";
import { classifyActionRisk, simulateDryRunTool } from "./permissions";
import { AgentStore, K } from "./store";
import { isWorkStep } from "./work-step";
import type {
  ActionInfo,
  AgentPlatform,
  BotMemoryDoc,
  BotTestCase,
  BotTestInput,
  BotTestOutput,
  Conversation,
  KvStore,
  ModelMessage,
  Run,
  RunOptions,
  Step,
} from "./types";
import { BOT_STATE_SET, ESCALATE_MODEL, FINISH_QUIET_CHECK } from "./virtual-names";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
/** The loop takes bot state as one JSON object of at most 4 KB. */
const MAX_LEGACY_STATE_BYTES = 4096;

/** Storage that reads through to `base` and keeps every write to itself. */
export class SandboxKv implements KvStore {
  private readonly local = new Map<string, { v: unknown }>();
  constructor(private readonly base: KvStore) {}
  async get<T = unknown>(key: string): Promise<T | undefined> {
    const hit = this.local.get(key);
    if (hit) return copy(hit.v) as T | undefined;
    return this.base.get<T>(key);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.local.set(key, { v: copy(value) });
  }
  async delete(key: string): Promise<void> {
    this.local.set(key, { v: undefined });
  }
  async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    const cur = await this.get(key);
    if (JSON.stringify(cur) !== JSON.stringify(expected)) return false;
    this.local.set(key, { v: copy(replacement) });
    return true;
  }
  /** Keys written in the sandbox. */
  writtenKeys(): string[] {
    return [...this.local.keys()];
  }
}

/** A platform whose writes stay in `kv`, whose app writes are only simulated, and that shows and asks nothing. */
export function sandboxPlatform(p: AgentPlatform, kv: SandboxKv): AgentPlatform {
  let catalog: Promise<ActionInfo[]> | undefined;
  const infoOf = async (id: string) => (await (catalog ??= p.listTools().catch(() => [] as ActionInfo[]))).find((a) => a.id === id);
  const overrides: Partial<Record<keyof AgentPlatform, unknown>> = {
    store: kv,
    personStore: undefined,
    runHookCommand: undefined,
    ask: undefined,
    askBudget: undefined,
    endTask: undefined,
    // Real work on the person's files and skills, whoever asks for it: a sub-agent's own worktree, a command left running.
    createWorktree: undefined,
    saveSkill: undefined,
    updateSkill: undefined,
    resetSkill: undefined,
    removeSkill: undefined,
    ...(p.bgStart ? { bgStart: async () => { throw new Error("Dry run: no background command was started."); }, bgKill: async () => { throw new Error("Dry run: no background command was stopped."); } } : {}),
    emit: () => undefined,
    invoke: async (...args: Parameters<AgentPlatform["invoke"]>) => {
      const [action, input] = args;
      const info = await infoOf(action);
      // Defense in depth: only an action declared free of side effects reaches the host from a test.
      if (info?.sideEffect !== "none") return simulateDryRunTool(action, input, classifyActionRisk(action, info, input));
      return p.invoke(...args);
    },
  };
  // Defined, not assigned: the platform may expose some of these as getters only.
  const sandbox = Object.create(p) as AgentPlatform;
  for (const [k, value] of Object.entries(overrides)) Object.defineProperty(sandbox, k, { value, writable: true, enumerable: true, configurable: true });
  return sandbox;
}

/** The test case, input fields given win over it. */
function withTestCase(input: BotTestInput, tc: BotTestCase | undefined): BotTestInput {
  if (!tc) return input;
  return {
    ...input,
    triggerId: input.triggerId ?? tc.triggerId,
    kind: input.kind ?? tc.kind,
    event: input.event ?? tc.event,
    prompt: input.prompt ?? tc.prompt,
    payload: input.payload ?? tc.payload,
  };
}

function toolUses(history: ModelMessage[]): { name: string; input: unknown }[] {
  const out: { name: string; input: unknown }[] = [];
  for (const m of history) {
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    for (const b of m.content) if (b.type === "tool_use") out.push({ name: b.name, input: b.input });
  }
  return out;
}

function applyPatch(state: Record<string, unknown>, patch: unknown): void {
  if (!isObj(patch)) return;
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete state[k];
    else state[k] = copy(v);
  }
}

function changedKeysOf(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).sort();
}

function isSimulated(s: Step): boolean {
  return s.simulated === true || (isObj(s.output) && s.output.dryRun === true);
}

function seedDoc(state: Record<string, unknown>, prior: BotMemoryDoc, now: number): BotMemoryDoc {
  const keys: BotMemoryDoc["keys"] = {};
  for (const [k, v] of Object.entries(state)) {
    if (k === "_seen") continue;
    keys[k] = { value: copy(v), updatedAt: prior.keys[k]?.updatedAt ?? now, ...(prior.keys[k]?.kind ? { kind: prior.keys[k]!.kind } : {}) };
  }
  return { v: 2, keys, ...(prior.seen ? { seen: copy(prior.seen) } : {}), updatedAt: now };
}

function stoppedOutput(base: Omit<BotTestOutput, "status" | "trace" | "proposedMutations" | "stateDiff" | "handoffPreview" | "metrics" | "text">, before: Record<string, unknown>, startedAt: number, now: number): BotTestOutput {
  return {
    ...base,
    status: "stopped",
    trace: [],
    proposedMutations: [],
    stateDiff: { before, after: copy(before), changedKeys: [] },
    handoffPreview: [],
    metrics: { durationMs: Math.max(0, now - startedAt), steps: 0, tokens: { inputTokens: 0, outputTokens: 0 } },
    text: "",
  };
}

/**
 * Run a bot once in the sandbox and report what it would do: the trigger it selects (or why none does), the steps it
 * takes, the writes it would make, how its working memory would change, the handoffs that would fire, whether its
 * triage model escalated, the test case's assertions, and what it cost. Never mutates the real bot. `onRun` is given the
 * run itself, which is kept nowhere, for a caller that judges it (core/bot-check.ts).
 */
export async function runBotSandboxTest(p: AgentPlatform, conv: Conversation, input: BotTestInput, baseOpts: Partial<RunOptions> = {}, signal?: AbortSignal, onRun?: (run: Run) => void): Promise<BotTestOutput> {
  const now = () => (p.now ? p.now() : Date.now());
  const startedAt = now();
  const clone = copy(conv);
  const testCase = input.testCaseId ? clone.botTestCases?.find((t) => t.id === input.testCaseId) : undefined;
  const effective = withTestCase(input, testCase);
  const priorDoc = await readBotMemoryDoc(p.store, conv.id, startedAt);
  const before: Record<string, unknown> = { ...flattenBotMemory(priorDoc), ...(isObj(effective.stateOverlay) ? copy(effective.stateOverlay) : {}) };
  const runId = p.newId ? p.newId("test") : `test_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const parsedPayload = parseTriggerPayload(effective.payload);
  const payloadText = parsedPayload.ok && parsedPayload.value ? JSON.stringify(parsedPayload.value) : undefined;
  const override = typeof effective.prompt === "string" && effective.prompt.trim() ? effective.prompt.trim() : undefined;

  let selected = selectTrigger(clone, { triggerId: effective.triggerId, kind: effective.kind, event: effective.event, payload: effective.payload, prompt: effective.prompt });
  let filterReason: string | undefined;
  if (!selected.ok) {
    filterReason = selected.reason;
    const head = { runId, botId: conv.id, dryRun: true as const, triggerMatched: false, ...(effective.triggerId ? { triggerId: effective.triggerId } : {}), filterReason, renderedPrompt: "" };
    if (!override) {
      const out = stoppedOutput(head, before, startedAt, now());
      if (testCase?.expect) out.assertions = evaluateBotAssertions(testCase.expect, out);
      return out;
    }
    // A forced prompt runs anyway, as an ad-hoc firing, and says the trigger did not match.
    selected = selectTrigger(clone, { prompt: override, payload: effective.payload, event: effective.event });
    if (!selected.ok) return stoppedOutput(head, before, startedAt, now());
  }
  const trigger = selected.trigger;
  const { hooks: _h, control: _c, parent: _p, ...rest } = baseOpts;
  const model = rest.model ?? effective.model;
  // Said instead of a result: a report of what it "would" write, about a test that never ran, would read as a pass.
  await refuseOutsideAgent(p, rest.provider, model);

  // ---- the sandbox: the clone and the overlaid memory are what the run sees; nothing it writes leaves it.
  const kv = new SandboxKv(p.store);
  await kv.set(K.conv(conv.id), clone);
  await kv.delete(K.lock(conv.id));
  const seeded = seedDoc(before, priorDoc, startedAt);
  await kv.set(botMemoryKey(conv.id), seeded);
  const legacy = Object.fromEntries(Object.entries(before).filter(([k]) => k !== "_seen"));
  const legacyBytes = new TextEncoder().encode(JSON.stringify(legacy)).byteLength;
  if (Object.keys(legacy).length && legacyBytes <= MAX_LEGACY_STATE_BYTES) await kv.set(botStateKey(conv.id), legacy);
  else await kv.delete(botStateKey(conv.id));
  const sandbox = sandboxPlatform(p, kv);

  const options: RunOptions = {
    research: false,
    maxSteps: clone.botMaxSteps ?? 25,
    origin: "worker",
    ...rest,
    ...(model ? { model } : {}),
    // The bot's own mode, never looser than the caller's (the person's setting).
    mode: rest.mode ? stricterMode(rest.mode, clone.botMode ?? "read") : clone.botMode ?? "read",
    dryRun: true,
    ephemeral: true,
    memory: false,
    rememberTasks: false,
    botStateOverlay: copy(before),
    triggerSource: "test",
  };
  const historyStart = clone.history.length;
  let run: Run | undefined;
  let text = "";
  let history: ModelMessage[] = [];
  let error: string | undefined;
  try {
    const r = await (await loadEngine()).runTurn(sandbox, { text: selected.renderedPrompt, conversationId: conv.id, mustExist: true, options, signal });
    run = r.run;
    onRun?.(r.run);
    text = r.text ?? runAnswerText(r.run);
    history = r.conversation.history.slice(historyStart);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const endedAt = now();

  // ---- working memory: what the sandbox kept, plus every patch the run asked for (a dry run saves none of them).
  const after: Record<string, unknown> = copy(before);
  const sandboxDoc = await kv.get<BotMemoryDoc>(botMemoryKey(conv.id));
  if (sandboxDoc && JSON.stringify(sandboxDoc) !== JSON.stringify(seeded) && isObj(sandboxDoc.keys)) {
    for (const k of Object.keys(after)) delete after[k];
    Object.assign(after, flattenBotMemory(sandboxDoc));
  }
  const uses = toolUses(history);
  for (const u of uses) {
    if (u.name === BOT_STATE_SET && isObj(u.input)) applyPatch(after, u.input.patch);
    if (u.name === FINISH_QUIET_CHECK && isObj(u.input)) applyPatch(after, u.input.statePatch);
  }

  const steps = run?.steps ?? [];
  const trace: BotTestOutput["trace"] = steps.map((s) => ({
    stepId: s.id,
    title: s.title,
    ...(s.action ? { action: s.action } : {}),
    ...(s.risk ? { risk: s.risk } : {}),
    status: s.status,
    durationMs: Math.max(0, (s.endedAt ?? endedAt) - s.startedAt),
    ...(isSimulated(s) ? { simulated: true } : {}),
    ...(s.summary ? { summary: s.summary } : {}),
    ...(s.diff ? { diff: s.diff } : {}),
  }));
  const proposedMutations: BotTestOutput["proposedMutations"] = steps
    .filter((s) => s.kind === "tool" && !!s.action && (isSimulated(s) || (s.risk !== undefined && s.risk !== "read")))
    .map((s) => ({ stepId: s.id, action: s.action!, title: s.title, input: s.input, ...(s.diff ? { diff: s.diff } : {}) }));

  const escalateUse = uses.find((u) => u.name === ESCALATE_MODEL);
  const escalated = !!run && (Boolean(run.escalatedAt) || !!escalateUse || run.steps.some((s) => s.action === ESCALATE_MODEL || s.virtualKind === "escalate"));
  const triageModel = clone.botTriageModel;
  const finalModel = escalated ? clone.botModel ?? baseOpts.primaryModel ?? run?.model : run?.model ?? options.model;
  const reason = run?.escalationReason ?? (escalateUse && isObj(escalateUse.input) && typeof escalateUse.input.reason === "string" ? escalateUse.input.reason.slice(0, 500) : undefined);

  const botTitles: Record<string, string> = {};
  const reader = new AgentStore(p.store);
  for (const rule of clone.botHandoffs ?? []) {
    if (!rule?.targetBotId || botTitles[rule.targetBotId]) continue;
    const target = await reader.getConversation(rule.targetBotId).catch(() => undefined);
    if (target?.title) botTitles[rule.targetBotId] = target.title;
  }
  const handoffPreview = run ? previewBotHandoffs(clone, run, text, { payloadText, botTitles, handoffChain: [conv.id], handoffDepth: 0 }) : [];

  const out: BotTestOutput = {
    runId: run?.id ?? runId,
    botId: conv.id,
    dryRun: true,
    status: run?.status ?? "error",
    triggerMatched: !filterReason,
    ...(trigger ? { triggerId: trigger.id, triggerLabel: trigger.label } : effective.triggerId ? { triggerId: effective.triggerId } : {}),
    ...(filterReason ? { filterReason } : {}),
    renderedPrompt: selected.renderedPrompt,
    ...(triageModel || escalated ? { triage: { ...(triageModel ? { triageModel } : {}), ...(finalModel ? { finalModel } : {}), escalated, ...(reason ? { reason } : {}) } } : {}),
    trace,
    proposedMutations,
    stateDiff: { before, after, changedKeys: changedKeysOf(before, after) },
    handoffPreview,
    metrics: {
      durationMs: Math.max(0, (run?.endedAt ?? endedAt) - (run?.startedAt ?? startedAt)),
      steps: steps.filter(isWorkStep).length,
      tokens: { inputTokens: run?.tokens.inputTokens ?? 0, outputTokens: run?.tokens.outputTokens ?? 0 },
    },
    text,
    ...(error || run?.error ? { error: error ?? run?.error } : {}),
  };
  if (testCase?.expect) out.assertions = evaluateBotAssertions(testCase.expect, out);
  return out;
}

/** Check a test case's expectations against a Test Bench result. Matching is case-insensitive. */
export function evaluateBotAssertions(expectSpec: BotTestCase["expect"] | undefined, out: Pick<BotTestOutput, "text" | "status" | "triggerMatched" | "proposedMutations" | "metrics" | "filterReason">): NonNullable<BotTestOutput["assertions"]> {
  const checks: { label: string; ok: boolean; detail?: string }[] = [];
  const lower = (out.text ?? "").toLowerCase();
  checks.push({ label: "trigger matched", ok: out.triggerMatched, ...(out.triggerMatched ? {} : { detail: `not selected: ${out.filterReason ?? "unknown"}` }) });
  checks.push({ label: "run did not fail", ok: out.status !== "error", ...(out.status === "error" ? { detail: "the run ended with an error" } : {}) });
  for (const want of expectSpec?.contains ?? []) {
    if (typeof want !== "string" || !want.trim()) continue;
    const ok = lower.includes(want.trim().toLowerCase());
    checks.push({ label: `contains "${want}"`, ok, ...(ok ? {} : { detail: "not found in the answer" }) });
  }
  for (const avoid of expectSpec?.notContains ?? []) {
    if (typeof avoid !== "string" || !avoid.trim()) continue;
    const ok = !lower.includes(avoid.trim().toLowerCase());
    checks.push({ label: `does not contain "${avoid}"`, ok, ...(ok ? {} : { detail: "found in the answer" }) });
  }
  if (typeof expectSpec?.maxSteps === "number") {
    const ok = out.metrics.steps <= expectSpec.maxSteps;
    checks.push({ label: `at most ${expectSpec.maxSteps} steps`, ok, detail: `${out.metrics.steps} step${out.metrics.steps === 1 ? "" : "s"}` });
  }
  if (expectSpec?.noMutations) {
    const ok = out.proposedMutations.length === 0;
    checks.push({ label: "proposes no changes", ok, ...(ok ? {} : { detail: out.proposedMutations.map((m) => m.action).join(", ") }) });
  }
  return { passed: checks.every((c) => c.ok), checks };
}
