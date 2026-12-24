// "Check this change" (run-health design, section 10): before a bot's edit is saved, its recent real inputs are run again on
// the bot as saved and as edited, side by side, and nothing is changed.
//
// Every run goes through the Test Bench (`runBotSandboxTest`): storage is copy-on-write, writes, mail, memory and background
// commands are only simulated, and configured hook commands are never loaded. A dry run is never stamped, counted or alerted on.
// This file decides which inputs are worth running and says why the others are not; it stores nothing.
import { matchTriggerFilter, parseTriggerPayload, selectTrigger } from "./bot-engine";
import { ledgerEntryFromRun, listBotRunLedger, readBotRunPayload } from "./bot-ledger";
import { runBotSandboxTest } from "./bot-test";
import { CHECK_LIMITS, type CheckSide, estimateRuns, runSide } from "./check-side";
import type { PriceTable } from "./pricing";
import { refuseOutsideAgent } from "./rehearsal";
import { parseModelKey } from "./tools";
import type { AgentPlatform, BotRunEntry, BotTestInput, BotTrigger, Conversation, KvStore, Run, RunOptions, Usage } from "./types";

/** How far back the ledger is looked through for inputs that differ. */
const LOOK_BACK = 60;
/** How many of the latest messages in its chat are looked through as well. */
const CHAT_BACK = 20;

type Input = Omit<BotTestInput, "botId">;

/** What a bot was once given: a firing of one of its triggers with the payload it had, or the words it was sent. */
export interface PastInput {
  /** The run it came from, or the test case. */
  id: string;
  input: Input;
  /** The trigger's or test case's name; absent for words the bot was sent. */
  label?: string;
  at?: number;
  /** What came with it, as text, to look at. */
  given?: string;
  /** What the real run used, for the estimate. */
  tokens?: Usage;
  escalated?: boolean;
}

/** Why an input is not run on both sides. `filtered`, `disabled` and `not_found` are what the edited bot says to it. */
export type LeftOut = "filtered" | "disabled" | "not_found" | "only_edited";
export interface CheckInput extends PastInput {
  /** The input as each side takes it (an edited trigger is a new one, with an id of its own). */
  next: Input;
  leftOut?: LeftOut;
}
export type NoBotCheck = "no_inputs" | "not_touched" | "nothing_changed";
export type BotCheckPlan = { ok: true; inputs: CheckInput[]; from: "runs" | "cases" } | { ok: false; reason: NoBotCheck };

/** What a run of the bot goes by, apart from its triggers. Its limits per hour, its handoffs and its face change no answer. */
const RUN_FIELDS = ["botRole", "botInstructions", "botPersona", "botMode", "botModel", "botTriageModel", "botFallbackModel", "botThinking", "botMaxSteps", "botTokenBudget", "botAllowedActions", "botSkills"] as const satisfies readonly (keyof Conversation)[];

function runSettings(c: Conversation): string {
  // Saving writes an empty value where the bot had none, and the role every bot starts with.
  const empty = (v: unknown) => v === undefined || v === "" || (Array.isArray(v) && !v.length);
  return JSON.stringify(RUN_FIELDS.map((k) => (empty(c[k]) ? (k === "botRole" ? "Assistant" : null) : c[k])));
}

/** What a check of this bot depends on, as text: two that are equal give the same check. When a trigger last fired is not part of it. */
export function checkKey(c: Conversation): string {
  return `${runSettings(c)}${JSON.stringify((c.botTriggers ?? []).map((t) => [t.id, t.kind, t.enabled, t.eventTopic, t.filter, t.prompt, t.stopCondition, t.label, t.createdBy]))}`;
}

/**
 * The input as the edited bot takes it. A trigger is changed by deleting it and adding another, so an input whose trigger is gone
 * goes to a new one that listens for the same thing.
 */
function forEdited(input: Input, saved: Conversation, edited: Conversation): Input {
  const was = input.triggerId ? saved.botTriggers?.find((t) => t.id === input.triggerId) : undefined;
  if (!was || edited.botTriggers?.some((t) => t.id === was.id)) return input;
  const added = (edited.botTriggers ?? []).filter((t) => t.kind === was.kind && t.eventTopic === was.eventTopic && !saved.botTriggers?.some((x) => x.id === t.id));
  const payload = parseTriggerPayload(input.payload);
  const heir: BotTrigger | undefined = added.find((t) => t.enabled && matchTriggerFilter(t.filter, payload.ok ? payload.value : undefined)) ?? added[0];
  return heir ? { ...input, triggerId: heir.id } : input;
}

/** How an input fits the two bots: run on both, said and not run, or of no use here because neither runs on it or nothing about it changes. */
export function fitInput(past: PastInput, saved: Conversation, edited: Conversation): CheckInput | "neither" | "not_touched" {
  const next = forEdited(past.input, saved, edited);
  const [a, b] = [selectTrigger(saved, past.input), selectTrigger(edited, next)];
  if (!a.ok) return b.ok ? { ...past, next, leftOut: "only_edited" } : "neither";
  if (!b.ok) return { ...past, next, leftOut: b.reason };
  return runSettings(saved) === runSettings(edited) && a.renderedPrompt === b.renderedPrompt ? "not_touched" : { ...past, next };
}

/** What a ledger row's run was given, or undefined when that is no longer known in full. */
async function pastInput(store: KvStore, saved: Conversation, e: BotRunEntry, getRun: (id: string) => Promise<Run | undefined>): Promise<PastInput | undefined> {
  const base = { id: e.runId, at: e.at, tokens: e.tokens, ...(e.escalated ? { escalated: true } : {}) };
  if (e.triggerId) {
    const trigger = saved.botTriggers?.find((t) => t.id === e.triggerId);
    if (!trigger) return undefined;
    const payload = e.payloadRef ? await readBotRunPayload(store, e.runId) : undefined;
    // Its payload is no longer kept, or was too large to keep: without it this is another input.
    if (!payload && (e.payloadPreview || (trigger.kind !== "schedule" && (await getRun(e.runId))?.prompt?.includes("<trigger_event")))) return undefined;
    return { ...base, input: { triggerId: trigger.id, ...(payload ? { payload } : {}) }, label: trigger.label, ...(payload ? { given: payload } : {}) };
  }
  // The run's own words, which hold what came with them.
  const prompt = (await getRun(e.runId))?.prompt?.trim();
  // What was attached is not in the words.
  const at = saved.items.findIndex((i) => i.kind === "run" && i.runId === e.runId);
  const asked = saved.items[at - 1];
  if (!prompt || (asked?.kind === "user" && asked.attachments?.length)) return undefined;
  return { ...base, input: { prompt }, given: prompt };
}

/** The bot's latest runs that a person started by writing in its chat, which the ledger does not hold: it is for runs that start on their own. */
async function chatRuns(saved: Conversation, known: ReadonlySet<string>, getRun: (id: string) => Promise<Run | undefined>): Promise<BotRunEntry[]> {
  const ids = [...new Set(saved.items.flatMap((i) => (i.kind === "run" && !known.has(i.runId) ? [i.runId] : [])))].slice(-CHAT_BACK);
  const runs = await Promise.all(ids.map(getRun));
  return runs.flatMap((r) => (r && !r.triggerSource && !r.dryRun && r.status !== "running" && r.status !== "waiting" ? [ledgerEntryFromRun(r, { source: "chat" })] : []));
}

/**
 * What a check would run: the bot's latest real inputs that differ, newest first, or its test cases when it has no recorded
 * input that can be used. No model is called.
 */
export async function planBotCheck(store: KvStore, saved: Conversation, edited: Conversation, getRun: (id: string) => Promise<Run | undefined>, max: number = CHECK_LIMITS.max): Promise<BotCheckPlan> {
  if (checkKey(saved) === checkKey(edited)) return { ok: false, reason: "nothing_changed" };
  const inputs: CheckInput[] = [];
  const seen = new Set<string>();
  let notTouched = 0;
  const take = (past: PastInput) => {
    const key = JSON.stringify(past.input);
    if (seen.has(key)) return;
    seen.add(key);
    const fit = fitInput(past, saved, edited);
    if (fit === "not_touched") notTouched++;
    else if (fit !== "neither") inputs.push(fit);
  };
  const read = async (id: string) => getRun(id).catch(() => undefined);
  const own = await listBotRunLedger(store, saved.id, { limit: LOOK_BACK });
  const written = await chatRuns(saved, new Set(own.map((e) => e.runId)), read);
  for (const e of [...own, ...written].sort((a, b) => b.at - a.at)) {
    if (inputs.length >= max) break;
    const past = await pastInput(store, saved, e, read);
    if (past) take(past);
  }
  if (inputs.length) return { ok: true, inputs, from: "runs" };
  if (!notTouched) {
    for (const t of saved.botTestCases ?? []) {
      if (inputs.length >= max) break;
      const { id, label, expect: _e, ...input } = t;
      take({ id, input, label, ...(t.payload || t.prompt ? { given: typeof t.payload === "object" ? JSON.stringify(t.payload) : t.payload || t.prompt } : {}) });
    }
    if (inputs.length) return { ok: true, inputs, from: "cases" };
  }
  return { ok: false, reason: notTouched ? "not_touched" : "no_inputs" };
}

/** How one side runs: its options, the model it starts on, and the one its check-in model hands over to (the same when it has none). */
export interface SideSetup { options: Partial<RunOptions>; startModel?: string; mainModel?: string }

/** Throws, before anything starts, when either side could start an outside agent, or when Mini cannot tell. */
export async function refuseOutside(p: Pick<AgentPlatform, "listModels">, sides: readonly SideSetup[]): Promise<void> {
  for (const key of new Set(sides.flatMap((s) => [s.startModel, s.mainModel]))) {
    const { provider, model } = parseModelKey(key);
    await refuseOutsideAgent(p, provider, model);
  }
}

/** What running these on both sides may cost, from what the real runs used; undefined when no real run says. */
export function estimateBotCheck(inputs: readonly CheckInput[], sides: readonly SideSetup[], prices: PriceTable): { usd: number; estimated: boolean } | undefined {
  const runs = inputs.flatMap((i) => (i.leftOut || !i.tokens ? [] : sides.map((s) => ({ model: i.escalated ? s.mainModel : s.startModel, tokens: i.tokens as Usage }))));
  return runs.length ? estimateRuns(runs, prices) : undefined;
}

/** Run one input on one side in the sandbox. */
export function runBotSide(p: AgentPlatform, conv: Conversation, input: Input, setup: SideSetup, signal?: AbortSignal, sideMs?: number): Promise<CheckSide> {
  // This input alone: a goal would drive more turns, and a plan or checklist is of another moment.
  const { goal: _g, activePlan: _p, todo: _t, executionOwner: _o, ...bot } = conv;
  return runSide(p, async (stop) => {
    let run: Run | undefined;
    const out = await runBotSandboxTest(p, bot, { ...input, botId: conv.id }, setup.options, stop, (r) => { run = r; });
    if (!run) throw new Error(out.error ?? "It did not run.");
    return { run, conv: bot, usd: run.cost?.usd ?? 0 };
  }, signal, sideMs);
}
