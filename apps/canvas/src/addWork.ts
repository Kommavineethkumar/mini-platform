// "Add to a task…": a frame, the selected shapes or the whole board as linked work on a task of Board. One press opens Board with
// small view params under one key, `addWork`; Board shows what it got, the person picks the task there, and nothing is written until
// they do. Only a one-line title and the way back travel: no body text, no votes, nobody's name. The way back is a link as links.ts
// reads it (`go`, `board`), and `{}` is the workspace's shared board. Pure; App.tsx reads the board and opens the view.
import { isPersonalWorkspaceId } from "@mini/types";
import { isChatBoard } from "./chatBoard";
import { cut, line, readingOrder, withoutVotes } from "./handoff";
import { LINK_MAX_TARGETS, linkParams, planLink } from "./links";
import { isBox, type Doc, type Rect, type ShapeId, type Tree } from "./model";
import { frameOf } from "./review";
import { isTeamBoard } from "./teamBoards";

export const ADD_WORK_KEY = "addWork";
/** The same words in every app that sends work to a task. */
export const ADD_WORK_LABEL = "Add to a task…";
export const ADD_BOARD_LABEL = "Add this board to a task…";
/** Board's own icon. */
export const ADD_WORK_ICON = "kanban";
export const ADD_WORK_TITLE_MAX = 120;
/** Board, as `openApp` names it (handoff.ts). */
export const BOARD_APP = { id: "dev.mini.teamboard", name: "Board" } as const;

/** View params that open the place again: shapes on a board, or a board. `{}` is the shared board. */
export interface WorkBack { go?: string; board?: string }
export interface AddWork { [ADD_WORK_KEY]: { v: 1; id: string; at: number; from: "canvas"; title: string; back: WorkBack } }

/** The board on screen: a board of the person's own (or a chat's) or another of the team's by its room's name, null for the shared one, and what it is called. */
export interface WorkBoard { board: string | null; title: string }

export interface WorkSource { doc: Doc; tree: Tree; bounds(id: ShapeId): Rect | undefined; frameName(id: ShapeId): string }

/** One line of at most `ADD_WORK_TITLE_MAX`; a cut never leaves half of an emoji. */
const titleOf = (words: string): string => cut(line(words), ADD_WORK_TITLE_MAX).replace(/[\uD800-\uDBFF](?=…?$)/, "");

/** What the board on screen is called: its own name, or the project's or workspace's. A raw id is never a name. */
export function boardTitle(o: { board: string | null; own: string | null; label: { workspace: string; project?: string | undefined } | null; workspace: string | null }): string {
  if (o.board !== null) return titleOf(o.own ?? "") || (isChatBoard(o.board) ? "A chat’s board" : isTeamBoard(o.board) ? "Team board" : "Board");
  const name = titleOf(o.label?.project || o.label?.workspace || "");
  return name && name !== o.workspace && !isPersonalWorkspaceId(name) ? name : "Shared board";
}

/**
 * A board of the person's own is only on their device. In a personal workspace so is Board, and the link works; on a team's
 * task it would be a link that opens for nobody else, so it is said instead of sent.
 */
export const ONLY_HERE = "This board is only on this device, so nobody else could open it from a task. Use the shared board, then try again.";
export const onlyHere = (board: string | null, workspace: string | null | undefined): boolean => board !== null && !isTeamBoard(board) && !!workspace && !isPersonalWorkspaceId(workspace);

/** The words for a selection too large to point at. */
export const workTooMany = (count: number): string =>
  `A task can point to ${LINK_MAX_TARGETS} shapes at most, and ${count} are selected. Select fewer, or put them in one frame and add the frame.`;

/** The selection's own words as a title: the first of its frames and shapes, as a person reads them, that has any. */
function selectionTitle(src: WorkSource, ids: readonly ShapeId[]): string {
  const named = ids.flatMap((id) => {
    const s = src.doc.get(id), b = src.bounds(id);
    if (!isBox(s) || !b) return [];
    const words = titleOf(s.kind === "sticky" ? withoutVotes(s.text ?? "") : s.text ?? "");
    return words ? [{ words, x: b.x, y: b.y }] : [];
  }).sort(readingOrder);
  if (named[0]) return named[0].words;
  const frame = ids.find((id) => src.doc.get(id)?.kind === "frame");
  return frame ? titleOf(src.frameName(frame)) : "";
}

/** What goes to Board for these shapes, or for the whole board when `ids` is null; a sentence when it cannot be sent. */
export function planWork(src: WorkSource, ids: readonly ShapeId[] | null, on: WorkBoard): { ok: true; title: string; back: WorkBack } | { ok: false; message: string } {
  const whole: WorkBack = on.board ? { board: on.board } : {};
  if (ids === null) return { ok: true, title: on.title, back: whole };
  const there = ids.filter((id) => src.doc.has(id));
  const plan = planLink(there, (id) => frameOf(src.doc, src.tree, id));
  if (plan.kind === "none") return { ok: false, message: "Select a frame or shapes, then try again." };
  if (plan.kind === "too_many") return { ok: false, message: workTooMany(plan.count) };
  const go = plan.kind === "frame" ? [plan.frame] : plan.ids;
  const link = linkParams(go, on.board);
  if (!link?.go) return { ok: false, message: "These shapes could not be linked to. Add the whole board instead." };
  return { ok: true, title: selectionTitle(src, go) || on.title, back: { go: link.go, ...whole } };
}

export const addWork = (title: string, back: WorkBack, id: string, at: number): AddWork => ({ [ADD_WORK_KEY]: { v: 1, id, at, from: "canvas", title, back } });
