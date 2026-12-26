// Going to a board, and giving the team one. `boardAsked` reads the board that view params name, of this device or the team's.
// `teamCopyOps` is what a new team board starts with when somebody shares one of their own: every shape, without what is about this
// computer (a source that is a file, a note or a chat, shapeSource.ts) and without the made mark, as in any copy (madeIn.ts). Pure.
import type { CanvasOp } from "./collab";
import { boardOf, copyOps } from "./duplicate";
import { withoutMadeIn } from "./madeIn";
import { buildTree, isBox, type Shape, type ShapeId } from "./model";
import { marked } from "./parts";
import { sourceOf } from "./shapeSource";
import { isTeamBoard } from "./teamBoards";

/** The board named by view params `{board}`, or null for the shared one. */
export function boardAsked(params: unknown): string | null {
  const board = params && typeof params === "object" && !Array.isArray(params) ? (params as { board?: unknown }).board : undefined;
  return isTeamBoard(board) ? board : boardOf(params);
}

function forTeam(s: Shape): Shape {
  if (!isBox(s) || s.source === undefined || sourceOf(s, true)) return s;
  const { source: _, ...rest } = s;
  return rest as Shape;
}

export const teamCopyOps = (doc: ReadonlyMap<ShapeId, Shape>): CanvasOp[] => {
  const w = { doc, tree: buildTree(doc) }, all = new Set(doc.keys());
  return copyOps(new Map([...doc].map(([id, s]) => [id, forTeam(marked(w, id, withoutMadeIn(s), all))])));
};
