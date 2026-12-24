// A saved run as a file a developer can run again, offline (tools/replay-agent.mjs): what the model answered at each turn and
// what each step gave back, read from the run and its chat when somebody asks for the file. Nothing is recorded ahead of
// time, and the file goes only where the person puts it. Secrets are taken out first (core/redact-run.ts).
//
// It holds this one run: not the chat around it, not what memory added, not the settings. What a replay has to do without is
// listed in `gaps`, in plain words, so a difference can be told from a gap.
import { COMING_UP, SOURCES } from "./coming-up";
import { virtualActionId } from "./gate";
import { withoutFence } from "./old-results";
import { hiddenIn, redactRun } from "./redact-run";
import { searchedBy } from "./search-apps";
import { sanitizeToolName } from "./tools";
import { AGENT_APP_ID } from "./types";
import type { ActionInfo, ContentBlock, ErrorClass, ModelMessage, Run, Step, StepStatus, Usage } from "./types";
import { VIRTUAL_TOOLS } from "./virtual";
import { DELEGATE_PARALLEL_TOOL, FIND_TOOLS, SEARCH_APPS } from "./virtual-names";

export const RECORDING_KIND = "mini.agent-run";
export const RECORDING_VERSION = 1;
/** It went on after an answer. What sent it back is a setting or a goal of the person's, which the file does not hold: a replay ends at that answer. */
export const SENT_BACK = "Something sent it back to work after an answer, such as an automatic check. A replay ends at that answer.";

/** What a step gave back. */
export interface RecordedResult {
  status: StepStatus;
  output?: unknown;
  error?: string;
  /** The code of a call that failed, as the model was told it. */
  code?: string;
  /** The call waited for the person: what they said. */
  asked?: "allowed" | "denied";
  /** Only the start of the output was kept. */
  cut?: true;
}
export interface RecordedUse {
  id: string;
  name: string;
  input: unknown;
  /** Absent when no step of the run belongs to the call: the loop answers it by itself. */
  action?: string;
  result?: RecordedResult;
  /** The changes a list of changes made by itself (core/together.ts), each with its own result. */
  parts?: { id: string; action: string; input: unknown; result: RecordedResult }[];
  /** The helper this call started, in `helpers`. */
  helpers?: string[];
}
export interface RecordedTurn { text: string; uses: RecordedUse[]; usage?: Usage; ms?: number }
export interface RecordedRun {
  id: string;
  prompt: string;
  status: Run["status"];
  reason?: string;
  error?: string;
  /** The last model call failed like this, and that ended the run. */
  failed?: { message: string; errorClass?: ErrorClass };
  turns: RecordedTurn[];
  /** What the person answered to each question, in order. */
  answers: ({ status: "answered"; text: string } | { status: "cancelled" } | { status: "expired" })[];
}
export interface RunRecording extends RecordedRun {
  kind: typeof RECORDING_KIND;
  version: typeof RECORDING_VERSION;
  /** The Agent's version the file was made with. */
  agent?: string;
  title: string;
  startedAt: number;
  endedAt?: number;
  model?: string;
  provider?: string;
  /** What it was allowed when it began; a run that met planted orders goes on in a stricter mode by itself. */
  mode: Run["mode"];
  interactionMode?: Run["interactionMode"];
  research: boolean;
  thinking?: Run["thinking"];
  maxSteps: number;
  /** Its spending limits, in tokens and in US dollars. */
  budget?: number;
  costBudgetUsd?: number;
  planFirst?: true;
  /** The person asked for it in this chat, in words of their own. */
  asked?: true;
  contextWindow?: number;
  tokens: Usage;
  cost?: Run["cost"];
  /** The actions the run used, as the model was offered them. */
  actions: ActionInfo[];
  helpers: RecordedRun[];
  /** Passwords, card numbers and the like that were taken out. */
  hidden: number;
  gaps: string[];
}

export interface RecordingSource {
  run: Run;
  history?: readonly ModelMessage[];
  contextWindow?: number;
  agent?: string;
  actions: readonly ActionInfo[];
  /** The whole of an output the run keeps apart (`Step.outputRef`). */
  output?(ref: string): Promise<string | undefined>;
  /** A helper's run. */
  helper?(runId: string): Promise<Run | undefined>;
}

const blocksOf = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const isTurn = (s: Step) => s.kind === "model" && s.action !== "compact" && s.action !== "customs";
const isCut = (v: unknown): boolean => !!v && typeof v === "object" && (v as { _truncated?: unknown })._truncated === true;

/** The model's name for the tool of a step, when the chat no longer holds the call itself. */
function toolName(step: Step): string {
  if (step.virtualKind === "fanout" || step.children?.length) return DELEGATE_PARALLEL_TOOL;
  for (const name of VIRTUAL_TOOLS) if (name !== DELEGATE_PARALLEL_TOOL && virtualActionId(name) === step.action) return name;
  return sanitizeToolName(step.action ?? step.title);
}

/** The steps a list of changes made: calls of the loop's own, never the model's. */
const partsOf = (s: Step): string[] => (s.together?.changes ?? []).flatMap((c) => (c.stepId ? [c.stepId] : []));
/** The run's steps the model called for. */
function called(run: Run): Step[] {
  const made = new Set(run.steps.flatMap(partsOf));
  return run.steps.filter((s) => s.toolUseId && !made.has(s.id));
}

interface Said { text: string; uses: { id: string; name: string; input: unknown }[] }

/** The run's own replies in the chat's history: from its prompt on, as many as it had, or nothing when some are no longer there. */
function saidInChat(run: Run, history: readonly ModelMessage[], wanted: number): Said[] | undefined {
  const mine = new Set(called(run).map((s) => s.toolUseId ?? ""));
  const prompt = run.prompt.trim();
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m?.role !== "user") continue;
    const blocks = blocksOf(m);
    if (blocks.some((b) => b.type === "tool_result") || !blocks.some((b) => b.type === "text" && b.text.includes(prompt))) continue;
    const replies = history.slice(i + 1).filter((x) => x.role === "assistant").slice(0, wanted).map((x): Said => {
      const parts = blocksOf(x);
      return {
        text: parts.map((b) => (b.type === "text" ? b.text : "")).join(""),
        uses: parts.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])),
      };
    });
    const ids = new Set(replies.flatMap((r) => r.uses.map((u) => u.id)));
    // The same words may have been sent twice: it is this run's turn only when every call of the run is in it.
    if (replies.length === wanted && [...mine].every((id) => ids.has(id))) return replies;
  }
  return undefined;
}

/** The same from the run alone: its words, and the steps that came after each model call. */
function saidInRun(run: Run): Said[] {
  const texts: string[] = [];
  let steps = true;
  for (const g of run.segments) {
    if (g.type === "step") { steps = true; continue; }
    if (g.type !== "text") continue;
    if (steps) { texts.push(g.text); steps = false; } else texts[texts.length - 1] += g.text;
  }
  const out: (Said & { at: string[] })[] = [], mine = new Set(called(run));
  for (const s of run.steps) {
    if (isTurn(s)) { if (s.status === "ok") out.push({ text: "", uses: [], at: [] }); }
    else if (s.kind === "tool" && s.toolUseId && mine.has(s)) out[out.length - 1]?.uses.push({ id: s.toolUseId, name: toolName(s), input: s.input ?? {} });
  }
  const last = out[out.length - 1];
  // Which turn wrote which words is not kept: the answer is the last turn's, the rest go to the turns before it in order.
  if (last && texts.length) last.text = texts.pop() ?? "";
  texts.forEach((t, i) => { const turn = out[i]; if (turn && turn !== last) turn.text = t; });
  // The loop keeps no step of a look for more tools. Such a turn would read as an answer and end the replay there.
  return out.filter((t) => t === last || t.text.trim() || t.uses.length).map(({ text, uses }) => ({ text, uses }));
}

const CODE = /^Error \(([a-z0-9_]+)\)/;
/** What the model was told of each call: the error's code, or the result's words. */
function toldIn(history: readonly ModelMessage[]): Map<string, { code?: string; text?: string }> {
  const out = new Map<string, { code?: string; text?: string }>();
  for (const m of history) for (const b of blocksOf(m)) {
    if (b.type !== "tool_result") continue;
    const text = typeof b.content === "string" ? b.content : b.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    out.set(b.toolUseId, b.isError ? { code: CODE.exec(text)?.[1] } : { text: withoutFence(text) });
  }
  return out;
}

const parsed = (text: string): unknown => { try { return JSON.parse(text) as unknown; } catch { return text; } };

/** The run keeps the start of a long output. The whole of it is stored apart, or stands in the chat as the model read it. */
async function wholeOutput(step: Step, src: RecordingSource, told: string | undefined): Promise<unknown> {
  const stored = async (ref: string | undefined) => (ref?.startsWith("out:") ? src.output?.(ref).catch(() => undefined) : undefined);
  const text = await stored(step.outputRef) ?? (isCut(step.output) ? told ?? await stored(step.keptRef) : undefined);
  return text === undefined ? step.output : parsed(text);
}

async function recordOne(run: Run, src: RecordingSource, history: readonly ModelMessage[], gaps: Set<string>): Promise<RecordedRun> {
  const calls = run.steps.filter((s) => isTurn(s) && s.status === "ok");
  const inChat = saidInChat(run, history, calls.length);
  const said = inChat ?? saidInRun(run);
  if (said.length < calls.length) gaps.add("Some of its looks for more tools are left out.");
  const told = toldIn(history);
  const byUse = new Map(run.steps.flatMap((s) => (s.toolUseId ? [[s.toolUseId, s] as const] : [])));
  const resultOf = async (s: Step): Promise<RecordedResult> => {
    const was = told.get(s.toolUseId ?? ""), output = await wholeOutput(s, src, was?.text), cut = isCut(output);
    if (cut) gaps.add("Some long results were kept only in part.");
    return {
      status: s.status, ...(output === undefined ? {} : { output }), ...(s.error ? { error: s.error } : {}), ...(was?.code ? { code: was.code } : {}),
      ...(s.waits?.length ? { asked: s.status === "denied" ? "denied" as const : "allowed" as const } : {}), ...(cut ? { cut: true as const } : {}),
    };
  };
  const turns: RecordedTurn[] = [];
  for (const [i, t] of said.entries()) {
    const call = inChat ? calls[i] : undefined;
    const uses: RecordedUse[] = [];
    for (const u of t.uses) {
      const s = byUse.get(u.id);
      if (isCut(u.input)) gaps.add("Some long inputs were kept only in part.");
      if (!s) { uses.push(u); continue; }
      const parts: NonNullable<RecordedUse["parts"]> = [];
      for (const id of partsOf(s)) {
        const part = run.steps.find((x) => x.id === id);
        if (part?.action) parts.push({ id, action: part.action, input: part.input, result: await resultOf(part) });
      }
      const helpers = [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)].filter((x): x is string => !!x);
      uses.push({ ...u, ...(s.action ? { action: s.action } : {}), result: await resultOf(s), ...(parts.length ? { parts } : {}), ...(helpers.length ? { helpers } : {}) });
    }
    turns.push({ text: t.text, uses, ...(call?.tokens ? { usage: call.tokens } : {}), ...(call?.endedAt ? { ms: call.endedAt - call.startedAt } : {}) });
  }
  if (turns.some((t) => t.uses.some((u) => !u.result && u.name === FIND_TOOLS))) gaps.add("Its looks for more tools are not repeated: only the tools it used are there. A run that kept failing can end a step sooner.");
  if (turns.some((t, i) => i < turns.length - 1 && !t.uses.length && t.text.trim())) gaps.add(SENT_BACK);
  const last = run.steps.filter(isTurn).at(-1);
  const failed = run.status === "error" && last?.status === "error" ? { message: run.error ?? last.error ?? "The model call failed.", ...(run.attempts?.at(-1)?.errorClass ? { errorClass: run.attempts.at(-1)?.errorClass } : {}) } : undefined;
  if (run.segments.some((g) => g.type === "steer")) gaps.add("Messages sent while it worked are left out.");
  if ((run.attempts?.length ?? 0) > 1) gaps.add("Model calls that failed and were tried again are left out.");
  if (run.steps.some((s) => s.kind === "agent")) gaps.add("What an outside assistant did by itself is left out.");
  if (run.steps.some((s) => s.kind === "model" && s.action === "compact")) gaps.add("The summary of earlier messages is not made again.");
  return {
    id: run.id, prompt: run.prompt, status: run.status, ...(run.reason ? { reason: run.reason } : {}), ...(run.error ? { error: run.error } : {}), ...(failed ? { failed } : {}),
    turns,
    answers: run.steps.filter((s) => s.virtual === "ask").map((s) => (s.status === "ok" ? { status: "answered" as const, text: s.summary ?? "" } : s.status === "denied" ? { status: "cancelled" as const } : { status: "expired" as const })),
  };
}

/** The run as a recording, with its helpers and without its secrets. */
export async function recordingOf(src: RecordingSource): Promise<RunRecording> {
  const { run } = src;
  const gaps = new Set<string>();
  const main = await recordOne(run, src, src.history ?? [], gaps);
  const helpers: RecordedRun[] = [];
  const seen = new Set([run.id]);
  const wanted = main.turns.flatMap((t) => t.uses.flatMap((u) => u.helpers ?? []));
  for (let id = wanted.shift(); id !== undefined; id = wanted.shift()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const child = await src.helper?.(id).catch(() => undefined);
    if (!child) { gaps.add("A helper's own record is no longer kept."); continue; }
    const made = await recordOne(child, src, [], gaps);
    helpers.push(made);
    wanted.push(...made.turns.flatMap((t) => t.uses.flatMap((u) => u.helpers ?? [])));
  }
  const used = new Set([main, ...helpers].flatMap((r) => r.turns.flatMap((t) => t.uses.flatMap((u) => [...(u.action ? [u.action] : []), ...(u.parts ?? []).map((p) => p.action)]))));
  // One look over many apps asks each of them by itself: it is only on offer where those are.
  if (used.has(COMING_UP)) for (const x of SOURCES) used.add(x.list);
  if (used.has(virtualActionId(SEARCH_APPS))) { for (const id of searchedBy(src.actions)) used.add(id); gaps.add("What each app answered to a search over all of them is left out."); }
  // Several helpers at once are on offer only where there are two things to read.
  if (main.turns.some((t) => t.uses.some((u) => u.name === DELEGATE_PARALLEL_TOOL))) for (const a of src.actions.filter((x) => x.sideEffect === "none" && x.appId !== AGENT_APP_ID).slice(0, 2)) used.add(a.id);
  const clean = redactRun({ ...main, title: run.title, helpers }) as RecordedRun & { title: string; helpers: RecordedRun[] };
  // A call's own id and name only tie the file together: they are put back in case one read like a number to hide.
  for (const [i, r] of [main, ...helpers].entries()) {
    const out = i ? clean.helpers[i - 1] : clean;
    r.turns.forEach((t, j) => { t.uses.forEach((u, k) => { const to = out?.turns[j]?.uses[k]; if (to) Object.assign(to, { id: u.id, name: u.name }); }); });
  }
  const hidden = hiddenIn(clean);
  if (hidden) gaps.add("Passwords, card numbers and the like were taken out.");
  return {
    kind: RECORDING_KIND, version: RECORDING_VERSION, ...(src.agent ? { agent: src.agent } : {}),
    ...clean,
    startedAt: run.startedAt, ...(run.endedAt === undefined ? {} : { endedAt: run.endedAt }), ...(run.model ? { model: run.model } : {}), ...(run.provider ? { provider: run.provider } : {}),
    mode: run.guard?.downgradedFrom ?? run.mode, ...(run.interactionMode ? { interactionMode: run.interactionMode } : {}), research: run.research, ...(run.thinking ? { thinking: run.thinking } : {}), maxSteps: run.maxSteps,
    ...(run.budget ? { budget: run.budget } : {}), ...(run.costBudgetUsd === undefined ? {} : { costBudgetUsd: run.costBudgetUsd }), ...(run.planning ? { planFirst: true as const } : {}), ...(run.asked ? { asked: run.asked } : {}),
    ...(src.contextWindow ? { contextWindow: src.contextWindow } : {}), tokens: run.tokens, ...(run.cost ? { cost: run.cost } : {}),
    actions: src.actions.filter((a) => used.has(a.id)), hidden, gaps: [...gaps],
  };
}

/** Whether a file's content is a recording this version can read; the words say why not. */
export function readRecording(value: unknown): { recording: RunRecording } | { error: string } {
  const r = value as Partial<RunRecording> | null;
  if (!r || typeof r !== "object" || r.kind !== RECORDING_KIND) return { error: "This is not a run saved from Mini's Agent (See steps, Technical details, Save for replay)." };
  if (r.version !== RECORDING_VERSION) return { error: `This run was saved in version ${String(r.version)} of the format; this tool reads version ${RECORDING_VERSION}.` };
  if (typeof r.prompt !== "string" || !Array.isArray(r.turns) || !Array.isArray(r.actions)) return { error: "This saved run is damaged: its request, its turns or its actions are missing." };
  return { recording: { ...r, helpers: r.helpers ?? [], answers: r.answers ?? [], gaps: r.gaps ?? [] } as RunRecording };
}
