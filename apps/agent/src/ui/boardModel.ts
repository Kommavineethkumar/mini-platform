// Labs: Live board (app setting `labsLiveBoard`, off by default; Settings › Labs). What the Agent's view says and offers
// about a task's board, as plain functions over the run's saved board state (core/liveboard/view.ts): the strip's words,
// which controls it shows, the boards the picker offers, and how a board's link becomes a pane to open. No UI here; the
// strip and the picker are in BoardStrip.tsx. Spec: docs/superpowers/specs/2026-12-11-live-board-design.md (sections 2, 3, 8, 10.5).
import { boardStatus, type BoardStatus } from "../core/liveboard/view";
import { AUTO_MIN_STEPS, type BoardMode, type BoardTarget } from "../core/liveboard/types";
import { readSettings } from "../core/settings";
import type { Run } from "../core/types";
import { sameWorkspace } from "../core/workspaceId";
import type { ProjectChoice, UiState } from "./uiState";

/** The Canvas app and the view a board opens in (the same pair the board's own links name, apps/canvas/src/links.ts). */
export const CANVAS_APP = "dev.mini.canvas";
export const CANVAS_VIEW = "main";
/** The message a follow-up sends when the person presses "Continue from this board" without typing anything. */
export const CONTINUE_TEXT = "Continue from this board.";

export const boardLabOn = (settings: Record<string, unknown> | null | undefined): boolean => readSettings(settings ?? {}).labsLiveBoard === true;
export const boardMode = (settings: Record<string, unknown> | null | undefined): BoardMode => readSettings(settings ?? {}).liveBoard;

/** What the person chose for the next message's run. All absent: the setting decides. */
export interface BoardChoice {
  /** The chat it was made in; absent: the new chat. */
  chat?: string;
  /** true: start drawing with the next message. false (a new chat, which cannot keep its side yet): start on Chat. */
  draw?: boolean;
  /** The workspace's or project's board to use (the picker). */
  board?: BoardTarget;
  /** "Continue from this board": the earlier run whose frame the new one reads and links back to. */
  continueFrom?: string;
}

export const hasChoice = (c: BoardChoice | undefined): c is BoardChoice => !!c && (c.draw !== undefined || !!c.board || !!c.continueFrom);

/** A run that is still going (so the switch can still be taken at its next step). */
export const runLive = (run: Pick<Run, "status"> | undefined): boolean => run?.status === "running" || run?.status === "waiting";

/** The task the strip is about: the open chat's running one, else its last one (so a finished board can be continued). */
export function stripRun(s: UiState): Run | undefined {
  const live = s.session.running && s.session.runId ? s.runs[s.session.runId] : undefined;
  if (live) return live.parentRunId ? undefined : live;
  const last = s.conv?.lastRunId ? s.runs[s.conv.lastRunId] : undefined;
  return last && !last.parentRunId ? last : undefined;
}

/** What the person chose for the next message of the chat that is open. A choice made in another chat is not this one's. */
export const choiceOf = (s: Pick<UiState, "boardChoice" | "conv">): BoardChoice | undefined => (s.boardChoice && s.boardChoice.chat === s.conv?.id ? s.boardChoice : undefined);

/** Is the open chat on Canvas? The side it was left on; one that was never switched is a plain chat, unless the setting draws it. */
export const canvasOn = (s: Pick<UiState, "boardChoice" | "conv">, run: Pick<Run, "liveBoard"> | undefined, mode: BoardMode): boolean =>
  choiceOf(s)?.draw ?? s.conv?.canvas ?? (run?.liveBoard?.on === true || mode === "always");

/** The steps of a running task that is not on a board, once there are enough of them for a picture to help. */
export const boardOffer = (run: Pick<Run, "liveBoard" | "status" | "todo"> | undefined): string => {
  const n = run?.todo?.length ?? 0;
  return runLive(run) && !run?.liveBoard?.on && n >= AUTO_MIN_STEPS ? `This task has ${n} steps. Canvas can show them.` : "";
};

/** Canvas was picked and nothing is being drawn: the press shows no board yet, so the strip says when one comes. */
export const BOARD_NEXT = "The next task in this chat is drawn on a board, which opens beside it.";

export type BoardPhase = "none" | "drawing" | "paused" | "waiting" | "refused" | "missing" | "failed" | "closed" | "done";

/** Where the board stands, for the strip's dot and words. `none`: this run has no board. */
export function boardPhase(run: Pick<Run, "liveBoard" | "status"> | undefined): BoardPhase {
  const b = boardStatus(run);
  if (!b || (!b.on && !b.closed)) return "none";
  if (b.closed) return "closed";
  if (run?.status === "done" && run.liveBoard?.finalApplyPending) return "missing";
  const last = b.lastApply;
  if (last && !last.applied) return last.reason === "denied" ? "refused" : last.reason === "unavailable" ? "missing" : "failed";
  if (!runLive(run)) return "done";
  if (!b.frame) return "waiting";
  return b.held.length > 0 ? "paused" : "drawing";
}

const STARTED: Record<NonNullable<BoardStatus["startedBy"]>, string> = {
  always: "your setting draws every task",
  plan: "the plan has several steps",
  model: "the Agent chose to draw it",
  person: "you asked for it",
};

/** Which board the task is on, in words: the chat's own, the project's, the workspace's, or the one this window is in. */
export function boardName(target: BoardTarget | undefined, contexts: ProjectChoice[] | null | undefined): string {
  if (target?.session) return "this chat's own board";
  if (!target?.ws) return "this workspace's board";
  const ws = contexts?.find((c) => sameWorkspace(c.workspace, target.ws));
  if (target.prj) {
    const prj = ws?.projects.find((p) => p.id === target.prj);
    return prj ? `the ${prj.name} project's board` : "the project's board";
  }
  return ws ? `the ${ws.workspaceName} workspace's board` : "the workspace's board";
}

/** The strip's main line. */
export function boardLine(run: Pick<Run, "liveBoard" | "status"> | undefined, contexts?: ProjectChoice[] | null): string {
  const b = boardStatus(run);
  const where = boardName(b?.board, contexts);
  const held = b?.held.length ?? 0;
  const phase = boardPhase(run);
  if (!runLive(run) && (phase === "missing" || phase === "failed" || phase === "refused")) {
    const why = phase === "refused"
      ? "Canvas did not allow the Agent to draw on the board."
      : "The task ended before its last drawing was confirmed.";
    return b?.frame ? `${why} The board may be out of date.` : why;
  }
  switch (phase) {
    case "none": return "";
    case "closed": return "Board closed. The drawing stays on the board as it was; the task carries on without it.";
    case "refused": return "Canvas did not allow the Agent to draw on the board. The task carries on without it.";
    // The writer's two ways of saying that nobody answered Mini's own question yet (core/liveboard/writer.ts).
    case "missing": if (/to draw on the board/.test(b?.lastApply?.error ?? "")) return "The board waits for your yes. Open the request about Canvas and allow the Agent to draw; it draws when it next updates the plan.";
      return "The board is not being drawn: its Canvas pane is closed, or Canvas is not installed. Open the board to let the Agent draw when it next updates the plan.";
    case "failed": return `The last drawing did not reach the board${b?.lastApply?.error ? `: ${b.lastApply.error}` : "."} The Agent tries again at its next step.`;
    case "waiting": return `Starting a board on ${where}. If Mini asks, allow the Agent to draw there.`;
    case "paused": return `Paused on the board: ${held === 1 ? "a step is" : `${held} steps are`} held until an edit made there is answered.`;
    case "done": return `This task's flow is on ${where}. Edits there no longer steer it.`;
    case "drawing": return `Drawing this task on ${where}.`;
  }
}

/** Why the board was started, and which one was picked, for the line under the main one (spec section 3). */
export function boardWhy(run: Pick<Run, "liveBoard" | "status"> | undefined): string {
  const b = boardStatus(run);
  if (!b?.on || !b.startedBy) return "";
  if (b.board?.session) return `Started because ${STARTED[b.startedBy]}. This chat's board is on this device, and only you see it.`;
  const picked = b.board?.prj ? "It is this task's project board" : "It is the board of the workspace this task runs in";
  return `Started because ${STARTED[b.startedBy]}. ${picked}.`;
}

/** The notes after the main line: edits people made that are still open, and the ones waiting for the task's owner. */
export function boardNotes(run: Pick<Run, "liveBoard" | "status"> | undefined): string[] {
  const b = boardStatus(run);
  if (!b?.on || b.closed) return [];
  const out: string[] = [];
  if (!runLive(run)) {
    const unanswered = b.waitingOwner + b.open;
    return unanswered === 0 ? [] : [unanswered === 1 ? "One board edit was left unanswered when the task ended." : `${unanswered} board edits were left unanswered when the task ended.`];
  }
  if (b.waitingOwner > 0) out.push(b.waitingOwner === 1 ? "An edit on the board is waiting for your answer." : `${b.waitingOwner} edits on the board are waiting for your answer.`);
  // `open` is the edits the model has still to answer; the ones handed to the owner are counted apart, not within it.
  const rest = b.open;
  if (rest > 0) out.push(rest === 1 ? "The Agent is considering an edit made on the board." : `The Agent is considering ${rest} edits made on the board.`);
  return out;
}

export interface BoardControls {
  /** "Open board": reopen a linked frame, or open the pane when a running task has not drawn its first frame. */
  open: boolean;
  /** "Continue from this board": the run ended and left a frame. */
  continueFrom: boolean;
}

export function boardControls(run: Pick<Run, "liveBoard" | "status"> | undefined): BoardControls {
  const b = boardStatus(run);
  const live = runLive(run);
  const drawing = !!b?.on && !b.closed;
  const canRecover = live && drawing && b?.lastApply?.applied === false && b.lastApply.reason === "unavailable";
  return { open: !!b?.link || canRecover, continueFrom: !live && !!run && !!b?.frame };
}

export interface BoardPick {
  key: string;
  label: string;
  /** Absent: the board of the chat the task runs in. */
  board?: BoardTarget;
}

/** What the choice means, under the picker: who sees which board. */
export const BOARD_NOTE = "This chat's board is only on this device. Everyone in a workspace or project sees its shared board.";

/** What the picker offers: this chat's own board, then each workspace's board and each of its projects' boards. */
export function boardPicks(contexts: ProjectChoice[] | null | undefined): BoardPick[] {
  const out: BoardPick[] = [{ key: "auto", label: "This chat's board" }];
  for (const c of contexts ?? []) {
    out.push({ key: `ws:${c.workspace}`, label: `${c.workspaceName}: shared board`, board: { ws: c.workspace } });
    for (const p of c.projects) out.push({ key: `prj:${c.workspace}:${p.id}`, label: `${c.workspaceName} › ${p.name}: shared board`, board: { ws: c.workspace, prj: p.id } });
  }
  return out;
}

export const pickKey = (board: BoardTarget | undefined): string => (!board?.ws ? "auto" : board.prj ? `prj:${board.ws}:${board.prj}` : `ws:${board.ws}`);

const PARAM_OK = /^[A-Za-z0-9._~,:-]{1,2000}$/;
// Like Canvas LINK_RULES, accept scoped IDs without widening the other parameters.
const WORKSPACE_PARAM = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/;
const PROJECT_PARAM = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/;

/**
 * The pane to open for a board's link. Canvas gives the link (`mini://open?app=dev.mini.canvas&view=main&go=…`); only a
 * link to Canvas's own board view is followed, and only its plain parameters are passed on. With no usable link the
 * board itself opens, in the task's workspace or project.
 */
export function boardPane(link: string | undefined, board?: BoardTarget): { app: string; view: string; slot: "pane"; params: Record<string, string> } {
  const params: Record<string, string> = {};
  const q = link && /^mini:\/\/open\?/.test(link) ? new URLSearchParams(link.slice(link.indexOf("?") + 1)) : undefined;
  if (q && q.get("app") === CANVAS_APP && (q.get("view") ?? CANVAS_VIEW) === CANVAS_VIEW) {
    for (const [k, v] of q) {
      if (k === "app" || k === "view") continue;
      const rule = k === "ws" ? WORKSPACE_PARAM : k === "prj" ? PROJECT_PARAM : PARAM_OK;
      if (rule.test(v)) params[k] = v;
    }
  }
  // A chat's own board goes by its room's name (apps/canvas/src/chatBoard.ts), which Canvas's link gives; it can be told without one for most chats.
  const own = board?.session ? /^(conv|bot)_([a-z0-9-]{6,40})$/.exec(board.session) : null;
  if (!params.board && own) params.board = `canvas.session.${own[1] === "bot" ? "bot." : ""}${own[2]}`;
  if (!params.ws && board?.ws) params.ws = board.ws;
  if (!params.prj && board?.prj) params.prj = board.prj;
  return { app: CANVAS_APP, view: CANVAS_VIEW, slot: "pane", params };
}
