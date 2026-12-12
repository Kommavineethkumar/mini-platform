// The side panel's transcript: the chat as turns. Earlier turns fold to one line each (what was asked, how it ended,
// when); the latest is shown whole: the prompt, one activity line that opens to the steps, then the reply. When a step
// waits on the person the task is paused and a handoff card at the foot of the thread says so. An ended run leaves its
// outcome as compact cards (panel/Results.tsx); one still writing shows the reply as it comes.
import { Button, Icon, LinkButton, Pill, Skeleton, Spinner, ago } from "@mini/kit";
import { useEffect, useId, useReducer, useState } from "preact/hooks";
import type { Conversation, Run, Step } from "../../core/types";
import { AgentFaceStack } from "../agents/AgentFace";
import { elapsedWords, flatFamily, runFamily, type AgentNode } from "../agents/family";
import { reviewRequest } from "../askBridge";
import { BotFace } from "../BotFace";
import { botName } from "../bots/Thread";
import type { Controller, UiState } from "../controller";
import { useFlowedText } from "../flow";
import { Markdown } from "../markdown";
import { AskCard, LiveDur, RequestCard, STATUS_LABEL, StepsBlock } from "../parts";
import { SurfaceCard } from "../SurfaceCard";
import { ResultCards } from "./Results";

/** One exchange: what the person asked and the runs that answered it. */
export interface Turn {
  id: string;
  /** What was asked; empty when a run started by itself (a trigger), where the run's own prompt stands in. */
  prompt: string;
  at: number;
  runIds: string[];
  notes: string[];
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
  for (const it of conv?.items ?? []) {
    if (it.kind === "user") {
      cur = { id: it.id, prompt: it.text, at: it.at, runIds: [], notes: [] };
      out.push(cur);
    } else if (it.kind === "run") {
      const own = runs[it.runId]?.prompt?.trim();
      if (!cur || (cur.runIds.length > 0 && !!own && own !== cur.prompt.trim() && own !== runs[cur.runIds[0] ?? ""]?.prompt?.trim())) {
        cur = { id: it.id, prompt: "", at: it.at, runIds: [], notes: [] };
        out.push(cur);
      }
      cur.runIds.push(it.runId);
    } else if (cur) {
      cur.notes.push(it.text);
    }
  }
  if (liveRunId && !out.some((t) => t.runIds.includes(liveRunId))) {
    const run = runs[liveRunId];
    out.push({ id: `run:${liveRunId}`, prompt: "", at: run?.startedAt ?? Date.now(), runIds: [liveRunId], notes: [] });
  }
  return out;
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
export function turnElapsed(turn: Pick<Turn, "runIds">, runs: Readonly<Record<string, Pick<Run, "startedAt" | "endedAt"> | undefined>>): string | undefined {
  let ms = 0;
  let ended = false;
  for (const id of turn.runIds) {
    const run = runs[id];
    if (run?.endedAt === undefined) continue;
    ended = true;
    ms += Math.max(0, run.endedAt - run.startedAt);
  }
  return ended ? elapsedWords(ms) : undefined;
}

const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;

const END_WORDS: Record<string, string> = { done: "Worked for", error: "Failed after", stopped: "Stopped after", interrupted: "Interrupted after" };

/** A finished run's work in a line: "Worked for 2m 05s · 7 steps". */
export function activitySummary(run: Pick<Run, "status" | "startedAt" | "endedAt">, tools: readonly Pick<Step, "endedAt" | "startedAt">[]): string {
  const end = run.endedAt ?? Math.max(run.startedAt, ...tools.map((t) => t.endedAt ?? t.startedAt));
  return `${END_WORDS[run.status] ?? "Worked for"} ${elapsedWords(end - run.startedAt)} · ${steps(tools.length)}`;
}

/** The one line that says what a run is doing right now. */
export function liveLine(run: Pick<Run, "status">, tools: readonly Pick<Step, "status" | "title">[]): string {
  if (run.status === "waiting") return "Waiting for you";
  const cur = [...tools].reverse().find((t) => t.status === "running");
  return cur?.title.trim() || "Thinking";
}

const MARK: Record<string, { icon: string; kind: string }> = {
  done: { icon: "check", kind: "ok" }, error: { icon: "warn", kind: "danger" }, interrupted: { icon: "warn", kind: "danger" }, stopped: { icon: "minus", kind: "quiet" },
};

/** How a run ended, as a small mark; a run still going spins, one that waits shows the agent's dot. */
function StatusMark({ status }: { status: string | undefined }) {
  if (status === "running") return <span class="pn-mark" data-kind="live"><Spinner size={11} /></span>;
  if (status === "waiting") return <span class="pn-mark" data-kind="live"><span class="pn-dot" /></span>;
  const m = MARK[status ?? ""] ?? { icon: "minus", kind: "quiet" };
  return <span class="pn-mark" data-kind={m.kind}><Icon name={m.icon} size={12} /></span>;
}

/**
 * Every tool step of a run under one line. Going, the line is the live status (the step in hand, a spinner, the time
 * so far); ended, it sums the work up. Either way it is folded until pressed, and opens to the steps themselves.
 */
export function Activity({ c, s, run }: { c: Controller; s: UiState; run: Run }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const tools = toolsOf(run);
  const live = run.status === "running";
  const going = live || run.status === "waiting";
  if (!tools.length && !live) return null;
  const family = flatFamily(runFamily(s, run, Date.now()));
  const text = going ? liveLine(run, tools) : activitySummary(run, tools);
  const inner = (
    <>
      <StatusMark status={run.status} />
      <span class="pn-act-t">{text}</span>
      {family.length > 0 && <AgentFaceStack s={s} agents={family} size="xs" />}
      {going && <LiveDur from={run.startedAt} live label="Elapsed time" />}
    </>
  );
  return (
    <div class="pn-act" data-live={live ? "" : undefined} data-open={open ? "" : undefined}>
      {tools.length ? (
        <button type="button" class="pn-act-line" aria-expanded={open} aria-controls={id} title={going ? `${text} · ${steps(tools.length)} so far` : undefined} onClick={() => setOpen(!open)}>
          {inner}
          <Icon name={open ? "down" : "right"} size={10} />
        </button>
      ) : (
        <div class="pn-act-line">{inner}</div>
      )}
      {live && <span class="visually-hidden" role="status">{text}</span>}
      {open && tools.length > 0 && <div id={id} class="pn-act-steps"><StepsBlock steps={tools} run={run} c={c} compact /></div>}
    </div>
  );
}

/** Who the reply is from: the bot's own face and name in a bot's chat, the agent's mark and "Agent" otherwise. */
export function ReplyBy({ s, conv, live }: { s: UiState; conv: Conversation | undefined; live?: boolean }) {
  return (
    <div class="pn-by">
      {conv?.bot ? <BotFace s={s} bot={conv} size="sm" still={!live} /> : <span class="pn-by-mark" aria-hidden="true"><Icon name="agent" size={12} /></span>}
      <b>{conv?.bot ? botName(conv) : "Agent"}</b>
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
  const text = liveReply(c.state?.runs?.[run.id] ?? run);
  const shown = useFlowedText(text, true);
  if (!text) return null;
  return <div class="msg-agent pn-reply" data-live=""><Markdown text={shown} caret /></div>;
}

/** One run of a turn: who answers, the activity line, anything it showed, what it left, and the reply. */
export function RunBlock({ c, s, run, conv }: { c: Controller; s: UiState; run: Run; conv: Conversation | undefined }) {
  const tools = toolsOf(run);
  const live = run.status === "running";
  const text = live ? "" : replyOf(run);
  return (
    <div class="pn-run" data-run={run.id} data-status={run.status}>
      <ReplyBy s={s} conv={conv} live={live || run.status === "waiting"} />
      <Activity c={c} s={s} run={run} />
      {tools.map((st) => (st.surface ? <SurfaceCard key={st.id} step={st} run={run} c={c} /> : null))}
      <ResultCards c={c} s={s} run={run} />
      {live ? <StreamingReply c={c} run={run} /> : text && <div class="msg-agent pn-reply"><Markdown text={text} /></div>}
      {run.status === "error" && run.error && <div class="pn-error" role="alert">{run.error}</div>}
    </div>
  );
}

function TurnRuns({ c, s, turn, conv }: { c: Controller; s: UiState; turn: Turn; conv: Conversation | undefined }) {
  const missing = turn.runIds.filter((id) => !s.runs[id]).join(",");
  useEffect(() => {
    if (!missing || typeof c.loadRun !== "function") return;
    for (const id of missing.split(",")) void c.loadRun(id);
  }, [missing]);
  return (
    <>
      {turn.runIds.map((id) => {
        const run = s.runs[id];
        return run ? <RunBlock key={id} c={c} s={s} run={run} conv={conv} /> : <Skeleton key={id} width="50%" />;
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
export function PastTurn({ c, s, turn, conv }: { c: Controller; s: UiState; turn: Turn; conv: Conversation | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const last = s.runs[turn.runIds[turn.runIds.length - 1] ?? ""];
  const prompt = turnPrompt(turn, s.runs);
  const status = last?.status;
  const took = turnElapsed(turn, s.runs);
  const agents = turnAgents(s, turn);
  return (
    <li class="pn-past" data-turn={turn.id} data-open={open ? "" : undefined}>
      <button type="button" class="pn-past-row" aria-expanded={open} aria-controls={id} title={prompt} onClick={() => setOpen(!open)}>
        <StatusMark status={status ?? (turn.runIds.length ? undefined : "stopped")} />
        <span class="pn-past-t">{prompt}</span>
        {status && <span class="visually-hidden">{STATUS_LABEL[status] ?? status}</span>}
        {agents.length > 0 && <AgentFaceStack s={s} agents={agents} max={2} size="xs" />}
        {agents.length > 0 && <span class="visually-hidden">{agents.length === 1 ? "Used 1 sub-agent" : `Used ${agents.length} sub-agents`}</span>}
        {took && <span class="pn-past-dur num"><span class="visually-hidden">Took </span>{took}</span>}
        <time class="pn-past-at num" dateTime={new Date(turn.at).toISOString()}>{ago(turn.at)}</time>
        <Icon name={open ? "down" : "right"} size={10} />
      </button>
      {open && (
        <div id={id} class="pn-past-body">
          {turn.runIds.length ? <TurnRuns c={c} s={s} turn={turn} conv={conv} /> : <div class="pn-quiet">No reply was written for this message.</div>}
        </div>
      )}
    </li>
  );
}

const lowerFirst = (t: string) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);

/** What the agent is waiting for, in a sentence. */
export function handoffLine(step: Pick<Step, "virtual" | "title" | "ask">): string {
  if (step.virtual === "ask") {
    const kind = step.ask?.waitFor?.kind;
    if (kind === "sign-in") return "It needs you to sign in before it can go on.";
    if (kind === "mfa") return "It needs you to confirm a sign-in code before it can go on.";
    if (kind === "captcha") return "It needs you to pass a check it cannot do itself.";
    return "It has a question for you before it can go on.";
  }
  return `It wants to ${lowerFirst(step.title.trim()) || "take a step"}, and that needs your approval.`;
}

/** The task is paused on the person: who needs them, for what, and the card that answers it. */
export function HandoffCard({ c, conv, step }: { c: Controller; conv: Conversation | undefined; step: Step }) {
  const id = useId();
  return (
    <section class="pn-handoff" aria-labelledby={id} data-handoff={step.virtual === "ask" ? "ask" : "request"}>
      <div class="pn-handoff-head">
        <span class="pn-handoff-mark" aria-hidden="true"><Icon name="hand" size={14} /></span>
        <div class="pn-handoff-words">
          <h3 id={id} class="pn-handoff-t">{conv?.bot ? `${botName(conv)} needs you` : "The agent needs you"}</h3>
          <p class="pn-handoff-s">{handoffLine(step)} The task is paused until you answer.</p>
        </div>
      </div>
      {step.virtual === "ask" ? <AskCard key={step.id} step={step} c={c} /> : <RequestCard key={step.id} step={step} c={c} />}
    </section>
  );
}

/** What the run was allowed beyond reading, folded to a line. */
export function AllowedLine({ c, run, waiting }: { c: Controller; run: Run; waiting: Step | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const n = run.grantsUsed.length;
  return (
    <div class="pn-allowed" data-open={open ? "" : undefined}>
      <button type="button" class="pn-allowed-line" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <Icon name="shield" size={12} />
        <span class="pn-allowed-t">Allowed for this task</span>
        <span class="pn-allowed-n num">{n ? n : "Nothing extra"}</span>
        <Icon name={open ? "down" : "right"} size={10} />
      </button>
      {open && (
        <div id={id} class="pn-allowed-body">
          {n ? (
            <div class="chips">{run.grantsUsed.map((a) => <Pill key={a} kind="ok">{a.replace(/\.v\d+$/, "")}</Pill>)}</div>
          ) : (
            <div class="pn-quiet">Nothing extra yet. {run.mode === "read" ? "Read mode: it can only read." : "Anything external or destructive asks you first."}</div>
          )}
          <LinkButton style={{ alignSelf: "flex-start" }} onClick={() => reviewRequest(c, waiting?.request)}>Review requests</LinkButton>
        </div>
      )}
    </div>
  );
}

/** The transcript: earlier turns folded, the latest shown whole, and the handoff card when the task waits on the person. */
export function PanelThread({ c, s, run }: { c: Controller; s: UiState; run: Run | undefined }) {
  const conv = s.conv;
  const turns = turnsOf(conv, s.runs, run?.id);
  const [extra, setExtra] = useState(0);
  const current = turns[turns.length - 1];
  const past = turns.slice(0, -1);
  const start = Math.max(0, past.length - PAST_WINDOW - extra);
  const waiting = run ? toolsOf(run).find((x) => x.status === "waiting") : undefined;
  if (!current) return null;
  return (
    <>
      {past.length > 0 && (
        <div class="pn-earlier">
          {start > 0 && <Button size="sm" kind="ghost" onClick={() => setExtra(extra + PAST_WINDOW)}>Show earlier turns ({start})</Button>}
          <ul class="pn-past-list" aria-label="Earlier turns">
            {past.slice(start).map((t) => <PastTurn key={t.id} c={c} s={s} turn={t} conv={conv} />)}
          </ul>
        </div>
      )}
      <div class="pn-turn" data-turn={current.id}>
        <div class="pn-prompt" title={ago(current.at)}>{turnPrompt(current, s.runs)}</div>
        {current.notes.map((t, i) => <div key={i} class="note-line" role="status"><span>{t}</span></div>)}
        <TurnRuns c={c} s={s} turn={current} conv={conv} />
      </div>
      {run && <AllowedLine c={c} run={run} waiting={waiting} />}
      {run && waiting && <HandoffCard c={c} conv={conv} step={waiting} />}
    </>
  );
}
