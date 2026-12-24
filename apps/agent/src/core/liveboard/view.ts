// Live board: what the Agent's view needs, as plain functions over saved state (the pane, buttons and settings come later).
import type { AgentSettings } from "../settings";
import type { Run } from "../types";
import { openEdits, ownerEdits } from "./edits";
import type { ApplyResult, BoardTarget, LiveBoardOptions, LiveBoardState } from "./types";

/**
 * `RunOptions.liveBoard` for a new run, from the settings: undefined with the Labs switch off (the run is then exactly as
 * it was before the feature). `draw`: the person switched the chat to Canvas. `canvas`: the side a new chat starts on. `continueFrom`: "Continue from this board". `asks`: the person sent the message themselves.
 */
export function liveBoardOptions(settings: Pick<AgentSettings, "labsLiveBoard" | "liveBoard">, o: { draw?: boolean; canvas?: boolean; board?: BoardTarget; continueFrom?: string; owner?: string; asks?: boolean } = {}): LiveBoardOptions | undefined {
  if (!settings.labsLiveBoard) return undefined;
  return {
    mode: settings.liveBoard,
    ...(o.draw ? { draw: true } : {}),
    ...(o.canvas !== undefined ? { canvas: o.canvas } : {}),
    ...(o.board ? { board: o.board } : {}),
    ...(o.continueFrom ? { continueFrom: o.continueFrom } : {}),
    ...(o.owner ? { owner: o.owner } : {}),
    ...(o.asks ? { asks: true } : {}),
  };
}

/**
 * The options on the side the person left the chat on. On Chat nothing is drawn, whatever the setting says. On Canvas a message
 * is drawn when there is something to draw, so that a short "thanks" does not leave an empty frame.
 */
export function onSide(o: LiveBoardOptions, side: boolean | undefined): LiveBoardOptions {
  if (side === undefined) return o;
  if (side) return { ...o, mode: o.mode === "always" ? "always" : "auto" };
  const { draw: _draw, ...rest } = o;
  return { ...rest, mode: "ask" };
}

export interface BoardStatus {
  /** A board is being drawn for this run. */
  on: boolean;
  /** The person closed it. */
  closed: boolean;
  /** Why it is on. */
  startedBy?: LiveBoardState["startedBy"];
  /** Which workspace's or project's board; absent: the task's own. */
  board?: BoardTarget;
  /** The frame on the board and a link to it, once Canvas has drawn it. */
  frame?: string;
  link?: string;
  /** Edits the Agent has not answered, and edits waiting for the owner. */
  open: number;
  waitingOwner: number;
  /** Steps held right now by the hold rule. */
  held: string[];
  /** The last write to Canvas: `applied: false` with `reason` says why the board is behind (Canvas missing or closed, refused, failed). */
  lastApply?: ApplyResult;
}

/** Which board a run uses and how it stands, for the task pane. Undefined: the run never had a board. */
export function boardStatus(run: Pick<Run, "liveBoard"> | undefined): BoardStatus | undefined {
  const s = run?.liveBoard;
  if (!s) return undefined;
  return {
    on: s.on,
    closed: s.closed === true,
    ...(s.startedBy ? { startedBy: s.startedBy } : {}),
    ...(s.board ? { board: s.board } : {}),
    ...(s.frame ? { frame: s.frame } : {}),
    ...(s.link ? { link: s.link } : {}),
    open: openEdits(s).length,
    waitingOwner: ownerEdits(s).length,
    held: [...s.held],
    ...(s.lastApply ? { lastApply: s.lastApply } : {}),
  };
}
