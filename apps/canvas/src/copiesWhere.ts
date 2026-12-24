// "On the board Launch plan", Canvas's part (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md, "The way back"): which boards a note,
// a table or a file is on, answered from this device's book (copies.ts) to the app that owns the thing, so that a person who stands in
// the note gets to its frame in one press.
//
// Who may know. Notes about a note, Tables and Files about a file, and the person: the caller is the one the host names, never the
// input. Every other app, every agent's run (one inside those apps too), a guest agent and Mini's own background calls are refused. The
// answer names boards and frames, which the person can see, and never what is on them or any other note or file.
//
// What it leaves out. A board that was deleted, one the person was taken off, one of another project, and a frame that is no longer on its
// board: its record waits for the board's Undo and says nothing meanwhile. It reads storage and never writes. Runs in the worker.
import type { WorkerCtx } from "@mini/sdk/worker";
import { keptPlain } from "@mini/sdk/kept";
import { CANVAS_APP, ON_BOARDS_MOST, type BoardThing, type OnBoard } from "@mini/sdk/onBoards";
import { collabScopeKey } from "@mini/types";
import { COPIES_KEY, COPIES_LIMITS, outAndBackLab, readCopies, type CopyKind } from "./copies";
import { linkParams, placeOf } from "./links";
import { rooms, scopeHere } from "./usedIn";

export interface CopiesWhere { /** The Labs switch: the caller may offer to lay the thing out. */ on: boolean; boards: OnBoard[] }

const TABLES = "dev.mini.tables", FILES = "dev.mini.files";
/** What each may be asked about by, and which records it is. */
const ASKED: Readonly<Record<BoardThing, { by: readonly string[]; kinds: readonly CopyKind[] }>> = {
  note: { by: ["dev.mini.notes"], kinds: ["note"] },
  table: { by: [TABLES, FILES], kinds: ["table"] },
  file: { by: [TABLES, FILES], kinds: ["table", "picture", "slides"] },
};
const FRAME_NAME = 120;

/** The app that owns such things, Canvas itself, or the person. Never another app, and never an assistant working for any of them. */
export const mayAskWhere = (actor: { kind?: string; appId?: string } | undefined, task: unknown, kind: BoardThing): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && !!actor.appId && (actor.appId === CANVAS_APP || ASKED[kind].by.includes(actor.appId))));

const refused = (message: string, code: string) => Object.assign(new Error(message), { code });
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export async function copiesWhere(input: { kind?: unknown; ref?: unknown } | undefined, ctx: WorkerCtx): Promise<CopiesWhere> {
  const kind = input?.kind, ref = input?.ref;
  if (kind !== "note" && kind !== "table" && kind !== "file") throw refused('kind must be "note", "table" or "file"', "invalid_input");
  if (!mayAskWhere(ctx.actor, ctx.task, kind)) throw refused("Only the app a note or a file belongs to can ask which boards it is on.", "forbidden");
  if (typeof ref !== "string" || !ref || ref.length > COPIES_LIMITS.ref) throw refused("ref must be a note's id or a file's path", "invalid_input");
  if (!outAndBackLab(ctx.settings)) return { on: false, boards: [] };
  const get = async (key: string) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
  const { workspace } = ctx.context, { kinds } = ASKED[kind];
  const mine = readCopies(await get(COPIES_KEY)).filter((c) => c.workspace === workspace && c.ref === ref && kinds.includes(c.kind)).sort((a, b) => b.at - a.at);
  if (!mine.length) return { on: true, boards: [] };

  const shared = `${scopeHere(ctx).key}|`, own = `${collabScopeKey("personal", { workspaceId: workspace })}|`, here = placeOf(ctx.context);
  const open = new Map((await rooms(ctx)).list.map((r) => [r.board === null ? shared : `${own}${r.board}`, r]));
  const boards = new Map<string, OnBoard>();
  for (const c of mine) {
    const room = open.get(c.board);
    // One row for a board: the newest, when a thing is on it twice.
    if (!room || boards.has(c.board)) continue;
    // Its own boards have the name they have now; the workspace's is not in the worker's reach, so it is the one of the last time.
    const title = room.board === null ? c.boardTitle ?? room.title : room.title;
    if (c.frame === null) boards.set(c.board, { title, back: room.board ? { board: room.board } : {} });
    else {
      const entry = rec(await get(`${room.prefix}/e/${c.frame}`)), frame = entry?.tomb === true ? null : rec(entry?.value), back = linkParams([c.frame], room.board, here);
      if (frame?.kind !== "frame" || !back) continue;
      const name = keptPlain(frame.text, FRAME_NAME);
      boards.set(c.board, { title, ...(name ? { frame: name } : {}), back });
    }
    if (boards.size === ON_BOARDS_MOST) break;
  }
  return { on: true, boards: [...boards.values()] };
}
