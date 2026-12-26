// Compare answers: one message to two or three models at the same time, then the chat goes on from the answer the person keeps.
// (Not Compare sources, core/compare.ts, a table over what a message carries; nor Compare branches, two threads of one chat.)
//
// Every answer is a whole run in a sandbox of its own: storage is copy-on-write (core/bot-test.ts), and only an action that
// declares no side effect reaches the host, in Read mode and with nobody to ask. What would change something is not run and is kept
// as "Would do …" with the answer. That is the platform's doing (`comparePlatform`), not the prompt's, so it holds for the loop's
// own tools, a sub-agent, a script and a connector whose tools say nothing of what they do. An outside agent brings its own tools,
// which no sandbox here can hold back, so it is refused.
//
// The answer that is kept becomes the chat's turn with its real history, marked so that the model knows what was never done
// (`truthful`). The others become branches of the same message (core/branch.ts), so they can be read and swapped to for good.
import { branchForRegenerate, branchFromItem, MAIN_BRANCH_ID, switchBranch } from "./branch";
import { sandboxPlatform, SandboxKv } from "./bot-test";
import { runAnswerText } from "./bot-ledger";
import { estimateTokens } from "./compact";
import { classifyActionRisk, simulateDryRunTool } from "./permissions";
import { priceKnown, usageCost, type Cost, type PriceTable } from "./pricing";
import { loadEngine } from "./session";
import { K, runRefs } from "./store";
import { modelKey, parseModelKey } from "./tools";
import type { ActionInfo, AgentPlatform, ContentBlock, ContextAttachment, Conversation, ConvItem, KvStore, ModelInfo, ModelMessage, ProviderGroup, Run, RunOptions, Step, Thinking, Usage } from "./types";
import { PRUNED_IMAGE } from "./vision";
import { isWorkStep } from "./work-step";

export const ANSWER_LIMITS = {
  min: 2,
  max: 3,
  /** How long one answer may take. */
  sideMs: 600_000,
  /** Comparisons one chat remembers; the answers themselves are the chat's branches and runs. */
  kept: 40,
  /** What a chat's comparisons may take in storage before the pictures in unsettled ones are let go. */
  bytes: 900_000,
} as const;

/** Something an answer wanted to change. It was not done. */
export interface WouldDo { title: string; action: string; app?: string }

export type AnswerStatus = "running" | "done" | "error" | "stopped";

/** What the chat gains when this answer is kept: its message and run, and the model history from `from` on. */
export interface AnswerTurn { items: ConvItem[]; from: number; history: ModelMessage[] }

export interface AnswerSide {
  /** `provider::id`. One answer per model. */
  model: string;
  name: string;
  status: AnswerStatus;
  error?: string;
  /** Kept here until the comparison is settled; the run has it after that. */
  text?: string;
  runId?: string;
  startedAt: number;
  /** From the start of the run to its first written word. */
  firstWordMs?: number;
  durationMs?: number;
  tokens?: Usage;
  /** Absent: nothing was billed that Mini knows of. */
  cost?: Cost;
  steps?: number;
  would?: WouldDo[];
  /** The answer the chat already had ("Try with another model"): it was not run or paid for again. */
  existing?: true;
  turn?: AnswerTurn;
  /** The branch it is on once the comparison is settled. */
  branchId?: string;
  /** When the person had its changes made for real. Set before they start, so they start once. */
  didAt?: number;
}

export interface AnswerCompare {
  id: string;
  at: number;
  text: string;
  attachments?: ContextAttachment[];
  /** A picture it carried was too large to keep, so an answer cannot be asked for again after a restart. */
  lostImages?: true;
  thinking: Thinking;
  /** The last item of the chat when it started; absent for an empty chat. */
  after?: string;
  /** The person's message whose answer is compared ("Try with another model"). */
  replaces?: string;
  sides: AnswerSide[];
  /** The model that was kept. */
  kept?: string;
  /** Put away without keeping one. */
  closed?: true;
  /** Renewed while a window is running it; a stale one was cut off. */
  beat?: number;
}

/** A run that was one of several answers: what it wanted to do and did not. */
declare module "./types" {
  interface Run { compared?: { id: string; would: WouldDo[] } }
}

// ---------------------------------------------------------------- which models

const isAgent = (m: ModelInfo) => m.providerKind === "local_agent" || m.provider?.startsWith("acp_") === true;
/** It runs on the person's own machine, so nobody bills for it. */
export const isFree = (m: Pick<ModelInfo, "local" | "providerKind"> | undefined): boolean => !!m && (m.local === true || m.providerKind === "ollama");

/** Why a model cannot take part, in the person's words; undefined when it can. */
export function modelRefusal(m: ModelInfo, providers: readonly ProviderGroup[] = []): string | undefined {
  if (isAgent(m)) return "It works with its own tools, so Mini can't stop it changing things during a comparison.";
  const p = providers.find((x) => x.id === m.provider);
  if (p && !p.available) return p.reason ?? "It can't be reached right now.";
  return undefined;
}

/** The last set that can still be used, with `first` (the chat's model) in it and filled up to two. */
export function startingSet(models: readonly ModelInfo[], providers: readonly ProviderGroup[] | undefined, last: readonly string[], first: string | undefined): string[] {
  const usable = models.filter((m) => !modelRefusal(m, providers)).map(modelKey);
  const out = [...new Set([...(last.length >= ANSWER_LIMITS.min ? last : first ? [first, ...last] : last)])].filter((k) => usable.includes(k)).slice(0, ANSWER_LIMITS.max);
  for (const k of [...(first && usable.includes(first) ? [first] : []), ...usable]) if (out.length < ANSWER_LIMITS.min && !out.includes(k)) out.push(k);
  return out;
}

// ---------------------------------------------------------------- what it may cost

/** Instructions and tools go with every message; an answer is a few paragraphs. Used until the chat has a run to go by. */
const USUAL = { overhead: 9_000, output: 900 } as const;

export interface AnswerEstimate { model: string; usd?: number; free?: true }

/** One reply from each model with no tool calls. `usd` is absent where Mini knows no price; it is never guessed at. */
export function estimateAnswers(models: readonly ModelInfo[], keys: readonly string[], input: { history: readonly ModelMessage[]; text: string; attachments?: readonly ContextAttachment[] }, prices: PriceTable): AnswerEstimate[] {
  const said = [...input.history, { role: "user" as const, content: [input.text, ...(input.attachments ?? []).map((a) => a.text ?? "")].join("\n") }];
  const tokens = { inputTokens: estimateTokens(said as ModelMessage[]) + USUAL.overhead, outputTokens: USUAL.output };
  return keys.map((key) => {
    const id = parseModelKey(key).model;
    if (isFree(models.find((m) => modelKey(m) === key))) return { model: key, free: true as const };
    return { model: key, ...(priceKnown(id, prices) ? { usd: usageCost(id, tokens, prices).usd } : {}) };
  });
}

/** What the person's limit for one message leaves for each answer: together they never go past it. */
export const shareOfLimit = (limit: number | undefined, answers: number): number | undefined => (limit ? limit / Math.max(1, answers) : undefined);

// ---------------------------------------------------------------- the sandbox

const NOT_ALLOWED = "Not done: this is a comparison, and nobody can be asked.";

/**
 * What one answer runs on. On top of the Test Bench's sandbox: only an action that says it changes nothing, and that never asks,
 * reaches the host, held to Read mode; a call the host would ask about is withdrawn and refused instead of raising a card.
 */
export function comparePlatform(p: AgentPlatform, kv: SandboxKv, on: { event?: AgentPlatform["emit"]; held?: (w: WouldDo) => void } = {}): AgentPlatform {
  const base = sandboxPlatform(p, kv);
  let list: Promise<ActionInfo[]> | undefined;
  const actions = () => (list ??= p.listTools().catch((e: unknown) => { list = undefined; throw e; }));
  const invoke: AgentPlatform["invoke"] = async (action, input, task, _mode, context, extra, signal) => {
    const info = (await actions().catch(() => [] as ActionInfo[])).find((a) => a.id === action);
    // An action Mini cannot name, or that does not say, counts as one that changes something.
    if (info?.sideEffect !== "none" || info.asks) {
      on.held?.({ title: info?.title ?? action, action, ...(info?.appName ? { app: info.appName } : {}) });
      return simulateDryRunTool(action, input, classifyActionRisk(action, info, input));
    }
    // A rule, or something private or taken from a page in the call, would have it ask first: there is nobody to ask.
    if (extra?.mustAsk || extra?.private || extra?.stain) return { status: "denied", error: { code: "request_denied", message: NOT_ALLOWED }, invocation: "" };
    const r = await p.invoke(action, input, task, "read", context, undefined, signal);
    if (r.status !== "pending") return r;
    await p.cancelRequest?.(r.request).catch(() => undefined);
    return { status: "denied", error: { code: "request_denied", message: NOT_ALLOWED }, invocation: r.invocation };
  };
  const over: Partial<Record<keyof AgentPlatform, unknown>> = {
    invoke,
    // The person's own memory and rules are read; what a run writes there stays in a sandbox of its own.
    personStore: p.personStore ? new SandboxKv(p.personStore) : undefined,
    emit: (e: Parameters<AgentPlatform["emit"]>[0]) => on.event?.(e),
    changeTogether: undefined, surfaceAction: undefined, mail: undefined, work: undefined, stainChat: undefined, waitRequest: async () => ({ status: "denied" }),
    finishChildWorktree: undefined, asyncChildren: undefined, projectNames: undefined, teamChats: undefined, runHealthSetting: undefined, watchHookContext: undefined,
  };
  for (const [k, value] of Object.entries(over)) Object.defineProperty(base, k, { value, writable: true, enumerable: true, configurable: true });
  return base;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const wasHeld = (s: Step) => s.kind === "tool" && (s.simulated === true || (isObj(s.output) && s.output.dryRun === true));
const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);

/** What the run wanted to change: its own steps, its helpers', and the loop's tools that answer a dry run without a step. */
function wouldDo(runs: Iterable<Run>, history: readonly ModelMessage[]): WouldDo[] {
  const out: WouldDo[] = [];
  const seen = new Set<string>();
  for (const r of runs) for (const s of r.steps) {
    const mine = wasHeld(s) || (typeof s.summary === "string" && /^Dry run\b/.test(s.summary));
    if (!mine || seen.has(s.toolUseId ?? s.id)) continue;
    seen.add(s.toolUseId ?? s.id);
    out.push({ title: s.title, action: s.action ?? s.title });
  }
  const asked = new Map<string, { name: string; input: unknown }>();
  for (const m of history) for (const b of blocks(m)) {
    if (b.type === "tool_use") asked.set(b.id, b);
    const use = b.type === "tool_result" ? asked.get(b.toolUseId) : undefined;
    if (!use || b.type !== "tool_result" || seen.has(b.toolUseId) || typeof b.content !== "string" || !/^Dry run\b/.test(b.content)) continue;
    seen.add(b.toolUseId);
    const command = isObj(use.input) && typeof use.input.command === "string" ? use.input.command.slice(0, 120) : "";
    out.push({ title: use.name === "bash_background" ? `Run ${command || "a command"} in the background` : use.name === "task_kill" ? "Stop a background command" : use.name.replace(/_/g, " "), action: use.name });
  }
  return out;
}

const NEVER_DONE = "NOT DONE. The person was comparing answers, so this call was held back and nothing changed. ";

/** The history as it may be carried on: every held call says it was not done, and the last word lists what is still open. */
export function truthful(history: readonly ModelMessage[], would: readonly WouldDo[]): ModelMessage[] {
  if (!would.length) return [...history];
  const out = history.map((m): ModelMessage => (typeof m.content === "string" ? m : {
    ...m,
    content: m.content.map((b) => (b.type === "tool_result" && typeof b.content === "string" && /"dryRun":\s*true|^Dry run\b/.test(b.content) && !b.content.startsWith(NEVER_DONE) ? { ...b, content: NEVER_DONE + b.content } : b)),
  }));
  const last = out.at(-1);
  if (last?.role === "assistant") {
    const note = `[Note from Mini: none of these changes have been made, whatever this reply says: ${would.map((w) => w.title).join("; ").slice(0, 2_000)}. They are only made if the person asks for them now.]`;
    out[out.length - 1] = { ...last, content: [...blocks(last), { type: "text", text: note }] };
  }
  return out;
}

const HELD_SUMMARY = "Not done: this answer was compared";

/** The run as the chat keeps it. It was paid for like any other, so it counts as one; what it did not do says so. */
function keptRun(run: Run, chat: string, id: string, would: WouldDo[]): Run {
  const { dryRun: _d, ephemeral: _e, resume: _r, checkpointId: _c, ...rest } = run;
  return {
    ...rest, conversationId: chat, compared: { id, would },
    steps: run.steps.map((s) => (wasHeld(s) ? { ...s, simulated: true, title: /^Would /.test(s.title) ? s.title : `Would do: ${s.title}`, summary: HELD_SUMMARY } : s)),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What this run added to the history it started with. */
function turnOf(base: Conversation, after: Conversation, would: readonly WouldDo[]): AnswerTurn {
  let from = 0;
  while (from < base.history.length && from < after.history.length && same(base.history[from], after.history[from])) from++;
  return { items: after.items.slice(base.items.length), from, history: truthful(after.history.slice(from), would) };
}

export interface AnswerInput {
  compareId: string;
  /** The chat as it stood before the message. */
  conv: Conversation;
  text: string;
  attachments: ContextAttachment[];
  model: string;
  thinking: Thinking;
  prices: PriceTable;
  contextWindow?: number;
}
export type AnswerProgress = Pick<AnswerSide, "text" | "firstWordMs" | "tokens" | "cost"> & { doing?: string };

/**
 * One model's answer. It never throws: a failure, a stop and running out of time are results, with what was written and spent until
 * then. The run is saved once, here, whichever way it ended, so what it cost is counted once.
 */
export async function runAnswer(p: AgentPlatform, i: AnswerInput, base: RunOptions, o: { signal?: AbortSignal; onProgress?: (x: AnswerProgress) => void; save: (run: Run) => Promise<void>; sideMs?: number }): Promise<Omit<AnswerSide, "model" | "name">> {
  const now = () => (p.now ? p.now() : Date.now());
  const startedAt = now();
  const kv = new SandboxKv(p.store);
  const { goal: _g, activePlan: _p, todo: _t, executionOwner: _o, branches: _b, activeBranchId: _ab, ...rest } = JSON.parse(JSON.stringify(i.conv)) as Conversation;
  // A message in a chat that waits for nothing: whatever another view is doing with the real one is not this run's.
  const chat = { ...rest, ...(rest.lastStatus === "running" || rest.lastStatus === "waiting" ? { lastStatus: "done" as const } : {}) } as Conversation;
  await kv.set(K.conv(chat.id), chat);
  await kv.delete(K.lock(chat.id));

  const runs = new Map<string, Run>();
  const unseen: WouldDo[] = [];
  let mainId: string | undefined, live = "", steps = 0, firstWordMs: number | undefined;
  const progress = () => {
    const run = mainId ? runs.get(mainId) : undefined;
    const doing = [...(run?.steps ?? [])].reverse().find((s) => s.kind === "tool" && s.status === "running");
    o.onProgress?.({ text: live, ...(firstWordMs !== undefined ? { firstWordMs } : {}), ...(run ? { tokens: run.tokens, ...(run.cost ? { cost: run.cost } : {}) } : {}), ...(doing ? { doing: doing.title } : {}) });
  };
  const platform = comparePlatform(p, kv, {
    held: (w) => unseen.push(w),
    event: (e) => {
      if (e.type === "run") {
        runs.set(e.run.id, e.run);
        if (e.run.parentRunId) return;
        mainId ??= e.run.id;
        const n = e.run.steps.filter((s) => s.kind === "tool").length;
        // Words before a tool call were on the way to the answer; what comes after them is the answer.
        if (n > steps) { steps = n; live = ""; }
        progress();
      } else if (e.type === "text" && (!mainId || e.runId === mainId)) {
        firstWordMs ??= Math.max(0, now() - startedAt);
        live += e.delta;
        progress();
      }
    },
  });
  const { provider, model } = parseModelKey(i.model);
  const { hooks: _h, control: _c, parent: _r, activePlan: _a, fallbackModel: _f, liveBoard: _l, onStainKept: _s, onBotWakesChanged: _w, admission: _ad, costLedger: _cl, playbook: _pb, harness: _ha, roleSpec: _rs, ...kept } = base;
  const options: RunOptions = {
    ...kept, provider, model, thinking: i.thinking, contextWindow: i.contextWindow,
    // A plan or a review writes its own card for the chat; compared, the question is answered instead.
    interactionMode: "act", planFirst: false,
    dryRun: true, ephemeral: true, rememberTasks: false, suggestSkills: false, typed: false, labsGenUi: false, labsLiveUi: false,
  };
  const abort = new AbortController();
  const stop = () => abort.abort();
  let late = false;
  const timer = setTimeout(() => { late = true; stop(); }, o.sideMs ?? ANSWER_LIMITS.sideMs);
  if (o.signal?.aborted) stop();
  o.signal?.addEventListener("abort", stop, { once: true });
  let after: Conversation | undefined, failed: string | undefined;
  try {
    const r = await (await loadEngine()).runTurn(platform, { text: i.text, attachments: i.attachments, conversationId: chat.id, mustExist: true, options, signal: abort.signal });
    runs.set(r.run.id, r.run);
    mainId = r.run.id;
    after = r.conversation;
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", stop);
  }
  const run = mainId ? runs.get(mainId) : undefined;
  const stopped = !!o.signal?.aborted;
  const status: AnswerStatus = late ? "error" : stopped ? "stopped" : failed || !run || run.status === "error" ? "error" : run.status === "done" ? "done" : "stopped";
  const would = wouldDo(runs.values(), after?.history.slice(chat.history.length) ?? []);
  // A call that reached the platform with no step to show for it is still something it would have done.
  for (const w of unseen) if (!would.some((x) => x.action === w.action)) would.push(w);
  const text = (run && runAnswerText(run)) || live;
  if (run) {
    const saved = keptRun({ ...run, status: status === "done" ? "done" : status, endedAt: run.endedAt ?? now(), ...(failed && !run.error ? { error: failed } : {}) }, chat.id, i.compareId, would);
    await copyRefs(kv, p.store, saved);
    await o.save(saved);
  }
  const error = late ? "It took too long to answer." : status === "error" ? run?.error ?? failed ?? "It did not answer." : status === "stopped" && !stopped ? stoppedWords(run) : undefined;
  return {
    status, startedAt, text, would, durationMs: Math.max(0, (run?.endedAt ?? now()) - startedAt),
    ...(error ? { error } : {}),
    ...(firstWordMs !== undefined ? { firstWordMs } : {}),
    ...(run ? { runId: run.id, tokens: run.tokens, steps: run.steps.filter(isWorkStep).length, ...(run.cost ? { cost: run.cost } : {}) } : {}),
    // Only an answer with words in it can be carried on from.
    ...(after && text.trim() && status !== "error" ? { turn: turnOf(chat, after, would) } : {}),
  };
}

function stoppedWords(run: Run | undefined): string {
  switch (run?.reason) {
    case "cost_budget": return "It reached its share of your spending limit.";
    case "budget": return "It reached your token limit.";
    case "max_steps": return "It reached your step limit.";
    default: return "It stopped before it was finished.";
  }
}

/** A long result is kept beside the run. The run is saved for real, so what it points to has to be there too. */
async function copyRefs(from: SandboxKv, to: KvStore, run: Run): Promise<void> {
  const wrote = new Set(from.writtenKeys());
  for (const ref of runRefs(run)) if (wrote.has(ref)) {
    const v = await from.get(ref);
    if (v !== undefined) await to.set(ref, v).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- keeping one

export type KeepResult = { ok: true; compare: AnswerCompare } | { ok: false; reason: string };

export const KEEP_WORDS: Record<string, string> = {
  busy: "Wait for the chat to finish first.",
  not_found: "The message this started from is no longer in the chat.",
  compacted: "Earlier messages were summarised since, so the chat can't go on from this answer.",
  moved: "This chat changed too much since to go on from this answer.",
  no_answer: "There is no answer here to keep.",
};

const lastRun = (items: readonly ConvItem[]) => [...items].reverse().find((x): x is Extract<ConvItem, { kind: "run" }> => x.kind === "run")?.runId;

function addTurn(conv: Conversation, turn: AnswerTurn, status: AnswerStatus): boolean {
  if (turn.from > conv.history.length) return false;
  conv.items.push(...JSON.parse(JSON.stringify(turn.items)) as ConvItem[]);
  conv.history = [...conv.history.slice(0, turn.from), ...JSON.parse(JSON.stringify(turn.history)) as ModelMessage[]];
  const id = lastRun(conv.items);
  if (id) conv.lastRunId = id;
  conv.lastStatus = status === "done" ? "done" : "stopped";
  // The checklist and the memory meter were the turn before's.
  delete conv.todo;
  delete conv.context;
  return true;
}

/**
 * Make `model`'s answer the chat's turn and each other answer a version of it, on the chat as it is now. Changes `conv` in place;
 * on a refusal the caller throws its copy away. A chat that moved on meanwhile keeps what was said since on its own branch.
 */
export function keepAnswer(conv: Conversation, compare: AnswerCompare, model: string, o: { now?: number; newId?: (prefix: string) => string } = {}): KeepResult {
  const chosen = compare.sides.find((s) => s.model === model);
  if (!chosen || (!chosen.existing && !chosen.turn)) return { ok: false, reason: "no_answer" };
  if (conv.lastStatus === "running" || conv.lastStatus === "waiting") return { ok: false, reason: "busy" };
  const others = compare.sides.filter((s) => s !== chosen);
  const on = new Map<string, string>();
  const here = () => conv.activeBranchId ?? MAIN_BRANCH_ID;
  let message: string | undefined;

  if (compare.replaces) {
    if (!conv.items.some((x) => x.id === compare.replaces)) return { ok: false, reason: "not_found" };
    message = compare.replaces;
    const existing = compare.sides.find((s) => s.existing);
    if (existing) on.set(existing.model, here());
  } else {
    const last = conv.items.at(-1)?.id;
    if (last !== compare.after) {
      const at = compare.after ?? conv.items[0]?.id;
      if (!at) return { ok: false, reason: "not_found" };
      const back = branchFromItem(conv, at, { ...o, label: chosen.name, includeItem: compare.after !== undefined });
      if (!back.ok) return back;
    }
    if (!chosen.turn || !addTurn(conv, chosen.turn, chosen.status)) return { ok: false, reason: "moved" };
    on.set(chosen.model, here());
    message = chosen.turn.items.find((x) => x.kind === "user")?.id;
  }

  for (const s of [...(compare.replaces && !chosen.existing ? [chosen] : []), ...others]) {
    if (!s.turn || !message) continue;
    const made = branchForRegenerate(conv, message, o);
    if (!made.ok) {
      if (s === chosen) return made;
      continue; // It can still be read; it only cannot be swapped to.
    }
    if (!addTurn(conv, s.turn, s.status)) {
      if (s === chosen) return { ok: false, reason: "moved" };
      continue;
    }
    on.set(s.model, made.branch.id);
    const slot = conv.branches?.find((b) => b.id === made.branch.id);
    if (slot) slot.label = s.name.slice(0, 80);
    message = s.turn.items.find((x) => x.kind === "user")?.id;
  }
  const back = on.get(chosen.model);
  if (back && back !== here() && !switchBranch(conv, back, o.now)) return { ok: false, reason: "not_found" };
  conv.updatedAt = o.now ?? Date.now();
  const left = new Set(conv.branches?.map((b) => b.id) ?? []);
  return {
    ok: true,
    compare: {
      ...compare, kept: chosen.model, attachments: undefined, beat: undefined,
      sides: compare.sides.map(({ turn: _t, ...s }) => { const b = on.get(s.model); return { ...s, ...(s.runId ? { text: undefined } : {}), ...(b && left.has(b) ? { branchId: b } : {}) }; }),
    },
  };
}

// ---------------------------------------------------------------- the chat's comparisons, in storage

const record = (v: unknown): AnswerCompare[] => (Array.isArray(v) ? v.filter((x): x is AnswerCompare => isObj(x) && typeof x.id === "string" && Array.isArray(x.sides)) : []);
const withoutPictures = (c: AnswerCompare): AnswerCompare => {
  const attachments = c.attachments?.filter((a) => a.data === undefined);
  return {
    ...c, ...(attachments ? { attachments } : {}), ...(attachments?.length !== c.attachments?.length ? { lostImages: true as const } : {}),
    sides: c.sides.map((s) => (s.turn ? { ...s, turn: {
      ...s.turn,
      items: s.turn.items.map((it) => (it.kind === "user" && it.attachments ? { ...it, attachments: it.attachments.map(({ data: _d, ...a }) => a) } : it)),
      history: s.turn.history.map((m) => (typeof m.content === "string" ? m : { ...m, content: m.content.map((b) => (b.type === "image" ? { type: "text" as const, text: PRUNED_IMAGE } : b)) })),
    } } : s)),
  };
};

export const answerCompares = async (kv: KvStore, chat: string): Promise<AnswerCompare[]> => record(await kv.get(K.answerCompares(chat)));

/** Change the chat's list in one step; `edit` gets what is stored now and returns undefined to leave it as it is. */
export async function editAnswerCompares(kv: KvStore, chat: string, edit: (list: AnswerCompare[]) => AnswerCompare[] | undefined): Promise<AnswerCompare[]> {
  const { updateKv } = await import("./store");
  const saved = await updateKv<unknown>(kv, K.answerCompares(chat), (cur) => {
    const next = edit(record(cur))?.slice(-ANSWER_LIMITS.kept);
    if (!next) return undefined;
    return JSON.stringify(next).length > ANSWER_LIMITS.bytes ? next.map(withoutPictures) : next;
  });
  return record(saved);
}

/** Longer than this without a sign of life: the window that ran it is gone. */
export const STALE_MS = 45_000;

/** What a comparison is when no window is running it any more: what was finished stays, the rest is stopped. */
export function settleCutOff(c: AnswerCompare, now: number, mine: boolean): AnswerCompare {
  if (mine || !c.sides.some((s) => s.status === "running") || (c.beat !== undefined && now - c.beat < STALE_MS)) return c;
  return { ...c, beat: undefined, sides: c.sides.map((s) => (s.status === "running" ? { ...s, status: "stopped", error: "Mini closed before this one finished." } : s)) };
}

/** The message that has a kept answer's changes made for real. It goes out as an ordinary message, with the ordinary questions. */
export function doItNowText(would: readonly WouldDo[]): string {
  const list = [...new Set(would.map((w) => w.title))].slice(0, 20);
  return `Go ahead and make the ${list.length === 1 ? "change" : "changes"} from your last answer now. None of this has been done yet:\n${list.map((t) => `- ${t}`).join("\n")}`;
}
