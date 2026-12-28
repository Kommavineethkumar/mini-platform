// "Move or copy to another workspace" (docs/design/move-work.md), Canvas's five steps (sdk/types/moveWork.ts says when each is asked).
// The person's own boards are read and written here, in their storage; a team's are named in `need` and `writes`, and Mini's window does
// that as the person. A board there is named after the move's token, and its row on the list is written last and taken off first: what
// stops on the way leaves no half a board anyone can open, and asking again finishes it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { mineId, mineKey } from "@mini/sdk/linked";
import { collabScopeKey } from "@mini/types";
import { type BackInput, changedSince, type GiveInput, isMoveToken, type LeaveInput, type MoveParcel, moverOnly, type Needs, readTake, type RoomOp, type RoomRow, rowsIn, type StepOutput, type TakeInput, type TakeOutput, type UntakeInput, usedThere } from "@mini/types/moveWork";
import { type Boards, cameBack, isOwnBoard, MAX_BOARDS, movedAway, UNDO_MS, updateBoards, withBoard } from "../boards";
import { isChatBoard } from "../chatBoard";
import { CANVAS_ROOM, COORDS, readRoom } from "../collab";
import { COPY_PREFIX } from "../duplicate";
import { FEEDBACK_ROOM } from "../feedback";
import { HISTORY_COPY_PREFIX, HISTORY_ROOM } from "../history";
import { type Doc, isShapeId, type ShapeId, validShape } from "../model";
import { savedRoomName } from "../savedVersions";
import { HELD_SOURCES_KEY } from "../shapeSource";
import { besideBoard, isTeamBoard, MAX_TEAM_BOARDS, onList, readTeamBoards, TEAM_FULL, TEAM_LIST_ROOM, TEAM_PREFIX, type TeamBoardEntry } from "../teamBoards";
import { BOARD_LABEL } from "../widgets";
import { boardThere, bodyOf, type BoardBody, parcelOf, type Row, stateOf } from "./model";

export type MoveActions = {
  "canvas.move.give.v1": { input: GiveInput; output: MoveParcel | Needs };
  "canvas.move.take.v1": { input: TakeInput; output: TakeOutput | Needs };
  "canvas.move.leave.v1": { input: LeaveInput; output: StepOutput | Needs };
  "canvas.move.back.v1": { input: BackInput; output: StepOutput | Needs };
  "canvas.move.untake.v1": { input: UntakeInput; output: StepOutput | Needs };
};
const DONE: StepOutput = { done: true };
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });
const gone = () => refuse("not_found", "That board is no longer here.");
const noToken = () => refuse("invalid_input", "That is not something Mini can bring back.");
const busy = () => refuse("conflict", "Canvas was busy. Try again.");
/** Every workspace has one, and it can't be without. */
const FIRST = "It is the first board here, which every workspace keeps, so it can only be copied.";
const UNREAD = "This version of Canvas can’t read all of this board. Update Mini, then try again.";
const FULL = `There are ${MAX_BOARDS} boards there, as many as Canvas keeps. Delete one there first.`;

// ---------------------------------------------------------------- this device's boards

interface Entry { value?: unknown; seq?: number; tomb?: boolean }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const roomAt = (room: string): string => `collab/v1/p/${room}`;
const pastRoom = (board: string): string => (board === CANVAS_ROOM ? HISTORY_ROOM : `${HISTORY_COPY_PREFIX}${board.slice(COPY_PREFIX.length)}`);
const savedRoom = (board: string): string => savedRoomName(board === CANVAS_ROOM ? null : board) as string;

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
/** As much of a list as one read of storage gives, and as many keys as one asks for. */
const READ_ONCE = 2000, KEYS_ONCE = 250;
/** What a room holds. One read gives the first 2,000 rows, with those of what was deleted: a board that was much worked on has more. */
async function entriesOf(ctx: WorkerCtx, room: string): Promise<[string, Entry][]> {
  const prefix = `${roomAt(room)}/e/`, rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: READ_ONCE }))?.entries ?? [];
  let all = rows.map((r): [string, unknown] => [r.key, r.value]);
  if (rows.length >= READ_ONCE) {
    const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => k.startsWith(prefix));
    all = [];
    for (let i = 0; i < keys.length; i += KEYS_ONCE) all.push(...Object.entries((await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: keys.slice(i, i + KEYS_ONCE) }))?.values ?? {}));
  }
  return all.flatMap(([k, v]): [string, Entry][] => (isObj(v) && v.tomb !== true && v.value !== undefined ? [[k.slice(prefix.length), v]] : []));
}
/** The shapes of a room, or null when one is not what this build can read: a board is never taken along with a part of it missing. */
function docIn(rows: readonly { id: string; value: unknown; seq: number }[], coords: unknown): Doc | null {
  if (!rows.every((r) => isShapeId(r.id) && validShape(r.id, r.value) === null)) return null;
  return readRoom({ entries: () => rows as never, arrangement: () => ({ [COORDS]: coords }) as never }).doc;
}
const headOf = (meta: unknown): number => (isObj(meta) && typeof meta.head === "number" ? meta.head : 0);

interface Kept { title: string; doc: Doc | null; mark: string; metas: Record<string, unknown> }
/** One of the person's own boards as it is stored, with what each of its rooms was at: a write says whether they still are. */
async function keptBoard(ctx: WorkerCtx, board: string, title: string): Promise<Kept> {
  // The rooms' own numbers first: an edit that comes while the shapes are read is then one that came since.
  const metas: Record<string, unknown> = {};
  for (const room of [board, savedRoom(board)]) metas[`${roomAt(room)}/meta`] = await get(ctx, `${roomAt(room)}/meta`);
  const coords = await get(ctx, `${roomAt(board)}/a/${COORDS}`), rows = await entriesOf(ctx, board);
  const doc = docIn(rows.map(([id, e]) => ({ id, value: e.value, seq: e.seq ?? 0 })), isObj(coords) && coords.tomb !== true ? coords.value : undefined);
  return { title, doc, metas, mark: doc ? `${stateOf(title, doc)}.${headOf(metas[`${roomAt(savedRoom(board))}/meta`])}` : "" };
}
const asWas = (v: unknown) => (v === null || v === undefined ? { present: false } : { present: true, value: v });
/** The list as it is and what `change` makes of it, in one write that only goes in while every one of `metas` is as it was read too. */
async function changeList(ctx: WorkerCtx, change: (b: Boards) => Boards, metas: Record<string, unknown> = {}): Promise<Boards> {
  const { workspace } = ctx.context, checks = Object.fromEntries(Object.entries(metas).map(([k, v]) => [k, asWas(v)]));
  return updateBoards({
    get: (key) => get(ctx, key), set: async () => { throw busy(); },
    compareExchange: async (key, was, value) => (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: workspace, checks: { ...checks, [key]: asWas(was) }, entries: { [key]: value } }))?.swapped === true,
  }, workspace, change);
}
const listOf = async (ctx: WorkerCtx): Promise<Boards> => changeList(ctx, (b) => b);

/** At once: well inside what one write to storage takes. */
const WRITE_BYTES = 1_000_000;
async function writeRoom(ctx: WorkerCtx, room: string, rows: readonly Row[], arrangement: Record<string, unknown> = {}): Promise<void> {
  const at = Date.now(), by = "me", prefix = roomAt(room), extra = Object.entries(arrangement);
  if (!rows.length && !extra.length) return;
  let part: Record<string, unknown> = {}, size = 0, n = 0;
  const send = async () => { if (Object.keys(part).length) await ctx.cap("storage.kv", "setMany", { entries: part }); part = {}; size = 0; };
  const put = async (key: string, value: unknown, about: number) => {
    if (size + about > WRITE_BYTES || Object.keys(part).length >= KEYS_ONCE) await send();
    part[key] = value; size += about;
  };
  for (const [id, value] of rows) await put(`${prefix}/e/${id}`, { value, seq: ++n, by, at }, JSON.stringify(value).length * 2 + 200);
  for (const [key, value] of extra) await put(`${prefix}/a/${key}`, { value, seq: ++n, by, at }, 200);
  await put(`${prefix}/meta`, { v: 1, head: n }, 100);
  await send();
}

// ---------------------------------------------------------------- the team's boards

const FIRST_COORDS = { relativeAfter: 0 };
/** The team's boards are all written in their frames' coordinates, whatever their first shapes were (collab.ts `conversion`). */
const teamDoc = (rows: readonly RoomRow[]): Doc | null => docIn(rows.map((r) => ({ ...r, seq: Math.max(1, r.seq) })), FIRST_COORDS);
const rowOf = (rows: readonly RoomRow[], id: string) => { const row = rows.find((r) => r.id === id), board = row && readTeamBoards([row as never])[0]; return row && board ? { row, board } : undefined; };
const entryOf = (row: RoomRow): TeamBoardEntry => row.value as TeamBoardEntry;
const placeKey = ({ context: c }: WorkerCtx): string => collabScopeKey(c.project ? "project" : "workspace", { account: c.account as string, ...(c.org ? { orgId: c.org } : {}), workspaceId: c.workspace, ...(c.project ? { projectId: c.project } : {}) });
/** Where shapes of this board came from, as this device keeps it beside the board (shapeSource.ts). */
async function heldFor(ctx: WorkerCtx, room: string, doc: Doc): Promise<Row[]> {
  const book = await get(ctx, HELD_SOURCES_KEY), key = `${placeKey(ctx)}|${room === CANVAS_ROOM ? "" : room}`;
  const rows = isObj(book) && book.v === 1 && Array.isArray(book.rows) ? book.rows : [];
  return rows.flatMap((r): Row[] => (isObj(r) && r.board === key && typeof r.shape === "string" && doc.has(r.shape as ShapeId) && isObj(r.source) ? [[r.shape, r.source]] : []));
}

export const boardFor = (token: string): string => `${COPY_PREFIX}${token}`;
export const teamBoardFor = (token: string): string => `${TEAM_PREFIX}${token}`;

export const moveActions: { [K in keyof MoveActions]: (input: MoveActions[K]["input"], ctx: WorkerCtx) => Promise<MoveActions[K]["output"]> } = {
  async "canvas.move.give.v1"(input, ctx) {
    moverOnly(ctx);
    const own = mineId(input.key), { context } = ctx;
    const say = (body: BoardBody, said: { shared: boolean; mark: string; copyOnly?: string }): MoveParcel => {
      const p = parcelOf(body, context, { key: input.key, ...said });
      if (!p) throw refuse("too_large", "This board is too large to go to another workspace.");
      return p;
    };
    if (own) {
      if (isChatBoard(own)) throw refuse("forbidden", "A chat’s board stays with its chat.");
      const first = own === CANVAS_ROOM;
      if (first ? !!context.account : !isOwnBoard(own)) throw gone();
      const title = first ? BOARD_LABEL.personal : (await listOf(ctx)).boards.find((b) => b.id === own)?.title;
      if (title === undefined) throw gone();
      const b = await keptBoard(ctx, own, title);
      if (!b.doc) throw refuse("conflict", UNREAD);
      const rows = async (room: string): Promise<Row[]> => (await entriesOf(ctx, room)).map(([id, e]): Row => [id, e.value]);
      return say({ v: 1, title, team: false, shapes: [...b.doc], held: [], saved: await rows(savedRoom(own)), past: await rows(pastRoom(own)) }, { shared: false, mark: b.mark, ...(first ? { copyOnly: FIRST } : {}) });
    }
    const first = input.key === CANVAS_ROOM;
    if (!context.account || (!first && !isTeamBoard(input.key))) throw gone();
    const rows = rowsIn(input.rooms, input.key), list = first ? [] : rowsIn(input.rooms, TEAM_LIST_ROOM);
    if (!rows || !list) return { need: [{ room: input.key }, ...(first ? [] : [{ room: TEAM_LIST_ROOM, ids: [input.key] }])] };
    const at = rowOf(list, input.key), title = first ? BOARD_LABEL[context.project ? "project" : "workspace"] : at?.board.gone ? undefined : at?.board.title;
    if (title === undefined) throw gone();
    const doc = teamDoc(rows);
    if (!doc) throw refuse("conflict", UNREAD);
    return say({ v: 1, title, team: true, shapes: [...doc], held: await heldFor(ctx, input.key, doc), saved: [], past: [] }, { shared: true, mark: stateOf(title, doc), ...(first ? { copyOnly: FIRST } : {}) });
  },

  async "canvas.move.take.v1"(input, ctx) {
    moverOnly(ctx);
    const ask = readTake(input, ctx.context), body = bodyOf(ask.parcel.body), team = ask.team === true;
    if (!body) throw refuse("invalid_input", "That is not a board.");
    const { title } = body, { doc, saved, past } = boardThere(body, { from: ask.from, here: ctx.context, team });
    if (team) {
      const id = teamBoardFor(ask.token), rows = rowsIn(ask.rooms, id), list = rowsIn(ask.rooms, TEAM_LIST_ROOM), out = { key: id, title, mark: stateOf(title, doc) };
      if (!ctx.context.account) throw refuse("forbidden", "Nobody else is in that workspace.");
      if (!rows || !list) return { need: [{ room: id }, { room: TEAM_LIST_ROOM }] };
      if (list.some((r) => r.id === id)) return { ...out, writes: [] };
      if (onList(readTeamBoards(list as never)).length >= MAX_TEAM_BOARDS) throw refuse("too_large", TEAM_FULL);
      // Every shape first, in their frames' coordinates as the marker says: the board is on the list only once everything is on it.
      const entry: TeamBoardEntry = { title, by: { id: "moved", name: "" }, at: Date.now() };
      return { ...out, writes: [
        { room: id, ops: [{ op: "arr", id: COORDS, value: FIRST_COORDS }, ...[...doc].map(([k, value]): RoomOp => ({ op: "set", id: k, value }))] },
        { room: TEAM_LIST_ROOM, ops: [{ op: "set", id, value: entry }] },
      ] };
    }
    const id = boardFor(ask.token), out = { key: mineKey(id), title, mark: `${stateOf(title, doc)}.${saved.length}` }, now = await listOf(ctx);
    if (now.boards.some((b) => b.id === id)) return out;
    if (now.boards.length >= MAX_BOARDS) throw refuse("too_large", FULL);
    await writeRoom(ctx, savedRoom(id), saved);
    await writeRoom(ctx, pastRoom(id), past);
    await writeRoom(ctx, id, [...doc], { [COORDS]: FIRST_COORDS });
    const next = await changeList(ctx, (b) => withBoard({ ...b, gone: b.gone.filter((x) => x.id !== id) }, { id, title, at: Date.now() }));
    if (!next.boards.some((b) => b.id === id)) throw refuse("too_large", FULL);
    return out;
  },

  async "canvas.move.leave.v1"(input, ctx) {
    moverOnly(ctx);
    if (!isMoveToken(input.token)) throw noToken();
    const own = mineId(input.key);
    if (own === CANVAS_ROOM || input.key === CANVAS_ROOM) throw refuse("forbidden", FIRST);
    if (own) {
      const row = (await listOf(ctx)).boards.find((b) => b.id === own);
      if (!row) return DONE;
      const b = await keptBoard(ctx, own, row.title);
      if (b.mark !== input.mark) throw changedSince("board");
      let same = true;
      try { await changeList(ctx, (l) => { same = l.boards.find((x) => x.id === own)?.title === row.title; return same ? movedAway(l, own, input.token, Date.now()) : l; }, b.metas); } catch { throw changedSince("board"); }
      if (!same) throw changedSince("board");
      return DONE;
    }
    if (!isTeamBoard(input.key)) throw gone();
    const rows = rowsIn(input.rooms, input.key), list = rowsIn(input.rooms, TEAM_LIST_ROOM);
    if (!rows || !list) return { need: [{ room: input.key }, { room: TEAM_LIST_ROOM, ids: [input.key] }] };
    const at = rowOf(list, input.key), doc = teamDoc(rows);
    if (!at || at.board.gone) return DONE;
    if (!doc || stateOf(at.board.title, doc) !== input.mark) throw changedSince("board");
    if (typeof input.me?.id !== "string" || !input.me.id) throw refuse("forbidden", "Mini couldn’t tell the team who took it, so it stays.");
    // As when a board is removed for everyone: only its row says so, and whoever has it open can put it back.
    const by = { id: input.me.id, name: String(input.me.name ?? "").slice(0, 120), at: Date.now(), moved: input.token };
    return { done: true, writes: [{ room: TEAM_LIST_ROOM, ops: [{ op: "set", id: input.key, value: { ...entryOf(at.row), gone: by }, ifSeq: at.row.seq }] }] };
  },

  async "canvas.move.back.v1"(input, ctx) {
    moverOnly(ctx);
    if (!isMoveToken(input.token)) throw noToken();
    const own = mineId(input.key);
    if (own) {
      const has = (b: Boards) => b.boards.some((x) => x.id === own), list = await listOf(ctx);
      if (has(list) || own === CANVAS_ROOM) return DONE;
      const row = list.gone.find((x) => x.id === own);
      if (!row) throw refuse("not_found", "It was deleted for good here.");
      if (row.left?.token !== input.token) return DONE;
      if (list.boards.length >= MAX_BOARDS) throw refuse("too_large", `You have ${MAX_BOARDS} boards here, as many as Canvas keeps, so it can’t come back. Delete one first.`);
      if (!has(await changeList(ctx, (b) => (b.boards.length >= MAX_BOARDS ? b : cameBack(b, own, input.token))))) throw busy();
      return DONE;
    }
    if (input.key === CANVAS_ROOM) return DONE;
    const list = rowsIn(input.rooms, TEAM_LIST_ROOM), at = list && rowOf(list, input.key);
    if (!list) return { need: [{ room: TEAM_LIST_ROOM, ids: [input.key] }] };
    if (!at) throw refuse("not_found", "It was deleted for good here.");
    // Somebody put it back already, or removed it themselves since: that is as they want it.
    if ((at.board.gone as { moved?: unknown } | null | undefined)?.moved !== input.token) return DONE;
    return { done: true, writes: [{ room: TEAM_LIST_ROOM, ops: [{ op: "set", id: input.key, value: { ...entryOf(at.row), gone: null }, ifSeq: at.row.seq }] }] };
  },

  async "canvas.move.untake.v1"(input, ctx) {
    moverOnly(ctx);
    if (!isMoveToken(input.token)) throw noToken();
    if (input.team === true) {
      const id = teamBoardFor(input.token), said = besideBoard(FEEDBACK_ROOM, id);
      const rows = rowsIn(input.rooms, id), list = rowsIn(input.rooms, TEAM_LIST_ROOM), notes = rowsIn(input.rooms, said);
      if (!rows || !list || !notes) return { need: [{ room: id }, { room: TEAM_LIST_ROOM, ids: [id] }, { room: said }] };
      const at = rowOf(list, id), doc = teamDoc(rows);
      // Removed there by somebody: it is off the list, and theirs to put back.
      if (at?.board.gone) return DONE;
      // With no row nobody can open it: it is what a take, or an Undo, that stopped has left.
      if (at && input.mark !== undefined && (notes.length || !doc || stateOf(at.board.title, doc) !== input.mark)) throw usedThere("board");
      return { done: true, writes: [
        ...(at ? [{ room: TEAM_LIST_ROOM, ops: [{ op: "del" as const, id, ifSeq: at.row.seq }] }] : []),
        ...(rows.length ? [{ room: id, ops: rows.map((r) => ({ op: "del" as const, id: r.id, ifSeq: r.seq })) }] : []),
      ] };
    }
    const id = boardFor(input.token), list = await listOf(ctx), row = list.boards.find((b) => b.id === id), off = (b: Boards) => movedAway(b, id, input.token, Date.now(), UNDO_MS);
    if (row) {
      const b = await keptBoard(ctx, id, row.title);
      if (input.mark !== undefined && b.mark !== input.mark) throw usedThere("board");
      // Deleted as any board of theirs is: Canvas empties its rooms once it is off the list (useBoards.ts `sweep`), also in a view that has it open.
      try { await changeList(ctx, off, input.mark === undefined ? {} : b.metas); } catch { throw usedThere("board"); }
      return DONE;
    }
    // Written in part and never on the list: put among the deleted, it is emptied with them.
    if (!list.gone.some((b) => b.id === id) && (await Promise.all([id, savedRoom(id), pastRoom(id)].map((r) => ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: `${roomAt(r)}/` })))).some((r) => r?.keys?.length)) {
      await changeList(ctx, (b) => (b.boards.some((x) => x.id === id) ? b : { ...b, gone: [...b.gone.filter((x) => x.id !== id), { id, title: "Board", at: Date.now() }] }));
    }
    return DONE;
  },
};
