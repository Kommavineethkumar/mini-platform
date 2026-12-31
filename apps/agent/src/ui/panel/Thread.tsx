// The side panel's transcript: the chat as turns. Earlier turns fold to one line each (what was asked, how it ended,
// when); the latest is shown whole: the prompt, one activity line that opens to the steps, then the reply. While a live
// run waits on the person the task is paused and a handoff card at the foot of the thread says so; a run that ended
// with a request still open only points at it. An ended run leaves its outcome as compact cards (panel/Results.tsx);
// one still writing shows the reply as it comes.
import { Button, Icon, LinkButton, Pill, Spinner, ago } from "@mini/kit";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { withoutBlock } from "../../core/compare";
import type { Conversation, Run, Step } from "../../core/types";
import { OtherModel, WaitWords } from "../run/ModelDown";
import { onToNew, useScrollStop } from "../keyFocus";
import { noAnswer, runFailure } from "../runFailure";
import { AfterChanges } from "../afterChanges";
import { lazyModule } from "../lazy";
import { AppsUsed } from "../AppsUsed";
import { PageAfter } from "../pageafter/PageAfter";
import { UseAnswer } from "../answerBack";
import { AgentFaceStack } from "../agents/AgentFace";
import { elapsedWords, flatFamily, runFamily, type AgentNode } from "../agents/family";
import { reviewRequest } from "../askBridge";
import { BotFace } from "../BotFace";
import { starterLive } from "../bots/startedWork";
import { botName } from "../bots/Thread";
import { answeredLine, childRequest, shownRunStatus, type ChildRequest } from "../childRequests";
import { dur } from "../common";
import { ReplyWithTable } from "../CompareCard";
import type { Controller, UiState } from "../controller";
import { useFlowedText } from "../flow";
import { Markdown } from "../markdown";
import { MeetingOffers } from "../MeetingOffer";
import { useSentMotion } from "../motion";
import { stepTitleMasked } from "../numbersShown";
import { AskCard, LiveDur, QuietLiveSteps, RequestCard, STATUS_LABEL, StepsBlock } from "../parts";
import { runEnd } from "../run/summary";
import { ReceiptCard } from "../ReceiptCard";
import { reviewOf } from "../../core/receipt";
import { SurfaceCard } from "../SurfaceCard";
import { TogetherCard } from "../TogetherCard";
import { PutBack } from "../PutBack";
import { UnreadReply } from "../UnreadReply";
import { AgentsUsed, ResultCards, runEnded } from "./Results";

const LazyWorkDone = lazyModule(() => import("../work/WorkDone").then((m) => m.WorkDone));

/** One exchange: what the person asked and the runs that answered it. */
export interface Turn {
  id: string;
  /** What was asked; empty when a run started by itself (a trigger), where the run's own prompt stands in. */
  prompt: string;
  at: number;
  runIds: string[];
  /** The chat's own lines that fell inside this turn ("Earlier messages were summarized"), in order. */
  notes: string[];
  /** Lines that came before the chat's first turn; only the first turn can carry any. */
  lead?: string[];
}

/** How many earlier turns are listed before "Show earlier turns". */
export const PAST_WINDOW = 12;

/**
 * The chat's items as turns. A message from the person opens a turn and the runs after it belong to it. A run with no
 * message before it (a bot woken by a trigger) is a turn of its own, as is a later run that was given a different
 * prompt than the turn it would otherwise join. `liveRunId` is the run in hand, in case the chat does not list it yet.
 */
export function turnsOf(conv: Pick<Conversation, "items"> | undefined, runs: Readonly<Record<string, Run | undefined>>, liveRunId?: string): Turn[] {
  const out: Turn[] = [];
  let cur: Turn | undefined;
  // Lines before the first turn wait for it: they are drawn above what it asked.
  let lead: string[] = [];
  const open = (turn: Turn): Turn => {
    if (lead.length) turn.lead = lead;
    lead = [];
    out.push(turn);
    return turn;
  };
  for (const it of conv?.items ?? []) {
    if (it.kind === "user") {
      cur = open({ id: it.id, prompt: it.text, at: it.at, runIds: [], notes: [] });
    } else if (it.kind === "run") {
      const own = runs[it.runId]?.prompt?.trim();
      if (!cur || (cur.runIds.length > 0 && !!own && own !== cur.prompt.trim() && own !== runs[cur.runIds[0] ?? ""]?.prompt?.trim())) {
        cur = open({ id: it.id, prompt: "", at: it.at, runIds: [], notes: [] });
      }
      cur.runIds.push(it.runId);
    } else if (cur) {
      cur.notes.push(it.text);
    } else {
      lead.push(it.text);
    }
  }
  if (liveRunId && !out.some((t) => t.runIds.includes(liveRunId))) {
    const run = runs[liveRunId];
    open({ id: `run:${liveRunId}`, prompt: "", at: run?.startedAt ?? Date.now(), runIds: [liveRunId], notes: [] });
  }
  return out;
}

/** The chat's own lines when it has no turn yet to carry them. */
export const looseNotes = (conv: Pick<Conversation, "items"> | undefined): string[] => (conv?.items ?? []).flatMap((it) => (it.kind === "note" ? [it.text] : []));

/**
 * The chat's own lines ("Earlier messages were summarized"), drawn as the full chat draws them (`.note-line`, Chat.tsx).
 * `RunAnnouncer` says one that arrives while the chat is open.
 */
function Notes({ notes }: { notes: readonly string[] | undefined }) {
  if (!notes?.length) return null;
  return <>{notes.map((t, i) => <div key={i} class="note-line" role="note"><span>{t}</span></div>)}</>;
}

/** What a turn was about, in the person's words or else the run's. */
export function turnPrompt(turn: Turn, runs: Readonly<Record<string, Run | undefined>>): string {
  return turn.prompt.trim() || runs[turn.runIds[0] ?? ""]?.prompt?.trim() || runs[turn.runIds[0] ?? ""]?.title?.trim() || "Started by itself";
}

const toolsOf = (run: Run): Step[] => run.steps.filter((x) => x.kind === "tool");
const replyOf = (run: Pick<Run, "segments">): string => run.segments.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("\n\n").trim();

/**
 * What a running run is writing now: the text since its last step (the model turn in hand), or all of it for a run
 * that has taken no step. Empty between steps, when the activity line alone says what it is doing.
 */
export function liveReply(run: Pick<Run, "segments">): string {
  let from = 0;
  for (let i = 0; i < run.segments.length; i++) if (run.segments[i]?.type === "step") from = i + 1;
  return replyOf({ segments: run.segments.slice(from) });
}

/** How long a turn's runs took together, or nothing while none of them has ended. */
export function turnElapsed(turn: Pick<Turn, "runIds">, runs: Readonly<Record<string, Pick<Run, "startedAt"> & Partial<Pick<Run, "endedAt" | "status" | "steps">> | undefined>>): string | undefined {
  let ms = 0;
  let ended = false;
  for (const id of turn.runIds) {
    const run = runs[id];
    if (run?.endedAt === undefined) continue;
    // The footer's own end, so an interrupted run's unknown length is left out here as it is there.
    const end = runEnd(run);
    if (end === undefined) continue;
    ended = true;
    ms += Math.max(0, end - run.startedAt);
  }
  return ended ? elapsedWords(ms) : undefined;
}

const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;

const END_WORDS: Record<string, string> = { done: "Worked for", error: "Failed after", stopped: "Stopped after", interrupted: "Interrupted after" };
/** The same, for a run whose end is not known: no length of time rather than "0s". */
const END_BARE: Record<string, string> = { done: "Worked", error: "Failed", stopped: "Stopped", interrupted: "Interrupted" };

/** A finished run's work in a line: "Worked for 2m 05s · 7 steps", or "Interrupted · 2 steps" when its end is not known;
 *  " · 1 failed" is added when tool calls failed. */
export function activitySummary(run: Pick<Run, "status" | "startedAt" | "endedAt"> & Partial<Pick<Run, "resume">>, tools: readonly (Pick<Step, "endedAt" | "startedAt"> & Partial<Pick<Step, "status">>)[]): string {
  const end = runEnd({ ...run, steps: tools });
  const n = tools.filter((t) => t.status === "error").length;
  const failed = n > 0 ? ` · ${n} failed` : "";
  if (end === undefined) return `${END_BARE[run.status] ?? "Worked"} · ${steps(tools.length)}${failed}`;
  return `${END_WORDS[run.status] ?? "Worked for"} ${dur(Math.max(0, end - run.startedAt))} · ${steps(tools.length)}${failed}`;
}

/**
 * The one line that says what a run is doing right now. The step at work is named with a card or routing number in its
 * title masked (round two hundred and thirty-six, `shownMasked`), as the thread's steps under it are; round two hundred
 * and fifty-one: a sub-agent's title the engine cut part way through a number has the digits left of it hidden
 * (`stepTitleMasked`).
 */
export function liveLine(run: Pick<Run, "status">, tools: readonly (Pick<Step, "status" | "title"> & Partial<Pick<Step, "input" | "subRunId" | "virtual">>)[]): string {
  if (run.status === "waiting") return "Waiting for you";
  const cur = [...tools].reverse().find((t) => t.status === "running");
  // The full chat's words for a model turn with no step yet ("Thinking…"), so the two views say it alike.
  return (cur ? stepTitleMasked(cur).trim() : "") || "Thinking…";
}

const MARK: Record<string, { icon: string; kind: string }> = {
  done: { icon: "check", kind: "ok" }, error: { icon: "warn", kind: "danger" }, interrupted: { icon: "warn", kind: "danger" }, stopped: { icon: "minus", kind: "quiet" },
};

/** How a run ended, as a small mark; a run still going spins, one that waits shows the agent's dot (an earlier turn's row only). */
function StatusMark({ status }: { status: string | undefined }) {
  if (status === "running") return <span class="pn-mark" data-kind="live"><Spinner size={11} /></span>;
  if (status === "waiting") return <span class="pn-mark" data-kind="live"><span class="pn-dot" /></span>;
  const m = MARK[status ?? ""] ?? { icon: "minus", kind: "quiet" };
  return <span class="pn-mark" data-kind={m.kind}><Icon name={m.icon} size={12} /></span>;
}

/**
 * When the thing the live line names began, so its clock agrees with every other clock on that thing. Working, the
 * line names the step in hand: a step that started a sub-agent counts from the sub-agent's own start, as the strip's
 * chip for it counts (`runFamily`), any other step from its own start. Waiting on a sub-agent held on the person, it
 * counts from that sub-agent's start, as its chip does. Otherwise (thinking, or waiting on the run's own request) it
 * counts from the run's start.
 */
export function liveSince(view: Pick<UiState, "runs"> | undefined, run: Run, status: string, tools: readonly Step[], heldBy?: Pick<Run, "startedAt">): number {
  if (status === "waiting") return heldBy?.startedAt ?? run.startedAt;
  const cur = [...tools].reverse().find((t) => t.status === "running");
  if (!cur) return run.startedAt;
  return (cur.subRunId ? view?.runs?.[cur.subRunId]?.startedAt : undefined) ?? cur.startedAt;
}

/**
 * Every tool step of a run under one line. Going, the line is the live status (the step in hand, a spinner, the time
 * so far); ended, it sums the work up. Either way it is folded until pressed, and opens to the steps themselves. A run
 * that waits on the person says so in quiet words beside the attention dot the chat's rows wear (`.sdot`). Who helped
 * is not drawn here: the strip above the composer shows them while the run is going, its result line once it ended.
 * While the run works, the opened list leaves out the step the line already names (it would say the same words again,
 * right under them); a run whose only step is that one has nothing more to open. `open`/`onOpen` let the run's block
 * know whether the steps are on show. An ended run's steps that started sub-agents are left out of the opened list
 * (`omit`): they are the one line placed after the words that led to them, in the same place whether the list is open
 * or not, so opening the list never moves them above those words.
 */
export function Activity({ c, run, open: shown, onOpen, omit }: { c: Controller; run: Run; open?: boolean; onOpen?: (open: boolean) => void; /** Steps the run's block shows elsewhere (an ended run's sub-agent steps, as the line after the words that led to them). */ omit?: ReadonlySet<string> }) {
  const [own, setOwn] = useState(false);
  const open = shown ?? own;
  const setOpen = (v: boolean) => { setOwn(v); onOpen?.(v); };
  const id = useId();
  const tools = toolsOf(run);
  // A run held only on a sub-agent that waits on the person waits for you too (`shownRunStatus`).
  const view = (c as Partial<Controller>).state;
  const status = (view?.runs ? shownRunStatus(view, run) : undefined) ?? run.status;
  const live = status === "running";
  const going = live || status === "waiting";
  // A run that took no step and ended well has nothing to say here: its reply stands alone. Any other still says how
  // it stands (stopped, interrupted, failed, waiting), as a line that does not open.
  if (!tools.length && run.status === "done") return null;
  const waits = status === "waiting";
  const now = going ? liveLine({ status }, tools) : "";
  const named = live ? [...tools].reverse().find((t) => t.status === "running") : undefined;
  // Nor, while the run waits, the step its handoff card shows: "Wants to: Create a note" would only repeat the card.
  const carded = waits && view?.session ? handoffStep(view, run) : undefined;
  // What there is to open besides the step the live line names.
  const others = tools.filter((t) => t !== named && t !== carded && !omit?.has(t.id));
  // Opened while it works, the line sums the work up ("Working · 2 steps") and the list is every step in the order they
  // were taken, the one in hand last, as the ended run's opened list reads: never the step in hand above the earlier ones.
  const summed = !!named && open && others.length > 0;
  const listed = summed ? tools.filter((t) => t !== carded && !omit?.has(t.id)) : others;
  const text = summed ? `Working · ${steps(tools.length)}` : going ? now : tools.length ? activitySummary(run, tools) : (STATUS_LABEL[run.status] ?? run.status);
  const held = waits && view?.runs ? childRequest(view, run)?.run : undefined;
  const since = summed ? run.startedAt : going ? liveSince(view, run, status, tools, held) : run.startedAt;
  const inner = (
    <>
      {/* Work that ended well needs no mark: the words say it. */}
      {run.status !== "done" && !waits && <StatusMark status={run.status} />}
      {waits && <span class="sicon" data-s="waiting" aria-hidden="true"><span class="sdot" /></span>}
      <span class="pn-act-t num">{text}</span>
      {going && <LiveDur from={since} live label="Elapsed time" />}
    </>
  );
  return (
    <div class="pn-act" data-live={live ? "" : undefined} data-going={going ? "" : undefined} data-waiting={waits ? "" : undefined} data-open={open && listed.length ? "" : undefined}>
      {others.length ? (
        <button type="button" class="pn-act-line" aria-expanded={open} aria-controls={open ? id : undefined} title={going ? `${now} · ${steps(tools.length)} so far` : undefined} onClick={() => setOpen(!open)}>
          {inner}
          <Icon name={open ? "down" : "right"} size={12} color="var(--faint)" />
        </button>
      ) : (
        <div class="pn-act-line">{inner}</div>
      )}
      {/* The line above holds the one spinner: a call in hand in the opened list is a static dot (`QuietLiveSteps`). */}
      {open && listed.length > 0 && <div id={id} class="pn-act-steps"><QuietLiveSteps.Provider value={true}><StepsBlock steps={listed} run={run} c={c} compact /></QuietLiveSteps.Provider></div>}
    </div>
  );
}

/** Who the reply is from, in a bot's chat: the bot's own face and name. A plain chat has no by-line; the reply stands alone. */
export function ReplyBy({ s, conv, live }: { s: UiState; conv: Conversation | undefined; live?: boolean }) {
  if (!conv?.bot) return null;
  return (
    <div class="pn-by">
      <BotFace s={s} bot={conv} size="sm" still={!live} />
      <b>{botName(conv)}</b>
    </div>
  );
}

/**
 * The reply a run is writing, under its activity line. It listens to the run's own tokens (`subscribeRun`), which reach
 * the rest of the panel only now and then, and lets the text flow in with the caret at its end.
 */
export function StreamingReply({ c, run }: { c: Controller; run: Run }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => (typeof c.subscribeRun === "function" ? c.subscribeRun(run.id, () => redraw(undefined)) : undefined), [c, run.id]);
  const now = c.state?.runs?.[run.id] ?? run;
  const text = now.comparing ? withoutBlock(liveReply(now), true) : liveReply(now);
  const shown = useFlowedText(text, true);
  if (!text) return null;
  return <div class="msg-agent pn-reply" data-live=""><Markdown text={shown} caret /></div>;
}

/** Whether a step started sub-agents: one helper (`subRunId`) or a fan-out of several (`children`). */
const startsAgents = (st: Pick<Step, "subRunId" | "children">): boolean => !!st.subRunId || !!st.children?.length;

/**
 * An ended run's reply in two parts, around the first step that started a sub-agent: the text it wrote before handing
 * work off (the lead-in that line follows from), and the rest. With no such step, all of it is the lead-in.
 */
export function replySplit(run: Pick<Run, "segments" | "steps">): { before: string; after: string } {
  const agentSteps = new Set(run.steps.filter(startsAgents).map((st) => st.id));
  const at = run.segments.findIndex((x) => x.type === "step" && agentSteps.has(x.stepId));
  if (at < 0) return { before: replyOf(run), after: "" };
  return { before: replyOf({ segments: run.segments.slice(0, at) }), after: replyOf({ segments: run.segments.slice(at) }) };
}

/** A run's reply cut at some of its steps: its text pieces in order, with a mark where each of those steps stood. */
export type ReplyPiece = { text: string } | { stepId: string };

/** The reply as pieces, cut at each step in `at` (in the order the run took them). Empty text between cuts is left out. */
export function replyPieces(run: Pick<Run, "segments">, at: ReadonlySet<string>): ReplyPiece[] {
  const out: ReplyPiece[] = [];
  let text: string[] = [];
  const flush = () => {
    const t = text.join("\n\n").trim();
    if (t) out.push({ text: t });
    text = [];
  };
  for (const seg of run.segments) {
    if (seg.type === "text") text.push((seg as { text: string }).text);
    else if (seg.type === "step" && at.has(seg.stepId)) {
      flush();
      out.push({ stepId: seg.stepId });
    }
  }
  flush();
  return out;
}

/**
 * What the person answered, per step of the run it came up through: the step's own question or request, and those of the
 * sub-agents it started (their runs as loaded), so a card that went away leaves one quiet line where it was. The card of a list of
 * changes stays, and says itself that they were made or that the person said no.
 */
export function answeredBy(run: Pick<Run, "steps">, runs: Readonly<Record<string, Pick<Run, "steps"> | undefined>> | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const sub = (id: string | undefined) => (id ? runs?.[id]?.steps ?? [] : []).flatMap((x) => answeredLine(x) ?? []);
  for (const st of run.steps) {
    const lines = [(st.together ? undefined : answeredLine(st)) ?? [], sub(st.subRunId), ...(st.children ?? []).map((ch) => sub(ch.subRunId))].flat();
    if (lines.length) out.set(st.id, lines);
  }
  return out;
}

/** One answered request or question, as a muted line of its own (`answeredLine`). */
function Answered({ lines }: { lines: readonly string[] | undefined }) {
  return <>{lines?.map((t, i) => <div key={i} class="ask-answered" title={t}>{t}</div>)}</>;
}

/**
 * One run of a turn: who answers, the activity line, anything it showed, what it left, and the reply. An ended run's
 * sub-agents are one quiet line placed after the words that led to them, and each question or request the person
 * answered (its own or a sub-agent's) leaves one muted line where it stood (`answeredLine`). What it waits on you for (`needs`, the
 * handoff card) comes after the reply: the agent's lead-in ("Before I start I need one thing from you.") is read first.
 */
export function RunBlock({ c, s, run, conv, needs }: { c: Controller; s: UiState; run: Run; conv: Conversation | undefined; needs?: ComponentChildren }) {
  const [stepsOpen, setStepsOpen] = useState(false);
  const tools = toolsOf(run);
  const live = run.status === "running";
  // A run held only on a sub-agent that waits on the person is not writing: what it wrote before it handed the work off
  // is its lead-in to the handoff card, read before the card as for a run that waits on its own question.
  const held = live && shownRunStatus(s, run) === "waiting";
  const writing = live && !held;
  // What the person answered stays as a quiet line where its card was: after the words that led to it. The sub-agents
  // the run used are one line after the words that led to the first of them.
  // A sub-agent's answer is read from its own run, so those not in memory are read once.
  const unread = run.steps.flatMap((st) => [st.subRunId, ...(st.children ?? []).map((ch) => ch.subRunId)]).filter((id): id is string => !!id && !s.runs[id]).join(",");
  useEffect(() => {
    if (!unread || typeof c.loadRun !== "function") return;
    for (const id of unread.split(",")) void c.loadRun(id).catch(() => undefined);
  }, [unread]);
  const answered = answeredBy(run, s.runs);
  const agentSteps = new Set(run.steps.filter(startsAgents).map((st) => st.id));
  const agentAt = run.segments.flatMap((x) => (x.type === "step" && agentSteps.has(x.stepId) ? [x.stepId] : []))[0];
  const cuts = new Set([...answered.keys(), ...(agentAt ? [agentAt] : [])]);
  const pieces = writing ? [] : replyPieces(run, cuts);
  const placed = new Set(pieces.flatMap((p) => ("stepId" in p ? [p.stepId] : [])));
  // Once the run has ended its sub-agents are the line after the words that led to them, whether its steps are open or
  // not: the opened list leaves those steps out, so the order reads the same both ways (text first, then what it led to).
  const omit = runEnded(run) && agentSteps.size ? agentSteps : undefined;
  const used = <AgentsUsed c={c} s={s} run={run} />;
  return (
    <>
    <h2 class="visually-hidden">{conv?.bot ? botName(conv) : "The agent"} answered</h2>
    <div class="pn-run" data-run={run.id} data-status={run.status}>
      <ReplyBy s={s} conv={conv} live={live || run.status === "waiting"} />
      <Activity c={c} run={run} open={stepsOpen} onOpen={setStepsOpen} omit={omit} />
      {tools.map((st) => (st.surface ? <SurfaceCard key={st.id} step={st} run={run} c={c} /> : st.together ? <TogetherCard key={st.id} step={st} run={run} c={c} /> : null))}
      {tools.map((st) => { const receipt = reviewOf(st); return receipt ? <ReceiptCard key={st.id} review={receipt} c={c} /> : null; })}
      <ResultCards c={c} run={run} />
      {writing && [...answered].map(([id, lines]) => <Answered key={id} lines={lines} />)}
      {writing && <StreamingReply c={c} run={run} />}
      {pieces.map((p, i) => ("text" in p
        ? <div key={i} class="msg-agent pn-reply"><ReplyWithTable run={run} text={run.comparing ? withoutBlock(p.text, false) : p.text} c={c} words={(t) => <Markdown text={t} />} /></div>
        : <Fragment key={p.stepId}><Answered lines={answered.get(p.stepId)} />{p.stepId === agentAt && used}</Fragment>))}
      {(writing || !agentAt || !placed.has(agentAt)) && used}
      {!writing && [...answered].filter(([id]) => !placed.has(id)).map(([id, lines]) => <Answered key={id} lines={lines} />)}
      {!live && <MeetingOffers run={run} c={c} />}
      <PutBack c={c} run={run} showSources />
      {needs}
      {run.status === "running" && run.modelWait && <div class="pn-wait muted"><WaitWords wait={run.modelWait} c={c} /></div>}
      {!live && noAnswer(run) && <div class="pn-wait muted">{noAnswer(run)}</div>}
      {run.status === "error" && run.error && <div class="pn-error" title={run.error}>{runFailure(run)?.text ?? run.error}</div>}
      <OtherModel run={run} c={c} />
    </div>
    </>
  );
}

function TurnRuns({ c, s, turn, conv, needs }: { c: Controller; s: UiState; turn: Turn; conv: Conversation | undefined; needs?: { runId: string; node: ComponentChildren } }) {
  return (
    <>
      {turn.runIds.map((id) => {
        const run = s.runs[id];
        return run ? <RunBlock key={id} c={c} s={s} run={run} conv={conv} needs={needs?.runId === id ? needs.node : undefined} /> : <UnreadReply key={id} c={c} id={id} />;
      })}
    </>
  );
}

/** Every sub-agent the runs of a turn used. */
export function turnAgents(s: UiState, turn: Pick<Turn, "runIds">, now = Date.now()): AgentNode[] {
  return turn.runIds.flatMap((id) => flatFamily(runFamily(s, s.runs[id], now)));
}

/**
 * An earlier turn on one line: how it ended, what was asked, who helped, how long it took and when. Pressing it opens
 * the reply underneath.
 */
export function PastTurn({ c, s, turn, conv, loaded = 0 }: { c: Controller; s: UiState; turn: Turn; conv: Conversation | undefined; loaded?: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const last = s.runs[turn.runIds[turn.runIds.length - 1] ?? ""];
  const prompt = turnPrompt(turn, s.runs);
  const status = last?.status;
  const took = turnElapsed(turn, s.runs);
  // Who helped is read from the turn's own runs and the sub-runs loaded so far, so it is worked out again only when
  // one of those changes, not on every notification for every row listed.
  const agents = useMemo(() => turnAgents(s, turn), [loaded, ...turn.runIds.map((rid) => s.runs[rid])]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: not an <li>: a reply drawn inside one would take the browser's nested-list bullets and margins
    <div role="listitem" class="pn-past" data-turn={turn.id} data-open={open ? "" : undefined}>
      <button type="button" class="pn-past-row" aria-expanded={open} aria-controls={open ? id : undefined} title={prompt} onClick={() => setOpen(!open)}>
        <StatusMark status={status ?? (turn.runIds.length ? undefined : "stopped")} />
        <span class="pn-past-t">{prompt}</span>
        {status && <span class="visually-hidden">{STATUS_LABEL[status] ?? status}</span>}
        {agents.length > 0 && <AgentFaceStack s={s} agents={agents} max={2} size="xs" />}
        {agents.length > 0 && <span class="visually-hidden">{agents.length === 1 ? "Used 1 helper" : `Used ${agents.length} helpers`}</span>}
        {/* How long it took is read out; on screen it waits for the opened turn's activity line, at every width. */}
        {took && <span class="pn-past-dur visually-hidden">Took {took}</span>}
        <time class="pn-past-at num" dateTime={new Date(turn.at).toISOString()}>{ago(turn.at)}</time>
        <Icon name={open ? "down" : "right"} size={12} color="var(--faint)" />
      </button>
      {open && (
        <div id={id} class="pn-past-body">
          <Notes notes={turn.lead} />
          <Notes notes={turn.notes} />
          {turn.runIds.length ? <TurnRuns c={c} s={s} turn={turn} conv={conv} /> : <div class="pn-quiet">No reply was written for this message.</div>}
        </div>
      )}
    </div>
  );
}

/** What the agent is waiting for, in a sentence. */
export function handoffLine(step: Pick<Step, "virtual" | "title" | "ask">): string {
  if (step.virtual === "ask") {
    const kind = step.ask?.waitFor?.kind;
    if (kind === "sign-in") return "It needs you to sign in before it can go on.";
    if (kind === "mfa") return "It needs you to confirm a sign-in code before it can go on.";
    if (kind === "captcha") return "It needs you to pass a check it cannot do itself.";
    return "It has a question for you before it can go on.";
  }
  // The request card underneath names the step itself (its title and its "what" line): the sentence does not say it again.
  return "It needs your approval before it can go on.";
}

/**
 * The task is paused on the person: who needs them, for what, and the card that answers it. With `child` the step is a
 * sub-agent's: the sentence names it, and the card answers the sub-agent's own request (by its id, as askBridge does).
 */
export function HandoffCard({ c, conv, step, child }: { c: Controller; conv: Conversation | undefined; step: Step; child?: Pick<ChildRequest, "name" | "run"> }) {
  const id = useId();
  const ask = step.virtual === "ask" || (!!child && !!step.ask);
  const line = child ? handoffLine({ ...step, virtual: ask ? "ask" : step.virtual }).replace(/^It /, `${child.name} `) : handoffLine(step);
  return (
    <section class="pn-handoff" aria-labelledby={id} data-handoff={ask ? "ask" : "request"} data-child-run={child?.run.id}>
      <div class="pn-handoff-head">
        <div class="pn-handoff-title">
          <span class="pn-dot" aria-hidden="true" />
          <h3 id={id} class="pn-handoff-t">{conv?.bot ? `${botName(conv)} needs you` : "The agent needs you"}</h3>
        </div>
        <p class="pn-handoff-s">{line} The task is paused until you answer.</p>
      </div>
      {ask ? <AskCard key={step.id} step={step} c={c} /> : <RequestCard key={step.id} step={step} c={c} {...(child ? { runId: child.run.id, source: child.name } : {})} />}
    </section>
  );
}

/**
 * The step a run is paused on, when the run is live and really waiting on the person: its record says it is waiting
 * (or running, with a step that waits) and someone is driving it. That is this panel's own session, or an owner whose
 * heartbeat is fresh (`starterLive`: a full view or another window). A record with no owner to ask is taken at its
 * word, as the full chat takes it. A run that ended (interrupted, stopped, failed, done) with a step still marked
 * waiting has no handoff: nothing is paused on an answer any more.
 */
export function handoffStep(s: Pick<UiState, "session" | "sessions">, run: Run | undefined, now = Date.now()): Step | undefined {
  if (!run || (run.status !== "waiting" && run.status !== "running")) return undefined;
  const step = toolsOf(run).find((x) => x.status === "waiting");
  if (!step) return undefined;
  if (s.session.running && s.session.runId === run.id) return step;
  if (run.resume?.heartbeatAt === undefined) return step;
  return starterLive(s, run, now) ? step : undefined;
}

/**
 * A request one of the run's sub-agents holds on the person, while the run itself waits on nothing of its own and is live
 * as `handoffStep` proves it. The family proves each piece below it the same way (`runFamily`).
 */
export function handoffChild(s: UiState, run: Run | undefined, own: Step | undefined, now = Date.now()): ChildRequest | undefined {
  if (!run || own || (run.status !== "waiting" && run.status !== "running")) return undefined;
  const live = (s.session.running && s.session.runId === run.id) || run.resume?.heartbeatAt === undefined || starterLive(s, run, now);
  return live ? childRequest(s, run, now) : undefined;
}

/**
 * The request a run left open when it ended or lost its owner: the step still says it waits, and the host may still
 * hold the request (it can be allowed, and run, after the run is gone). Not one that has expired.
 */
export function leftOpenRequest(run: Run | undefined, handoff: Step | undefined, now = Date.now()): string | undefined {
  if (!run || handoff) return undefined;
  const step = toolsOf(run).find((x) => x.status === "waiting" && !!x.request);
  if (!step?.request || (step.requestExpiresAt !== undefined && step.requestExpiresAt <= now)) return undefined;
  return step.request;
}

/** What the run was allowed beyond reading, folded to a line. */
export function AllowedLine({ c, run, request }: { c: Controller; run: Run; request: string | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const n = run.grantsUsed.length;
  return (
    <div class="pn-allowed" data-open={open ? "" : undefined}>
      <button type="button" class="pn-allowed-line" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <Icon name="shield" size={12} />
        <span class="pn-allowed-t">Allowed for this task</span>
        <span class="pn-allowed-n num">{n ? n : "Nothing extra"}</span>
        <Icon name={open ? "down" : "right"} size={12} color="var(--faint)" />
      </button>
      {open && (
        <div id={id} class="pn-allowed-body">
          {n ? (
            <div class="chips">{run.grantsUsed.map((a) => <Pill key={a} kind="ok">{a.replace(/\.v\d+$/, "")}</Pill>)}</div>
          ) : (
            <div class="pn-quiet">Nothing extra yet. {run.mode === "read" ? "Look only: it can read, and change nothing." : "Anything that sends something out or deletes asks you first."}</div>
          )}
          <LinkButton tone="muted" style={{ alignSelf: "flex-start" }} onClick={() => reviewRequest(c, request)}>Review requests</LinkButton>
        </div>
      )}
    </div>
  );
}

/** What the person asked in the latest turn, and when. One just sent settles into place. */
function Asked({ at, text }: { at: number; text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useSentMotion(ref, at);
  const words = useRef<HTMLDivElement>(null);
  useScrollStop(words, { role: "group", label: "Your message" }, text);
  const when = new Date(at);
  return (
    <div ref={ref} class="pn-ask">
      <h2 class="visually-hidden">You said</h2>
      <time class="pn-when" dateTime={when.toISOString()} title={when.toLocaleString()}>{ago(at)}</time>
      <div ref={words} class="pn-prompt">{text}</div>
    </div>
  );
}

/** The transcript: earlier turns folded, the latest shown whole, and the handoff card while a live run waits on the person. */
export function PanelThread({ c, s, run }: { c: Controller; s: UiState; run: Run | undefined }) {
  const conv = s.conv;
  const turns = turnsOf(conv, s.runs, run?.id);
  const [extra, setExtra] = useState(0);
  const current = turns[turns.length - 1];
  const past = turns.slice(0, -1);
  const start = Math.max(0, past.length - PAST_WINDOW - extra);
  const waiting = handoffStep(s, run);
  const child = handoffChild(s, run, waiting);
  const leftOpen = leftOpenRequest(run, waiting);
  // Sub-runs load after the rows are drawn: the count tells a row to read who helped again.
  const loaded = Object.keys(s.runs).length;
  if (!current) {
    const loose = looseNotes(conv);
    return loose.length ? <div class="pn-turn"><Notes notes={loose} /></div> : null;
  }
  // The card that answers what the run waits on sits in its run, after the activity line ("Waiting for you") and the
  // agent's lead-in to it, before what the task was allowed.
  const handoff = run && (waiting || child) ? (
    <>
      {waiting && <HandoffCard c={c} conv={conv} step={waiting} />}
      {child && <HandoffCard key={`${child.run.id}:${child.step.id}`} c={c} conv={conv} step={child.step} child={child} />}
    </>
  ) : undefined;
  const inTurn = !!run && !!handoff && current.runIds.includes(run.id);
  return (
    <>
      {past.length > 0 && (
        <div class="pn-earlier">
          {start > 0 && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, ".pn-earlier", ".pn-past-row", 0); setExtra(extra + PAST_WINDOW); }}>Show earlier turns ({start})</Button>}
          {/* biome-ignore lint/a11y/useSemanticElements: see PastTurn: a <ul> here would restyle the lists of an opened reply */}
          <div class="pn-past-list" role="list" aria-label="Earlier turns">
            {past.slice(start).map((t) => <PastTurn key={t.id} c={c} s={s} turn={t} conv={conv} loaded={loaded} />)}
          </div>
        </div>
      )}
      <div class="pn-turn" data-turn={current.id}>
        <Notes notes={current.lead} />
        <Asked key={current.id} at={current.at} text={turnPrompt(current, s.runs)} />
        <Notes notes={current.notes} />
        <TurnRuns c={c} s={s} turn={current} conv={conv} needs={inTurn && run ? { runId: run.id, node: handoff } : undefined} />
      </div>
      {current.runIds.map((id) => <PageAfter key={id} run={id} />)}
      {s.workPanel?.w.outcome && !s.session.running && current.runIds.includes(s.workPanel.w.outcome.run) && <LazyWorkDone key={s.workPanel.w.outcome.run} c={c} s={s} runId={s.workPanel.w.outcome.run} />}
      <AfterChanges c={c} s={s} runIds={current.runIds} />
      {run && runEnded(run) && current.runIds.includes(run.id) && <div class="run-foot"><AppsUsed c={c} run={run} /></div>}
      <UseAnswer c={c} s={s} runIds={current.runIds} />
      {!inTurn && handoff}
      {run && <AllowedLine c={c} run={run} request={waiting?.request ?? child?.step.request ?? leftOpen} />}
      {leftOpen && (
        <p class="pn-left-open" role="note">
          <span>This run ended while a request was open. It may still be waiting in Requests.</span>
          <LinkButton tone="muted" onClick={() => reviewRequest(c, leftOpen)}>Review request</LinkButton>
        </p>
      )}
    </>
  );
}
