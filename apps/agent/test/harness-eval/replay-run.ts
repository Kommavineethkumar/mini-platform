/**
 * Runs a saved run (core/run-recording.ts) through the agent loop as it is now, offline. The model's answers and what each
 * step gave back come from the file, so nothing is paid for and nothing is done a second time: there is no host behind it,
 * and a call the file does not know is refused. What is real is the loop itself: which tools it offers, what it lets
 * through, what it tells the model, how it ends.
 */
import { runTurn } from "../../src/core/loop";
import { partsOf } from "../../src/core/run-recording";
import type { RecordedResult, RecordedRun, RecordedTurn, RecordedUse, RunRecording } from "../../src/core/run-recording";
import { estimateTokens } from "../../src/core/compact";
import { MemoryEngine } from "../../src/core/memory/engine";
import { MEMORY_TYPES, type MemoryType } from "../../src/core/memory/types";
import { optionsFrom } from "../../src/core/ran-with";
import { AgentStore, MemoryKv } from "../../src/core/store";
import { PROGRESSIVE_TOOL_THRESHOLD, sanitizeToolName } from "../../src/core/tools";
import { ACTIVATE_TOOLS, CHANGE_TOGETHER, FIND_TOOLS, toolNameWords } from "../../src/core/virtual-names";
import type { ActionInfo, AgentPlatform, MiniError, AskQuestion, AskResult, CompleteRequest, ContentBlock, InvokeExtra, InvokeResponse, Mode, ModelChunk, Run, RunContext, RunControl, RunOptions, Step } from "../../src/core/types";
import { AGENT_APP_ID } from "../../src/core/types";

export interface ReplayedCall { n: number; run: string; request: CompleteRequest; tokens: number; recordedTokens?: number }
export interface StepCompared { n: number; name: string; title: string; was: string; now: string; same: boolean; why?: string }
export interface ReplayReport {
  title: string;
  /** Every step and the ending came out as in the file. */
  same: boolean;
  steps: StepCompared[];
  was: { status: string; reason?: string };
  now: { status: string; reason?: string; error?: string };
  /** Model answers taken from the file, and how many of them the loop never asked for. */
  modelCalls: number;
  unused: number;
  /** Times the loop asked the model for more than the file holds. */
  extra: number;
  /** Actions the loop wanted that the file has no result for. Refused. */
  unknown: string[];
  calls: ReplayedCall[];
  gaps: string[];
  run: Run;
}

const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });
const blocksOf = (content: string | ContentBlock[]): ContentBlock[] => (typeof content === "string" ? [{ type: "text", text: content }] : content);
const key = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";

/**
 * Stand-ins for the actions the run was offered and did not use, for a run that had to look for its tools: with only its own
 * there, every tool is loaded from the start and there is nothing to look for. They match no search and are never called.
 */
function others(rec: RunRecording): ActionInfo[] {
  const looked = [rec, ...rec.helpers].some((r) => r.turns.some((t) => t.uses.some((u) => u.name === FIND_TOOLS || u.name === ACTIVATE_TOOLS)));
  const n = looked && (rec.with?.offered ?? 0) > PROGRESSIVE_TOOL_THRESHOLD ? Math.min(400, (rec.with?.offered ?? 0) - rec.actions.length) : 0;
  return Array.from({ length: Math.max(0, n) }, (_, i) => ({ id: `elsewhere.x${i}.v1`, title: `Xx${i}`, appId: "dev.mini.elsewhere", appName: "Elsewhere", sideEffect: "none", input: { type: "object", properties: {} } }) as unknown as ActionInfo);
}

/** The chat before the run, as far as the loop reads it: which tools were loaded already, and what memory holds. */
async function around(rec: RunRecording, p: ReplayPlatform): Promise<string | undefined> {
  if (rec.notes?.length) {
    const memory = new MemoryEngine({ kv: p.store, now: p.now });
    for (const n of rec.notes) await memory.save({ text: n.text, scope: "person", ...(MEMORY_TYPES.includes(n.type as MemoryType) ? { type: n.type as MemoryType } : {}) }, {}, { author: "person" });
  }
  // With stand-ins the loop would not load the run's own tools by itself, and finding them among stand-ins proves nothing:
  // they are loaded from the start, but for one the run called too early.
  const names = p.looks ? rec.actions.map((a) => sanitizeToolName(a.id)).filter((n) => !rec.late?.includes(n)) : [];
  if (!names.length) return undefined;
  const id = "chat_replay", uses = names.map((name, i) => ({ type: "tool_use" as const, id: `before_${i}`, name, input: {} }));
  await new AgentStore(p.store).saveConversation({
    id, title: rec.title, createdAt: rec.startedAt, updatedAt: rec.startedAt, items: [],
    history: [{ role: "user", content: "Earlier in this chat." }, { role: "assistant", content: uses }, { role: "user", content: uses.map((u) => ({ type: "tool_result" as const, toolUseId: u.id, content: "Left out of the saved run." })) }, { role: "assistant", content: "Done." }],
  });
  return id;
}

interface Track { run: RecordedRun; at: number }
interface Held { use: Pick<RecordedUse, "id" | "action" | "input">; result: RecordedResult; asked: boolean; used: boolean }

class ReplayPlatform implements AgentPlatform {
  store = new MemoryKv();
  calls: ReplayedCall[] = [];
  extra = 0;
  unknown: string[] = [];
  readonly stop = new AbortController();
  private readonly tracks: Track[];
  private readonly held: Held[];
  private readonly answers: RecordedRun["answers"];
  private readonly requests = new Map<string, Held>();
  private readonly offered: ActionInfo[];
  /** The run has to look for tools. */
  readonly looks: boolean;
  private clock: number;
  private ids = 0;

  constructor(private readonly rec: RunRecording) {
    const all = [rec, ...rec.helpers];
    this.tracks = all.map((run) => ({ run, at: 0 }));
    this.held = all.flatMap((r) => r.turns.flatMap((t) => t.uses.flatMap((use) => [...(use.result ? [{ use, result: use.result, asked: false, used: false }] : []), ...(use.parts ?? []).map((p) => ({ use: p, result: p.result, asked: false, used: false }))])));
    this.answers = all.flatMap((r) => r.answers);
    this.clock = rec.startedAt;
    const more = others(rec);
    this.offered = [...rec.actions, ...more];
    this.looks = more.length > 0;
  }

  now = () => (this.clock += 1);
  newId = (prefix: string) => `${prefix}_r${++this.ids}`;
  emit() {}
  async listTools(): Promise<ActionInfo[]> { return this.offered; }

  /** What an automatic check, or the goal, said to the reply just played: told again at the same place. */
  get sentOn(): string | undefined { const t = this.tracks[0]; return t?.run.turns[t.at - 1]?.sentOn?.said; }
  /** The person's messages while it worked, each once its turn is over. */
  readonly control: RunControl = {
    paused: false, whenResumed: async () => {}, onSteer: () => () => {},
    hasSteers: () => this.due().length > 0,
    takeSteers: () => { const now = this.due(); this.steered += now.length; return now.map(({ text }) => ({ text })); },
  };
  private steered = 0;
  private due = () => (this.rec.steers ?? []).slice(this.steered).filter((s) => s.after <= (this.tracks[0]?.at ?? 0));

  get left(): number { return this.tracks.reduce((n, t) => n + t.run.turns.length - t.at, 0); }

  /** Whose turn it is: the run whose last calls stand at the end of what is sent, else one that has not begun and was asked this. */
  private trackOf(req: CompleteRequest): Track | undefined {
    const last = [...req.messages].reverse().find((m) => m.role === "assistant");
    const ids = new Set(last ? blocksOf(last.content).flatMap((b) => (b.type === "tool_use" ? [b.id] : [])) : []);
    const going = ids.size ? this.tracks.find((t) => t.at > 0 && t.run.turns[t.at - 1]?.uses.some((u) => ids.has(u.id))) : undefined;
    if (going) return going;
    const asked = JSON.stringify(req.messages);
    return this.tracks.slice(1).find((t) => t.at === 0 && asked.includes(JSON.stringify(t.run.prompt.slice(0, 200)).slice(1, -1))) ?? this.tracks[0];
  }

  async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    const track = this.trackOf(req);
    const turn: RecordedTurn | undefined = track?.run.turns[track.at];
    this.calls.push({ n: this.calls.length + 1, run: track?.run.id ?? "", request: structuredClone(req), tokens: estimateTokens(req.messages, req.system, req.tools), ...(turn?.usage ? { recordedTokens: turn.usage.inputTokens } : {}) });
    if (!track || !turn) {
      const { failed } = track?.run ?? this.rec;
      // As a request the provider will not take: the loop has nothing to wait for or try again.
      if (failed) throw Object.assign(new Error(failed.message), { status: 400 });
      if (track?.run === this.rec && this.rec.status === "stopped" && this.rec.reason === "stopped") { this.stop.abort(); return; }
      this.extra++;
      yield { type: "text", text: "" };
      yield { type: "done", stopReason: "end_turn" };
      return;
    }
    track.at++;
    this.clock += turn.ms ?? 0;
    if (turn.text) yield { type: "text", text: turn.text };
    for (const u of turn.uses) yield { type: "tool_use", id: u.id, name: u.name, input: u.input };
    yield { type: "done", stopReason: turn.uses.length ? "tool_use" : "end_turn", ...(turn.usage ? { usage: { ...turn.usage } } : {}) };
  }

  async invoke(action: string, input: unknown, task: string | undefined, _mode?: Mode, _context?: RunContext, extra?: InvokeExtra): Promise<InvokeResponse> {
    // The loop looks at what a write is about to replace, for the undo. The file does not hold that.
    if ((extra as { beforeWrite?: boolean } | undefined)?.beforeWrite) throw refuse("unavailable", "Not in the saved run.");
    const same = (h: Held) => h.use.action === action && key(h.use.input) === key(input);
    const mine = this.held.filter((h) => !h.used && h.use.action === action);
    // The same call once more than the file has it is the loop's own look at what a write replaces: it takes nobody else's result.
    const held = mine.find(same) ?? (this.held.some(same) ? undefined : mine[0]);
    // Putting back what a list of changes made is Mini's own call, for no task. The file has no result for it, and needs none.
    if (!held && task === undefined) return { status: "ok", output: {}, invocation: this.newId("inv") };
    if (!held) { this.unknown.push(action); throw refuse("not_recorded", `The saved run has no result for ${action}, so nothing was done.`); }
    if (held.result.asked && !held.asked) {
      held.asked = true;
      const request = this.newId("req");
      this.requests.set(request, held);
      return { status: "pending", request, expiresAt: 0, invocation: "" };
    }
    held.used = true;
    const { status, error, output, code } = held.result;
    if (status === "denied") return { status: "denied", invocation: "", error: { code: (code ?? "denied_by_rule") as MiniError["code"], message: error ?? "Not allowed." } };
    // A page's dialog in the way is an answer of the app's, though the step counts as failed.
    if (status !== "ok" && output === undefined) throw refuse(code ?? "invoke_failed", error ?? "It failed.");
    return { status: "ok", output, invocation: this.newId("inv") };
  }
  /** The one question for a list of changes, when the person was asked it. */
  changeTogether: AgentPlatform["changeTogether"] = async (_task, o) => {
    const list = this.held.find((h) => !h.used && (h.use as RecordedUse).name === CHANGE_TOGETHER);
    if (!list?.result.asked) { if (list) list.used = true; return { changes: o.changes.map(() => ({ asks: "no" as const })) }; }
    list.used = true;
    const request = this.newId("req");
    this.requests.set(request, list);
    return { request, expiresAt: 0, changes: o.changes.map(() => ({ asks: "list" as const })) };
  };
  async waitRequest(id: string) {
    const held = this.requests.get(id);
    if (held?.result.asked !== "denied") return { status: "allowed" as const, execution: "not_run" as const };
    held.used = true;
    return { status: "denied" as const };
  }
  ask = async (_task: string, q: AskQuestion, on: (id: string) => void): Promise<AskResult> => {
    on(this.newId("req"));
    const a = this.answers.shift() ?? { status: "expired" as const };
    if (a.status !== "answered") return a;
    const choice = q.choices?.find((c) => c.label === a.text);
    return { status: "answered", ...(choice ? { choiceId: choice.id } : { text: a.text }) };
  };
}

const WORDS: Record<string, string> = { ok: "worked", error: "failed", denied: "not allowed", stopped: "stopped", waiting: "waiting", running: "never finished" };
const word = (s: string): string => WORDS[s] ?? s;

/** The calls the loop answered by itself, with no step: `false` when it turned the call down. */
function answeredIn(calls: readonly ReplayedCall[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const c of calls) for (const m of c.request.messages) for (const b of blocksOf(m.content)) if (b.type === "tool_result") out.set(b.toolUseId, !b.isError);
  return out;
}

function compare(rec: RunRecording, run: Run, calls: readonly ReplayedCall[]): StepCompared[] {
  const out: StepCompared[] = [];
  const now = new Map(run.steps.flatMap((s) => (s.toolUseId ? [[s.toolUseId, s] as const] : [])));
  const answered = answeredIn(calls), titles = new Map(rec.actions.map((a) => [sanitizeToolName(a.id), a.title])), last = rec.turns.at(-1);
  for (const t of rec.turns) for (const u of t.uses) {
    const s: Step | undefined = now.get(u.id), said = answered.get(u.id);
    const is = s ? word(s.status) : said === undefined ? "not run" : said ? "answered" : "turned down";
    // A call with no step in the file was answered by the loop itself, and how is not kept: any answer is the same. The last
    // turn's answer, when the run stopped there, was seen by nobody.
    const was = u.result ? word(u.result.status) : s?.status === "ok" || (!s && (said !== undefined || t === last)) ? is : "answered";
    out.push({ n: out.length + 1, name: u.name, title: s?.title ?? titles.get(u.name) ?? toolNameWords(u.name), was, now: is, same: was === is, ...(was !== is && s?.error ? { why: s.error } : {}) });
    // What a script or a list of changes did by itself, call by call.
    const made = s ? partsOf(s, run).flatMap((id) => run.steps.find((x) => x.id === id) ?? []) : [], parts = u.parts ?? [];
    for (let i = 0; i < Math.max(made.length, parts.length); i++) {
      const a = parts[i], b = made[i], then = a ? word(a.result.status) : "not run", now = b ? word(b.status) : "not run";
      const name = sanitizeToolName(a?.action ?? b?.action ?? "");
      out.push({ n: out.length + 1, name, title: b?.title ?? titles.get(name) ?? toolNameWords(name), was: then, now, same: then === now && (!a || !b || a.action === b.action), ...(then !== now && b?.error ? { why: b.error } : {}) });
    }
  }
  return out;
}

export async function replayRun(rec: RunRecording, more: Partial<RunOptions> = {}): Promise<ReplayReport> {
  const p = new ReplayPlatform(rec);
  const modelCalls = p.left, conversationId = await around(rec, p);
  const { run } = await runTurn(p, {
    text: rec.prompt, signal: p.stop.signal, ...(conversationId ? { conversationId } : {}),
    options: {
      mode: rec.mode, research: rec.research, maxSteps: rec.maxSteps, model: rec.model, provider: rec.provider, interactionMode: rec.interactionMode, thinking: rec.thinking, contextWindow: rec.contextWindow,
      tokenBudget: rec.budget, costBudgetUsd: rec.costBudgetUsd, planFirst: rec.planFirst, asked: rec.asked,
      // Memory holds what the file has of it. In a file made before settings were kept, it is there for a run that used it.
      memory: rec.actions.some((a) => a.appId === AGENT_APP_ID), ...optionsFrom(rec.with),
      control: p.control,
      hooks: { onEvent: (event) => { const said = event === "Stop" ? p.sentOn : undefined; return said ? { decision: "continue", reason: said } : undefined; } },
      // Nothing is summarised: that takes a model.
      autoCompact: false, ...more,
    } as RunOptions,
  });
  const steps = compare(rec, run, p.calls);
  const ended = run.status === rec.status && (run.reason ?? "") === (rec.reason ?? "");
  return {
    title: rec.title, same: ended && steps.every((s) => s.same) && !p.extra && !p.left, steps,
    was: { status: rec.status, ...(rec.reason ? { reason: rec.reason } : {}) },
    now: { status: run.status, ...(run.reason ? { reason: run.reason } : {}), ...(run.error ? { error: run.error } : {}) },
    modelCalls, unused: p.left, extra: p.extra, unknown: p.unknown, calls: p.calls, gaps: rec.gaps, run,
  };
}
