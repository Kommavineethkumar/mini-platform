// What a bot has started elsewhere: the pieces of work its runs began (a sub-task, the children of a parallel step, a
// background helper, work handed to another bot), each in a state the records can prove. The engine keeps no liveness
// for a child run, so a piece is called running only while the run that started it is live and the step that began it
// is still open; a piece whose starter ended without recording how it went is lost, and is said to be.
import { OWNER_TIMEOUT_MS } from "../../core/resume";
import type { ConversationSummary, Run, RunStatus, Step } from "../../core/types";
import type { StartedRun, UiState } from "../uiState";

export type { StartedRun } from "../uiState";

export type StartedState = "running" | "waiting" | "done" | "failed" | "stopped" | "interrupted" | "lost";
export type StartedKind = "sub-task" | "hand-off" | "helper";

export interface StartedPiece {
  /** Stable within the bot: the step, child, job or run it is read from. */
  id: string;
  kind: StartedKind;
  /** What the piece is: the task as it was given. */
  title: string;
  /** Who is doing it (a bot's name, or the role it was given), when the record says. */
  who?: string;
  /** The bot doing it, when it is one this app has. */
  botId?: string;
  state: StartedState;
  startedAt: number;
  endedAt?: number;
  /** The run to open for it. */
  runId?: string;
}

export type StartedView = Pick<UiState, "sessions" | "runs"> & {
  botStarted?: UiState["botStarted"];
  convs?: readonly Pick<ConversationSummary, "id" | "title" | "bot">[];
};

const FROM_RUN: Record<Exclude<RunStatus, "running" | "waiting">, StartedState> = { done: "done", error: "failed", stopped: "stopped", interrupted: "interrupted" };
const FROM_STEP: Record<Exclude<Step["status"], "running" | "waiting">, StartedState> = { ok: "done", error: "failed", denied: "stopped", stopped: "stopped" };
const open = (status: string | undefined): status is "running" | "waiting" => status === "running" || status === "waiting";

/**
 * A piece's state from three records: whether the run that started it is live, the step that began it, and the piece's
 * own run. Its own ending comes first; then the step's last word (a child record can stay "running" after its process
 * is gone); and a piece nothing has closed is running only under a live starter, otherwise lost.
 */
export function pieceState(starterLive: boolean, step: Step["status"] | undefined, own: RunStatus | undefined): StartedState {
  if (own && !open(own)) return FROM_RUN[own];
  if (step && !open(step)) return FROM_STEP[step];
  if (!starterLive) return "lost";
  return own ?? step ?? "running";
}

const STARTED_WORDS: Record<StartedState, string> = {
  running: "Running",
  waiting: "Waiting",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  interrupted: "Interrupted",
  lost: "Lost: the run that started it ended before it reported back",
};

/** A piece's state in words. */
export const startedLine = (piece: Pick<StartedPiece, "state">): string => STARTED_WORDS[piece.state];

/** Whether a piece is still going. */
export const startedGoing = (piece: Pick<StartedPiece, "state">): boolean => open(piece.state);

/**
 * Work handed to another bot, as its run says it stands. A run whose record says it is going but whose owner has not
 * reported within the owner timeout has no one running it: it is lost.
 */
export function handedState(run: StartedRun, now: number): StartedState {
  if (!open(run.status)) return FROM_RUN[run.status];
  return run.beatAt !== undefined && now - run.beatAt > OWNER_TIMEOUT_MS ? "lost" : run.status;
}

/**
 * Whether a run is still being driven: a chat of this view is running it, or its record says it is going and its owner
 * reported within the owner timeout. A record that only says "running" proves nothing (it is never corrected when its
 * process dies).
 */
export function starterLive(view: Pick<UiState, "sessions">, run: Pick<Run, "id" | "conversationId" | "status" | "resume"> | undefined, now: number): boolean {
  if (!run || !open(run.status)) return false;
  const sess = view.sessions[run.conversationId];
  if (sess?.running && sess.runId === run.id) return true;
  const beat = run.resume?.heartbeatAt;
  return beat !== undefined && now - beat <= OWNER_TIMEOUT_MS;
}

/** The prefix of a run's source when another bot handed it the work; the rest is that bot's id. */
export const HANDOFF_SOURCE = "handoff:";

/** Where an opened run came from, when that is somewhere a person can go back to: a bot's chat, or the run that began it. */
export interface CameFrom { words: string; botId?: string; runId?: string }

/**
 * The way back from a run to what started it. Work handed over by a bot, or begun by a bot's run, leads to that bot's
 * chat; a piece begun by a plain chat's run leads to that run. A run a person or a trigger started has nowhere to lead.
 */
export function runCameFrom(run: Pick<Run, "triggerSource" | "parentRunId" | "rootConversationId">, convs: readonly Pick<ConversationSummary, "id" | "title" | "bot">[]): CameFrom | undefined {
  const botOf = (id: string | undefined) => (id ? convs.find((x) => x.bot && x.id === id) : undefined);
  const name = (bot: Pick<ConversationSummary, "title">) => bot.title.trim() || "another bot";
  if (run.parentRunId) {
    const bot = botOf(run.rootConversationId);
    return bot ? { words: `Started by ${name(bot)}`, botId: bot.id } : { words: "Started by another run", runId: run.parentRunId };
  }
  const source = run.triggerSource?.trim() ?? "";
  if (!source.startsWith(HANDOFF_SOURCE)) return undefined;
  const bot = botOf(source.slice(HANDOFF_SOURCE.length));
  return bot ? { words: `Handed over by ${name(bot)}`, botId: bot.id } : undefined;
}

/** How many pieces of handed-over work are going for this bot right now. */
export function handedGoing(view: Pick<StartedView, "botStarted">, botId: string, now: number): number {
  return (view.botStarted?.[botId] ?? []).filter((run) => open(handedState(run, now))).length;
}

function runPieces(view: StartedView, run: Run, live: boolean): StartedPiece[] {
  const out: StartedPiece[] = [];
  for (const step of run.steps) {
    if (step.children?.length) {
      for (const child of step.children) {
        // The step's record of the child first, then the child's own run; a child nothing closed is going only while
        // the step that fanned out is still open under a live run.
        const own = view.runs[child.subRunId]?.status;
        const state: StartedState = !open(child.status) ? FROM_RUN[child.status] : own && !open(own) ? FROM_RUN[own] : live && open(step.status) ? child.status : "lost";
        out.push({ id: child.id, kind: "sub-task", title: child.task, who: child.role, state, startedAt: child.startedAt, endedAt: child.endedAt, runId: child.subRunId });
      }
    } else if (step.subRunId) {
      const own = view.runs[step.subRunId];
      out.push({
        id: step.id,
        kind: step.virtual === "handoff" ? "hand-off" : "sub-task",
        title: step.title,
        who: step.subBotTitle ?? step.subRole,
        ...(step.subBotId ? { botId: step.subBotId } : {}),
        state: pieceState(live, step.status, own?.status),
        startedAt: own?.startedAt ?? step.startedAt,
        endedAt: own?.endedAt ?? step.endedAt,
        runId: step.subRunId,
      });
    }
  }
  for (const job of run.childJobs ?? []) {
    // A job carries no title and no starter of its own (the engine records neither), so it is named by its kind.
    const state: StartedState = job.state === "running" ? (live ? "running" : "lost") : job.state === "error" ? "failed" : job.state;
    out.push({ id: job.id, kind: "helper", title: "Background helper", state, startedAt: job.startedAt, endedAt: job.endedAt, runId: job.runId });
  }
  return out;
}

/**
 * Everything this bot has started elsewhere that this view can read: the pieces of its live run (or, at rest, of its
 * last one), then the work it handed to other bots, newest first.
 */
export function startedWork(view: StartedView, conv: Pick<ConversationSummary, "id" | "lastRunId">, now: number): StartedPiece[] {
  const sess = view.sessions[conv.id];
  const liveId = sess?.running ? sess.runId : undefined;
  const run = view.runs[liveId ?? conv.lastRunId ?? ""];
  const mine = run && run.conversationId === conv.id ? runPieces(view, run, run.id === liveId && open(run.status)) : [];
  const handed = [...(view.botStarted?.[conv.id] ?? [])].sort((a, b) => b.startedAt - a.startedAt).map((r): StartedPiece => {
    const doer = view.convs?.find((c) => c.id === r.conversationId);
    return {
      id: r.id,
      kind: "hand-off",
      title: r.title,
      who: doer?.title.trim() || undefined,
      ...(doer?.bot ? { botId: doer.id } : {}),
      state: handedState(r, now),
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      runId: r.id,
    };
  });
  return [...mine, ...handed];
}
