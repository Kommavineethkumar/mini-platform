// "The bar knows the pane", a dry run in the Agent pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal, Files, the Browser, the Editor, Focus, Recipes and the Reader draw theirs; this is the Agent's.
//
// While the command bar is open over the Agent and the person arrows onto stopping a run, pausing or resuming one, steering
// one, starting a new chat or forking a chat, the shell asks the Agent to draw what it would do. None of these asks first:
// they change nothing outside the Agent, so the bar runs them on Return, and the dry run is the look before that press. It
// matters most where the result is not what the words suggest: with no run named, "Stop the agent's current run" stops the
// newest run going anywhere, which may be a sub-agent's task rather than the run on screen, or a run this view does not show.
//
// Pure: worked out only from what the view already holds (the open chat, the chat list, the runs it loaded and the Tasks
// list as last read). Nothing is read, written, stored or sent. Where the view cannot know (a run it never loaded, a chat it
// does not list), the strip says so instead of guessing.
//
// What the Agent shows can be private (chat titles, prompts, a steering message), so the one sentence that goes to the
// shell's bar never names a chat, a run or the message: names and text are drawn only inside the Agent's own pane.
import type { RunStatus } from "../core/types";
import { forkPreview } from "../core/branch";
import { numbersMasked } from "../core/stain-number";
import { titleMasked } from "./numbersShown";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** A run as the view knows it, from a run it loaded or a row of the Tasks list. */
export interface KnownRun {
  id: string;
  title: string;
  chatId: string;
  status: RunStatus;
  startedAt: number;
  /** Tool steps so far. */
  steps: number;
  /** Started with no view (the CLI, a routine, another app): it takes a stop or a pause at its next step. */
  headless: boolean;
  paused: boolean;
  /** A pause was asked for and the run has not reached its next step yet. */
  pausing: boolean;
  /** A sub-agent's run, started by another run. */
  sub: boolean;
  /** Sub-agents it has going now, newest first, with what each was asked to do. */
  subsGoing: string[];
  /**
   * Round two hundred and sixty-nine: for each of `subsGoing`, the whole task it was cut from where the view holds it (the
   * task a sub-agent's step keeps), so a card or routing number the engine's cut ran through is hidden when it is drawn.
   */
  subsWhole?: readonly (string | undefined)[];
  /**
   * Round two hundred and sixty-nine: for a sub-agent's run, the text its title was cut from where the view holds it (the
   * run's own prompt, else the task the step that started it keeps). Only read to draw the title; never shown.
   */
  whole?: string;
}

type OpenChat = Parameters<typeof forkPreview>[0];

/** The view as the Agent holds it, read when the shell asks. */
export interface AgentDryContext {
  /** The chat open in this view, or null for a new chat. */
  open: OpenChat | null;
  /** The chats this view lists (title by id). */
  chats: readonly { id: string; title: string; archived?: boolean }[];
  runs: readonly KnownRun[];
  /** The Tasks list was read, so the view knows every top-level run as of that read. */
  listed: boolean;
  /** Chats with a turn going or waiting in this view. */
  runningChats: number;
}

export type AgentDryKind = "stop" | "pause" | "resume" | "steer" | "new" | "fork";
export interface AgentDryRun {
  kind: AgentDryKind;
  /** The Agent would refuse this, or it would change nothing. */
  refused: boolean;
  /** What would happen, in a few words. */
  caption: string;
  /** Up to three more lines: which run or chat, what is kept, the catch. */
  detail: string[];
  /** For a steer: the message as the run would get it. */
  quote: string | null;
}

const ACTIONS: Record<string, "stop" | "pause" | "steer" | "new" | "fork"> = {
  "agent.run.cancel.v1": "stop",
  "agent.run.pause.v1": "pause",
  "agent.run.steer.v1": "steer",
  "agent.chat.new.v1": "new",
  "agent.chat.fork.v1": "fork",
};

const LABEL_MAX = 120;
const NAME_MAX = 60;
const QUOTE_MAX = 280;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** One line as the pane shows it: invisible characters made visible, long ones cut. */
export const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(/\s+/g, " ").replace(HIDDEN, "�").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};
const quoted = (s: string) => `“${short(s) || "Untitled"}”`;
const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const fitLabel = (s: string) => (s.length <= LABEL_MAX ? s : `${s.slice(0, LABEL_MAX - 1)}…`);
const going = (r: KnownRun) => r.status === "running" || r.status === "waiting";

type Out = { run: AgentDryRun; label: string };
const make = (kind: AgentDryKind, caption: string, detail: (string | false | undefined)[], label: string, extra: Partial<AgentDryRun> = {}): Out => ({
  run: { kind, refused: false, caption, detail: detail.filter((x): x is string => !!x).slice(0, 3), quote: null, ...extra },
  label: fitLabel(label),
});
const refuse = (kind: AgentDryKind, caption: string, detail: (string | false | undefined)[], label: string): Out => make(kind, caption, detail, label, { refused: true });

/**
 * Round two hundred and forty-eight: a run's title as the strip shows it. A sub-agent's run is titled with the task the
 * model wrote for it, so a card or routing number in it is masked (`numbersMasked`), as the thread, the fan-out's cards and
 * the Agents list show the same task; a run the person started is titled with their own words and shown as written.
 */
const runTitle = (r: KnownRun): string => (r.sub ? subTitle(r.title, r.whole) : r.title);
/**
 * Round two hundred and sixty-nine: a sub-agent's task or title as the strip shows it. The engine titles a sub-agent's step
 * with its task cut at seventy characters and its run with the task's first sentence cut on a word, so a cut can run through
 * a card or routing number and leave digits the shared rule no longer finds ("Sub-agent · Pay with card 4242 4242"). Where
 * the view holds the whole text it was cut from, the title is read against it (`titleMasked`), as the thread and the
 * sub-agent's card read it: the digits left of a number the cut ran through are hidden and the title closed with "…"; any
 * other number is masked as before (`numbersMasked`), and a date or an order number cut the same way stays as written.
 */
const subTitle = (title: string, whole: string | undefined): string => titleMasked(title, whole, numbersMasked);
const chatTitle = (ctx: AgentDryContext, id: string): string | null => (ctx.open?.id === id ? ctx.open.title : ctx.chats.find((c) => c.id === id)?.title) ?? null;
/** "“Fix the build” in “Ring buffers”, 3 steps so far." */
function runWords(ctx: AgentDryContext, r: KnownRun): string {
  const chat = chatTitle(ctx, r.chatId);
  // A sub-agent's run has a chat of its own, titled with its task too, so its name is masked the same way.
  const where = chat && short(chat) !== short(r.title) ? ` in ${quoted(r.sub ? subTitle(chat, r.whole) : chat)}` : "";
  return `${quoted(runTitle(r))}${where}, ${plural(r.steps, "step", "steps")} so far.`;
}
const FINISHED: Record<RunStatus, string> = { running: "is going", waiting: "is waiting", interrupted: "was interrupted", done: "has finished", stopped: "was stopped", error: "failed" };

/** Which run the worker would act on (`findRun`): the one named, or the newest run going, a sub-agent's included. */
type Target =
  | { kind: "run"; run: KnownRun; named: boolean; sub?: string }
  | { kind: "unknown"; id: string }
  | { kind: "none"; sure: boolean };
function targetOf(ctx: AgentDryContext, task: string): Target {
  if (task) {
    const r = ctx.runs.find((x) => x.id === task);
    return r ? { kind: "run", run: r, named: true } : { kind: "unknown", id: task };
  }
  const newest = ctx.runs.filter(going).sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!newest) return { kind: "none", sure: ctx.listed };
  // A sub-agent started after its parent, so while one goes it is the newest run, and the one the Agent would take. Its task
  // is the model's words, shown with a card or routing number masked before a line quotes or cuts it (round 248).
  // Round 269: a sub-agent's step is titled with its task cut by the engine, so it is read against the whole task.
  const sub = newest.sub ? undefined : newest.subsGoing[0];
  return sub ? { kind: "run", run: newest, named: false, sub: subTitle(sub, newest.subsWhole?.[0]) } : { kind: "run", run: newest, named: false };
}
const ELSEWHERE = "A run started elsewhere since this view last looked (a routine, the CLI) could be newer, and that one would be taken instead.";
const unknownLines = (id: string) => [`This view hasn't loaded the run ${quoted(id)}, so it can't say what it is.`, "If no such run exists, the Agent says so and nothing changes."];

function stop(ctx: AgentDryContext, input: DryAsk["input"]): Out {
  const t = targetOf(ctx, str(input.task));
  if (t.kind === "none") {
    return t.sure
      ? refuse("stop", "Nothing would stop: no run is going", ["The Agent answers that there was no run to stop."], "Nothing would stop: no run is going")
      : make("stop", "Would stop the newest run going, if there is one", ["No run this view knows of is going.", ELSEWHERE], "Would stop the newest run going, if there is one");
  }
  if (t.kind === "unknown") return make("stop", "Would stop that run, if it is still going", unknownLines(t.id), "Would stop the named run, if it is still going");
  const r = t.run;
  if (!going(r)) return refuse("stop", `Nothing would stop: that run ${FINISHED[r.status]}`, [runWords(ctx, r)], `Nothing would stop: that run ${FINISHED[r.status]}`);
  const when = r.headless ? "It has no view, so it stops at its next step." : "It stops within a couple of seconds.";
  if (t.sub) {
    return make("stop", `Would stop a sub-task of ${quoted(runTitle(r))}, not the run itself`, [
      `With no run named, the Agent takes the newest run going: the sub-agent working on ${quoted(t.sub)}.`,
      runWords(ctx, r),
      "To stop the whole run, use Stop in its chat.",
    ], "Would stop the newest run going, a sub-agent's task");
  }
  return make("stop", `Would stop ${quoted(runTitle(r))}`, [
    r.sub && !t.named ? `${runWords(ctx, r)} It is a sub-agent's task, not the run that started it.` : runWords(ctx, r),
    r.status === "waiting" ? `It is waiting on you now. ${when}` : `${when} Its steps so far stay in the chat.`,
    !t.named && !ctx.listed && ELSEWHERE,
  ], t.named ? `Would stop the named run, ${plural(r.steps, "step", "steps")} in` : `Would stop the newest run going, ${plural(r.steps, "step", "steps")} in`);
}

function pause(ctx: AgentDryContext, input: DryAsk["input"]): Out {
  const resume = input.resume === true;
  const kind: AgentDryKind = resume ? "resume" : "pause";
  const verb = resume ? "carry on" : "pause";
  const t = targetOf(ctx, str(input.task));
  if (t.kind === "none") {
    return t.sure
      ? refuse(kind, `Nothing would ${verb}: no run is going`, ["The Agent answers that there was no run to change."], `Nothing would ${verb}: no run is going`)
      : make(kind, `Would ${verb} the newest run going, if there is one`, ["No run this view knows of is going.", ELSEWHERE], `Would ${verb} the newest run going, if there is one`);
  }
  if (t.kind === "unknown") return make(kind, `Would ${verb} that run, if it is still going`, unknownLines(t.id), `Would ${verb} the named run, if it is still going`);
  const r = t.run;
  if (!going(r)) return refuse(kind, `Nothing would change: that run ${FINISHED[r.status]}`, [runWords(ctx, r)], `Nothing would change: that run ${FINISHED[r.status]}`);
  const subLine = t.sub ? `With no run named, the Agent takes the newest run going: the sub-agent working on ${quoted(t.sub)}, not the run itself.` : undefined;
  const elsewhere = !t.named && !ctx.listed && ELSEWHERE;
  if (resume) {
    if (!r.paused && !r.pausing && !t.sub) return refuse("resume", `Nothing would change: ${quoted(runTitle(r))} is not paused`, [runWords(ctx, r), elsewhere], "Nothing would change: that run is not paused");
    return make("resume", t.sub ? `Would let a sub-task of ${quoted(runTitle(r))} carry on` : `${quoted(runTitle(r))} would carry on from where it stopped`, [
      subLine ?? runWords(ctx, r),
      r.pausing && !r.paused ? "Its pause has not taken hold yet, so it would simply not stop." : "Messages you sent to steer it still wait for it.",
      elsewhere,
    ], t.sub ? "Would let a sub-agent's task carry on" : "The run would carry on from where it stopped");
  }
  if (r.paused && !t.sub) return refuse("pause", `Nothing would change: ${quoted(runTitle(r))} is already paused`, [runWords(ctx, r)], "Nothing would change: that run is already paused");
  if (r.pausing && !t.sub) return refuse("pause", `Nothing would change: ${quoted(runTitle(r))} is already pausing`, [runWords(ctx, r), "It holds at its next step."], "Nothing would change: that run is already pausing");
  return make("pause", t.sub ? `Would pause a sub-task of ${quoted(runTitle(r))}, not the run itself` : `${quoted(runTitle(r))} would hold at its next step`, [
    subLine ?? runWords(ctx, r),
    r.headless ? "It has no view, so it can stay paused a few minutes at most, then it stops." : "Its steps so far and any steering messages are kept.",
    elsewhere,
  ], t.sub ? "Would pause the newest run going, a sub-agent's task" : "The run would hold at its next step");
}

function steer(ctx: AgentDryContext, input: DryAsk["input"]): Out {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  const task = str(input.task);
  if (!task) return refuse("steer", "The Agent would refuse this: no run is named", ["Steering needs the run to send the message to."], "The Agent would refuse this: no run is named");
  if (!text) return refuse("steer", "The Agent would refuse this: the message is empty", ["Type the message to send to the run."], "The Agent would refuse this: the message is empty");
  const quote = text.length <= QUOTE_MAX ? text : `${text.slice(0, QUOTE_MAX - 1)}…`;
  const t = targetOf(ctx, task);
  if (t.kind !== "run") return make("steer", "Would send this to that run, if it is still going", t.kind === "unknown" ? unknownLines(t.id) : [], "Would send the message to the named run, if it is still going", { quote });
  const r = t.run;
  if (!going(r)) return refuse("steer", `Nothing would be sent: that run ${FINISHED[r.status]}`, [runWords(ctx, r)], `Nothing would be sent: that run ${FINISHED[r.status]}`);
  return make("steer", `${quoted(runTitle(r))} would take this at its next step`, [
    runWords(ctx, r),
    r.paused ? "It is paused, so it reads the message once it carries on." : "It reads it as if you had typed it in the chat.",
  ], `The run would take the message at its next step (${plural(text.length, "character", "characters")})`, { quote });
}

function newChat(ctx: AgentDryContext): Out {
  const keep = ctx.runningChats ? `${plural(ctx.runningChats, "chat that is running keeps", "chats that are running keep")} going.` : "Nothing is running, so nothing else changes.";
  if (!ctx.open) return refuse("new", "Nothing would change: this is a new chat already", [keep], "Nothing would change: a new chat is open already");
  return make("new", "Would open a new, empty chat here", [`${quoted(ctx.open.title)} stays in your chats.`, keep],
    ctx.runningChats ? `Would open a new, empty chat; ${plural(ctx.runningChats, "running chat keeps", "running chats keep")} going` : "Would open a new, empty chat");
}

function fork(ctx: AgentDryContext, input: DryAsk["input"]): Out {
  const id = str(input.conversationId);
  if (!id) return refuse("fork", "The Agent would refuse this: no chat is named", ["Forking needs the chat to copy."], "The Agent would refuse this: no chat is named");
  const itemId = typeof input.itemId === "string" ? input.itemId : "";
  const typed = str(input.title).replace(/\s+/g, " ").slice(0, 120);
  const src = chatTitle(ctx, id);
  if (src === null) return make("fork", "Would copy that chat into a new one, if it exists", [`This view doesn't list the chat ${quoted(id)}, so it can't say what it holds.`, "If no such chat exists, the Agent says so and nothing is made."], "Would copy the named chat into a new one, if it exists");
  const name = typed || `${short(src, 110)} (fork)`;
  const kept = `${quoted(src)} is left as it is.`;
  if (ctx.open?.id !== id) {
    return make("fork", `Would make ${quoted(name)}, a copy of ${quoted(src)}`, [
      itemId ? "It keeps the chat up to the item named; this view can't check that item without the chat open." : "It copies the whole chat.",
      kept,
    ], itemId ? "Would copy the named chat, up to one item, into a new chat" : "Would copy the whole named chat into a new chat");
  }
  const conv = ctx.open;
  let counts: { messages: number; answers: number; branches: boolean };
  if (itemId) {
    const p = forkPreview(conv, itemId);
    if (!p.ok) {
      const why = p.reason === "item_not_found" ? "that chat has no such item" : p.reason === "compacted" ? "that part of the chat was summarized" : "the chat can't be forked there";
      return refuse("fork", `The Agent would refuse this: ${why}`, [p.reason === "compacted" ? "Fork from a later message instead." : kept], `The Agent would refuse this: ${why}`);
    }
    counts = { messages: p.messages, answers: p.answers, branches: p.onlyOpenBranch };
  } else {
    counts = { messages: conv.items.filter((it) => it.kind === "user").length, answers: conv.items.filter((it) => it.kind === "run").length, branches: (conv.branches?.length ?? 0) > 1 };
  }
  const holds = `${plural(counts.messages, "message of yours", "messages of yours")} and ${plural(counts.answers, "answer", "answers")}`;
  return make("fork", `Would make ${quoted(name)}, a copy of ${quoted(src)}`, [
    `It starts with ${holds}${itemId ? ", up to the item named" : ""}.`,
    counts.branches ? `${kept} Only the branch open now is copied.` : kept,
  ], `Would copy this chat into a new one: ${plural(counts.messages, "message", "messages")}, ${plural(counts.answers, "answer", "answers")}`);
}

/**
 * The dry run for an ask, and the one plain sentence the shell's bar shows, or null when the Agent draws nothing for that
 * action. Never names a chat, a run or the message in the sentence; the pane holds those.
 */
export function agentDryRun(ask: DryAsk, ctx: AgentDryContext): Out | null {
  const kind = ACTIONS[ask.action];
  if (!kind) return null;
  const input = ask.input ?? {};
  switch (kind) {
    case "stop": return stop(ctx, input);
    case "pause": return pause(ctx, input);
    case "steer": return steer(ctx, input);
    case "new": return newChat(ctx);
    case "fork": return fork(ctx, input);
  }
}

/** The part of a run the context needs (`Run` as the view loaded it). */
interface RunLike {
  id: string; title: string; prompt?: string; conversationId: string; status: RunStatus; startedAt: number; origin: "ui" | "worker"; paused?: boolean; parentRunId?: string;
  steps: readonly { kind: string; status: string; virtual?: string; subRunId?: string; title: string; startedAt: number; input?: unknown; children?: readonly { task: string; status: string }[] }[];
}
interface RunRowLike { id: string; title: string; conversationId: string; status: RunStatus; startedAt: number; steps: number; origin: "ui" | "worker"; paused?: boolean; parentRunId?: string }
/** The part of the view's state the context is read from (`UiState`). */
export interface AgentDryState {
  conv?: OpenChat | null;
  convs: readonly { id: string; title: string; archived?: boolean }[];
  runs: Readonly<Record<string, RunLike>>;
  sessions: Readonly<Record<string, { running: boolean; runId?: string; pauseRequested?: boolean }>>;
  session?: { running: boolean; runId?: string; pauseRequested?: boolean };
  tasks: { loaded: boolean; readError?: boolean; runs: readonly RunRowLike[]; pausing: readonly string[] };
}

/** The task a step's input keeps (a sub-agent's or a hand-off's), or undefined. */
function stepTask(input: unknown): string | undefined {
  const task = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>).task : undefined;
  return typeof task === "string" ? task : undefined;
}

/** What sub-agents a run has going now, newest first, each with the whole task it was cut from where the step keeps it. */
function subsOf(r: RunLike): { task: string; whole: string | undefined }[] {
  const out: { at: number; task: string; whole: string | undefined }[] = [];
  for (const st of r.steps) {
    if (st.kind !== "tool") continue;
    if (st.virtual === "delegate" && st.subRunId && st.status === "running") out.push({ at: st.startedAt, task: st.title, whole: stepTask(st.input) });
    for (const ch of st.children ?? []) if (ch.status === "running" || ch.status === "waiting") out.push({ at: st.startedAt, task: ch.task, whole: ch.task });
  }
  return out.sort((a, b) => b.at - a.at).map(({ task, whole }) => ({ task, whole }));
}

/** The context, from the view's state. A run the view loaded counts over its row in the Tasks list. */
export function agentDryContext(s: AgentDryState): AgentDryContext {
  const pausing = new Set(s.tasks.pausing);
  for (const ss of [s.session, ...Object.values(s.sessions)]) if (ss?.running && ss.runId && ss.pauseRequested) pausing.add(ss.runId);
  // Round two hundred and sixty-nine: the task each sub-agent's run was started with, from the step that started it in a
  // run the view loaded, so a sub-agent's run listed only in the Tasks list can be read against it too.
  const startedWith = new Map<string, string>();
  for (const r of Object.values(s.runs)) {
    for (const st of r.steps) {
      const task = st.subRunId ? stepTask(st.input) : undefined;
      if (st.subRunId && task !== undefined) startedWith.set(st.subRunId, task);
    }
  }
  const wholeOf = (id: string, prompt?: string): { whole?: string } => {
    const whole = prompt || startedWith.get(id);
    return whole ? { whole } : {};
  };
  const byId = new Map<string, KnownRun>();
  for (const r of s.tasks.runs) {
    byId.set(r.id, { id: r.id, title: r.title, chatId: r.conversationId, status: r.status, startedAt: r.startedAt, steps: r.steps, headless: r.origin === "worker", paused: !!r.paused, pausing: pausing.has(r.id) && !r.paused, sub: !!r.parentRunId, subsGoing: [], ...(r.parentRunId ? wholeOf(r.id) : {}) });
  }
  for (const r of Object.values(s.runs)) {
    const subs = r.status === "running" || r.status === "waiting" ? subsOf(r) : [];
    byId.set(r.id, {
      id: r.id, title: r.title || r.id, chatId: r.conversationId, status: r.status, startedAt: r.startedAt, steps: r.steps.filter((x) => x.kind === "tool").length,
      headless: r.origin === "worker", paused: !!r.paused, pausing: pausing.has(r.id) && !r.paused, sub: !!r.parentRunId,
      subsGoing: subs.map((x) => x.task), ...(subs.length ? { subsWhole: subs.map((x) => x.whole) } : {}),
      ...(r.parentRunId ? wholeOf(r.id, typeof r.prompt === "string" ? r.prompt : undefined) : {}),
    });
  }
  const runningChats = new Set(Object.entries(s.sessions).filter(([, ss]) => ss.running).map(([id]) => id)).size;
  return {
    open: s.conv ?? null,
    chats: s.convs,
    runs: [...byId.values()],
    listed: s.tasks.loaded && !s.tasks.readError,
    runningChats,
  };
}
