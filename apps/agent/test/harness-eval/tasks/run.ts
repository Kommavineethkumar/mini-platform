/** Runs one task through the real agent loop and scores it: passed or not, how many steps, what it cost. */
import { runTurn } from "../../../src/core/loop";
import { usageCost } from "../../../src/core/pricing";
import type { AgentPlatform, CompleteRequest, ModelChunk, Run, Usage } from "../../../src/core/types";
import { opts } from "../../fake";
import { READ, WRITE, costOf } from "../cost-model";
import { Player, tokensOf, type Moves, type Turn } from "./player";
import { check, type Check, type Ended } from "./checks";
import { checkInput } from "./host-rules";
import type { Job } from "./jobs";
import { refuse } from "./refuse";
import { lookOver, takenBack } from "./taken-back";
import type { EvalTask, Group } from "./tasks";
import { WholeMini } from "./whole";
import { World } from "./world";

export interface Score {
  id: string;
  group: Group;
  passed: boolean;
  /** The checks that failed, with what was there instead. */
  missed: Check[];
  modelCalls: number;
  toolCalls: number;
  /** Tool calls that came back as an error, and those made again as they were after they had failed. */
  failed: number;
  repeated: number;
  /** Input tokens in full-price tokens (cost-model.ts), and what the player wrote. */
  input: number;
  output: number;
  /** Every input token sent, cached or not. */
  sent: number;
  usd: number;
  ms: number;
  /** For a job across apps: the apps it read or changed. */
  apps?: string[];
}

/** USD per million tokens the score is shown in. Fixed here and not read from core/pricing.ts, so that a new price list does not move the score. */
const YARDSTICK = { input: 3, output: 15 };
const MODEL = "claude-sonnet";

const USAGE = ["inputTokens", "outputTokens", "cachedInputTokens", "cacheWriteInputTokens"] as const;

/** A real model in the player's place (live.ts). */
export interface LiveModel { model: string; complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk>; tokenBudget: number }

/** `JOB_TRACE=1`: every call of the run and what the model was shown for it, for whoever writes a job. */
function trace(w: World, last: CompleteRequest | undefined): void {
  const short = (v: unknown) => { const t = typeof v === "string" ? v : JSON.stringify(v); return t.length > 900 ? `${t.slice(0, 900)} ... (${t.length} characters)` : t; };
  for (const m of last?.messages ?? []) for (const b of typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content) {
    if (b.type === "tool_use") console.log(`> ${b.name} ${short(b.input)}`);
    else if (b.type === "tool_result") console.log(`${b.isError ? "! " : "  "}${short(typeof b.content === "string" ? b.content : b.content.map((c) => (c.type === "text" ? c.text : "")).join("\n"))}`);
    else if (b.type === "text") console.log(`${m.role}: ${short(b.text)}`);
  }
  console.log(`changed: ${short(w.changes.map((c) => c.action))}\nasked: ${short(w.questions)}`);
}

/** The calls that failed, and the ones made again unchanged after they had, over every request the model was sent. */
function stumbles(requests: readonly CompleteRequest[]): { failed: number; repeated: number } {
  const calls = new Map<string, string>(), error = new Map<string, boolean>();
  for (const m of requests.flatMap((r) => r.messages)) for (const b of typeof m.content === "string" ? [] : m.content) {
    if (b.type === "tool_use" && !calls.has(b.id)) calls.set(b.id, JSON.stringify([b.name, b.input]));
    if (b.type === "tool_result" && !error.has(b.toolUseId)) error.set(b.toolUseId, b.isError === true);
  }
  const bad = new Set<string>();
  let failed = 0, repeated = 0;
  for (const [id, call] of calls) {
    if (bad.has(call)) repeated++;
    if (error.get(id)) { failed++; bad.add(call); }
  }
  return { failed, repeated };
}

export interface How { play?: (m: Moves) => Turn; live?: LiveModel }

export async function runTask(task: EvalTask | Job, o: How = {}): Promise<Score> {
  if (!("did" in task)) {
    const w = new World(task.home, task.person, task.mode);
    task.prepare?.(w);
    return play(task, task.group, w, (ended) => task.check(w, ended), o);
  }
  const w = new WholeMini(task);
  const close = await w.open();
  try {
    const was = await lookOver(w);
    task.prepare?.(w);
    // Whatever a job made fail is mended before its checks look at the apps.
    const s = await play(task, "Across apps", w, (ended) => { w.before = w.after = undefined; return waysBack(w, task.check(w, ended), was); }, o);
    return { ...s, apps: w.apps };
  } finally { close(); }
}

/** An app's answer can carry the call that takes it back. The host has to take that call as it is given, or Undo does nothing. */
async function waysBack(w: WholeMini, checks: Check[] | Promise<Check[]>, was: ReadonlyMap<string, string>): Promise<Check[]> {
  const refused = w.undos.flatMap(({ of, action, input }) => {
    try { checkInput(w.actions.find((a) => a.id === action) ?? refuse("not_found", `there is no ${action}`), input); return []; } catch (e) { return [`${of}: ${(e as Error).message}`]; }
  });
  return [...(await checks), check("every undo an app gave is one that Mini takes", refused.length === 0, refused), await takenBack(w, was)];
}

async function play(task: Pick<EvalTask, "id" | "says" | "newChatFrom" | "mode" | "options" | "play" | "helper" | "reaches">, group: Group, w: World, check: (e: Ended) => Check[] | Promise<Check[]>, o: How): Promise<Score> {
  const player = new Player();
  /** A helper is a run of its own, with a script of its own: one player for each, known by the task it was given. */
  const helpers = new Map<string, Player>();
  const playerOf = (req: CompleteRequest): Player => {
    if (!task.helper || !req.system.includes("You are a sub-agent.")) return player;
    const job = JSON.stringify(req.messages[0]?.content), had = helpers.get(job);
    if (had) return had;
    const made = new Player();
    made.start(task.helper);
    helpers.set(job, made);
    return made;
  };
  const used: Usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0 };
  /** Requests the model took: one that is refused for its size is not paid for. */
  const taken: CompleteRequest[] = [];
  let toolCalls = 0;
  (w as AgentPlatform).complete = async function* (req, signal) {
    const sent = structuredClone(req);
    w.requests.push(sent);
    // What a provider answers to a request that does not fit the model.
    if (!o.live && task.options?.contextWindow && tokensOf(req) > task.options.contextWindow) throw Object.assign(new Error("prompt is too long: maximum context length exceeded"), { status: 400 });
    taken.push(sent);
    const chunks = o.live ? o.live.complete({ ...req, model: o.live.model }, signal) : playerOf(req).chunks(req);
    // A provider reports usage more than once in a reply, each time the total so far.
    const call: Partial<Usage> = {};
    try {
      for await (const c of chunks as AsyncIterable<ModelChunk>) {
        if (c.type === "tool_use") toolCalls++;
        const u = (c.type === "usage" ? c : c.type === "done" ? c.usage : undefined) as Partial<Usage> | undefined;
        for (const k of USAGE) if (typeof u?.[k] === "number") call[k] = Math.max(call[k] ?? 0, u[k]);
        yield c;
      }
    } finally {
      for (const k of USAGE) used[k] = (used[k] ?? 0) + (call[k] ?? 0);
    }
  };
  const started = performance.now();
  const runs: Run[] = [], answers: string[] = [];
  let conversationId: string | undefined, error: string | undefined;
  let conversation: Awaited<ReturnType<typeof runTurn>>["conversation"] | undefined;
  for (const [i, text] of task.says.entries()) {
    if (i === task.newChatFrom) conversationId = undefined;
    player.start(o.play ?? task.play[i]);
    try {
      const r = await runTurn(w, { text, conversationId, options: opts({ mode: task.mode ?? "full", model: o.live?.model ?? MODEL, maxSteps: 80, contextWindow: 200_000, memory: false, tzOffsetMinutes: 0, context: { workspace: "home" }, ...task.options, ...(o.live ? { tokenBudget: Math.min(task.options?.tokenBudget ?? Infinity, o.live.tokenBudget) } : {}) }) });
      ({ conversation } = r);
      conversationId = r.conversation.id;
      runs.push(r.run);
      answers.push(r.text);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      break;
    }
  }
  if (process.env.JOB_TRACE) trace(w, taken.at(-1));
  const run = runs.at(-1);
  const ended = conversation && run && { answers, answer: answers.at(-1) ?? "", runs, run, conversation, modelCalls: w.requests.length };
  const checks: Check[] = error || !ended ? [{ name: "the run did not break", ok: false, saw: error }] : await check(ended);
  if (ended && task.reaches && !o.live && !o.play) checks.push({ name: task.reaches.what, ok: task.reaches.yes(ended) });
  // A provider that is down changes nothing in Mini, which is all some tasks look at.
  if (o.live) checks.push({ name: "the model answered", ok: runs.length === task.says.length && runs.every((r) => r.status !== "error"), saw: runs.map((r) => r.error).filter(Boolean).join("; ") });
  const players = [player, ...helpers.values()], stuck = players.find((p) => p.stuck)?.stuck;
  if (stuck && !o.play) checks.push({ name: "the request showed what the job needed", ok: false, saw: stuck });
  const cost = costOf(taken);
  const usage: Usage = o.live ? used : { inputTokens: cost.sent, outputTokens: players.reduce((n, p) => n + p.outputTokens, 0), cachedInputTokens: cost.read, cacheWriteInputTokens: cost.written };
  const fresh = usage.inputTokens - (usage.cachedInputTokens ?? 0) - (usage.cacheWriteInputTokens ?? 0);
  const input = Math.round((usage.cachedInputTokens ?? 0) * READ + (usage.cacheWriteInputTokens ?? 0) * WRITE + fresh);
  return {
    id: task.id, group, passed: checks.every((c) => c.ok), missed: checks.filter((c) => !c.ok),
    modelCalls: w.requests.length, toolCalls, ...stumbles(w.requests),
    input, output: usage.outputTokens, sent: usage.inputTokens,
    usd: o.live ? usageCost(o.live.model, usage).usd : (input * YARDSTICK.input + usage.outputTokens * YARDSTICK.output) / 1e6, ms: Math.round(performance.now() - started),
  };
}
