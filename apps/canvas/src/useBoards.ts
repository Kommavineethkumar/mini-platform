// More boards, live (boards.ts, and the team's: useTeamBoards.ts): the list, the rows in Mini's sidebar with what a press on them does,
// and making, naming and removing a board. The pinned rows are usePins.ts's: it publishes through `sidebar()` here, so both are one list in the sidebar.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type SidebarEntry } from "@mini/sdk";
import { MOVE_WORK_LABEL } from "@mini/kit";
import type { CanvasOp, CanvasRoom } from "./collab";
import { isChatBoard } from "./chatBoard";
import { newBoardName } from "./duplicate";
import { type Boards, COPY_TITLE, NONE, UNDO_MS, WHOSE, boardChanges, boardRows, boardsKey, cleanTitle, deleted, forgotten, isOwnBoard, lapsed, nextTitle, opened, renamed, readBoards, restored, updateBoards, withBoard, withoutChats } from "./boards";
import { followMoved } from "./move/away";
import type { BoardEntry, BoardKind, PlacesKv } from "./place";
import type { NewBoardAsk } from "./NewBoardDialog";
import { TEAM_BOARD_MISSING, goneWords, isTeamBoard, type TeamBoard } from "./teamBoards";
import type { TeamBoards } from "./useTeamBoards";
import { placeBoard } from "./usePins";

type Args = { id: string; action?: string };
interface Sidebar {
  set(entries: unknown[]): Promise<unknown>;
  on(command: string, fn: (args: Args) => unknown): () => void;
  list?(): Promise<SidebarEntry[]>;
  upsert?(entries: unknown[]): Promise<unknown>;
  remove?(ids: string[]): Promise<unknown>;
}
const WHERE: Record<BoardKind, string> = { personal: WHOSE.me, workspace: WHOSE.team, project: WHOSE.team };

export interface BoardsHost {
  room: CanvasRoom | null;
  roomRef: { current: CanvasRoom | null };
  /** The board on screen by its room: one of the person's own, or a team board besides the first. Null for the shared one. */
  copyBoard: string | null;
  /** The list of the team's boards. */
  team: TeamBoards;
  /** What the board on screen would put on a new team board, or null when it is not one to share. */
  shareOps(): CanvasOp[] | null;
  /** Whether the board on screen has speaker notes. */
  notes(): boolean;
  openBoard(board: string | null): void;
  /** Open a board's room on this device; the caller closes it. */
  openRoom(name: string): Promise<CanvasRoom>;
  kvApi(): PlacesKv | undefined;
  workspaceNow(): string;
  sidebarApi(): Sidebar | undefined;
  /** This view's own id in Mini. */
  me(): string;
  setToast(text: string | null): void;
  /** The same for something that was done. */
  toastDone(text: string): void;
  explain(e: unknown): string;
  /** The person made this board here, with New board (projectBoard.ts tells Mini). */
  made?(board: string): void;
  /** There is another workspace to take a board to. */
  canMove?: boolean;
  /** Ask Mini to move or copy this board of the list, once what was done on it is kept. */
  move?(board: string, title: string): void;
  /** A deleted board was emptied: what is kept beside it goes too. */
  forget?(board: string): Promise<unknown>;
}

export interface BoardsApi {
  /** The sidebar as usePins sees it. */
  sidebar(): Sidebar | undefined;
  /** The name of the board on screen; null on the shared one. */
  title: string | null;
  /** The person has boards of their own besides the shared one. */
  several: boolean;
  /** The name can be changed here: always the person's own, a team board's by those who may edit and while it is on the list. */
  canRename: boolean;
  /** The name of the board on screen is asked for: it was just made, or the sidebar's Rename… was pressed. */
  naming: boolean;
  /** The asking is over. */
  named(): void;
  /** Can boards be made here: not in an older Mini, or outside it. */
  can: boolean;
  create(): Promise<void>;
  /** A board of the person's own with these shapes on it, opened once `before` is done (a project laid out, useProjectBoard.tsx). Answers its id. */
  lay(title: string, ops: CanvasOp[], before: (board: string) => Promise<unknown>): Promise<string>;
  /** Show one of the person's own boards, as a press on its row in the sidebar does. One that is not on the list is left alone (`missing` hears it). */
  open(board: string, missing?: () => void): void;
  /** Ask for a new team board's name; absent where there is no team, or the person may only look. */
  createForTeam?: () => void;
  /** Ask to share this board of the person's own with the team; absent where it cannot be. */
  share?: () => void;
  /** Shows the team's boards that were removed; absent where there are none, or the person may only look. */
  showRemoved?: () => void;
  /** They are on screen, for RemovedBoards. */
  removedBoards: { boards: readonly TeamBoard[]; me: string | undefined; back(board: TeamBoard): void; close(): void } | null;
  /** What is being asked, for NewBoardDialog. */
  asking: { ask: NewBoardAsk; busy: boolean; make(title: string, team: boolean): void; close(): void } | null;
  /** The team board on screen was taken off the list: what to say, and the way back for those who may. */
  removed: { text: string; putBack?: () => void } | null;
  /** One of the person's own that went to another workspace: its shapes are kept here for a while, and it is no board to go to. */
  away(board: string): Promise<boolean>;
  /** One with this name, opened: a new one, or the one `id` names while it is there. Null when there is no room for another, which was said. */
  make(title: string, id?: string): Promise<string | null>;
  rename(title: string): void;
  /** A copy made for another pane (duplicate.ts) has a name. */
  note(board: string, title: string): void;
  /** A copy was deleted again (duplicate.ts emptied it): off the list. */
  drop(board: string): void;
  /** Delete one of the person's own boards, as its row in the sidebar does, with Undo. */
  remove(board: string): Promise<void>;
  /** Say what was done, with Undo for a moment. */
  offerUndo(words: string, back: () => Promise<unknown>): void;
}

export function useBoards(host: BoardsHost): BoardsApi {
  const h = useRef(host);
  h.current = host;
  const { room, copyBoard, team } = host;
  const [boards, setBoards] = useState<Boards>(NONE);
  const [naming, setNaming] = useState<string | null>(null);
  const listRef = useRef<Boards>(NONE);
  const pins = useRef<readonly BoardEntry[] | null>(null);
  const shared = useRef<{ key: string; title: string; subtitle: string } | null>(null);
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = turn.current.then(fn, fn); turn.current = run.catch(() => {}); return run; };
  const undo = useRef<{ back(): Promise<unknown> } | null>(null);
  const [asking, setAsking] = useState<NewBoardAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [listing, setListing] = useState(false);

  const real = (): Required<Sidebar> | undefined => { const s = h.current.sidebarApi(); return s?.list && s.upsert && s.remove ? (s as Required<Sidebar>) : undefined; };
  const publish = () => inTurn(async () => {
    const sb = real();
    if (!sb) return;
    try {
      const have = await sb.list();
      const open = h.current.copyBoard ?? shared.current?.key ?? null;
      const { team } = h.current;
      const rows = boardRows({ have, shared: shared.current, team: team.known ? team : null, pins: pins.current ?? [], boards: listRef.current.boards, open, me: h.current.me(), ...(h.current.canMove ? { move: MOVE_WORK_LABEL } : {}) });
      const { upsert, remove } = boardChanges(have, rows, pins.current !== null, team.known || !team.team);
      if (remove.length) await sb.remove(remove);
      if (upsert.length) await sb.upsert(upsert);
    } catch { /* the sidebar is a view: the next change publishes again */ }
  });
  const keep = (b: Boards) => { listRef.current = b; setBoards(b); void publish(); };
  const change = async (fn: (b: Boards) => Boards): Promise<void> => {
    const kv = h.current.kvApi(), ws = h.current.workspaceNow();
    if (!kv || !ws) throw new Error("Canvas can't keep boards here.");
    const next = await inTurn(() => updateBoards(kv, ws, fn));
    if (h.current.workspaceNow() === ws) keep(next);
  };
  const quietly = (p: Promise<unknown>) => { p.catch((e) => h.current.setToast(h.current.explain(e))); };

  /** Empty the rooms of boards deleted a while ago (also ones an earlier Canvas was closed on), then forget them. */
  const sweep = async () => {
    const gone = lapsed(listRef.current, Date.now());
    for (const g of gone) {
      const r = await h.current.openRoom(g.id);
      try {
        const ops: CanvasOp[] = [...r.entries().map((e): CanvasOp => ({ op: "del", id: e.id })), ...Object.keys(r.arrangement()).map((key): CanvasOp => ({ op: "arr", key, value: null }))];
        if (ops.length) await r.batch(ops);
      } finally { r.close(); }
      await h.current.forget?.(g.id);
    }
    if (gone.length) await change((b) => forgotten(b, gone.map((g) => g.id)));
  };

  // A board opened: which one is shared here, the list as it is kept, and this board on it.
  useEffect(() => {
    if (!room) return;
    if (isTeamBoard(room.name) || placeBoard(room)) shared.current = { key: room.scope.key, title: room.scope.label.project ?? room.scope.label.workspace, subtitle: WHERE[room.scope.kind] };
    const kv = h.current.kvApi(), ws = h.current.workspaceNow();
    if (!kv || !ws || !real()) return;
    const at = Date.now();
    change((all) => {
      const b = withoutChats(all);
      return copyBoard && isOwnBoard(copyBoard) && !b.gone.some((x) => x.id === copyBoard) ? opened(isChatBoard(copyBoard) ? b : withBoard(b, { id: copyBoard, title: COPY_TITLE, at }), copyBoard, at) : b;
    })
      .then(sweep).catch(() => { /* the list is read again when the next board opens */ });
  }, [room]);
  // Mini's own window has this app's worker take a board away or bring one (move/steps.ts): the list is read again when it was written.
  const reread = async (): Promise<void> => {
    const kv = h.current.kvApi(), ws = h.current.workspaceNow();
    if (!kv || !ws || !real()) return;
    const now = await inTurn(async () => readBoards(await kv.get(boardsKey(ws), ws)));
    if (h.current.workspaceNow() === ws && JSON.stringify(now) !== JSON.stringify(listRef.current)) keep(now);
  };
  useEffect(() => {
    if (!real()) return;
    return mini.on("storage.changed", (e) => {
      const c = e as { workspace?: string; key?: string } | null, ws = h.current.workspaceNow();
      if (ws && c?.key === boardsKey(ws) && (c.workspace === undefined || c.workspace === ws)) void reread().catch(() => { /* read again when the next board opens */ });
    });
  }, []);
  useEffect(() => { void publish(); }, [host.canMove]);
  // A teammate made, named or removed a board: the rows say so here too.
  const teamRows = JSON.stringify([team.team, team.known, team.canWrite, team.boards.map((b) => [b.id, b.title])]);
  useEffect(() => { void publish(); }, [teamRows]);
  const theirs = isTeamBoard(copyBoard) ? team.find(copyBoard) : undefined;
  // A link or an old row can name a team board this place does not have: an empty room nobody else could find is no board.
  const missing = isTeamBoard(copyBoard) && team.live && !theirs;
  useEffect(() => {
    if (!missing || !copyBoard) return;
    h.current.openBoard(null);
    void followMoved(copyBoard).then((went) => { if (!went) h.current.setToast(TEAM_BOARD_MISSING); });
  }, [missing]);
  // The board on screen went to another workspace: the first one shows in its place, and Undo brings it back on screen. A teammate who has
  // it open keeps it, with the words of a board that was taken off the list.
  const mover = !!theirs?.gone?.moved && theirs.gone.id === team.me, onScreen = useRef<string | null>(null), went = useRef<string | null>(null);
  const left = isTeamBoard(copyBoard) ? mover && onScreen.current === copyBoard : !!copyBoard && boards.gone.some((b) => b.id === copyBoard && b.left);
  useEffect(() => { if (!mover) onScreen.current = theirs ? copyBoard : null; }, [copyBoard, mover, !!theirs]);
  useEffect(() => { if (left && copyBoard) { went.current = copyBoard; h.current.openBoard(null); } else if (copyBoard) went.current = null; }, [left, copyBoard]);
  const again = went.current !== null && copyBoard === null && (boards.boards.some((b) => b.id === went.current) || team.boards.some((b) => b.id === went.current));
  useEffect(() => { const id = went.current; if (again && id) { went.current = null; h.current.openBoard(id); } }, [again]);
  const title = !copyBoard ? null : isTeamBoard(copyBoard) ? theirs?.title ?? null : boards.boards.find((b) => b.id === copyBoard)?.title ?? null;
  useEffect(() => { if (title && room) try { mini.ui.setTitle("Canvas", title); } catch { /* a host without titles */ } }, [title, room]);

  const make = async (title: string, id = newBoardName()): Promise<string | null> => {
    await change((b) => withBoard(b, { id, title: cleanTitle(title) || nextTitle(b), at: Date.now() }));
    if (!listRef.current.boards.some((b) => b.id === id)) { h.current.setToast("You have as many boards as Canvas keeps. Delete one first."); return null; }
    h.current.openBoard(id);
    return id;
  };
  const FULL = "You have as many boards as Canvas keeps. Delete one first.";
  const lay = async (title: string, ops: CanvasOp[], before: (board: string) => Promise<unknown>): Promise<string> => {
    const id = newBoardName();
    await change((b) => withBoard(b, { id, title: cleanTitle(title) || nextTitle(b), at: Date.now() }));
    if (!listRef.current.boards.some((b) => b.id === id)) throw new Error(FULL);
    try {
      const r = await h.current.openRoom(id);
      try { await r.batch(ops); } finally { r.close(); }
      await before(id);
    } catch (e) {
      await change((b) => forgotten(deleted(b, id, Date.now()), [id])).catch(() => { /* an empty board is left on the list */ });
      throw e;
    }
    h.current.openBoard(id);
    return id;
  };
  /** Answers the board it made, or null when there is no room for one. */
  const create = async (name?: string): Promise<string | null> => {
    const id = newBoardName();
    await change((b) => withBoard(b, { id, title: cleanTitle(name ?? "") || nextTitle(b), at: Date.now() }));
    if (!listRef.current.boards.some((b) => b.id === id)) { h.current.setToast(FULL); return null; }
    h.current.openBoard(id);
    if (name === undefined) setNaming(id);
    return id;
  };
  /** New board, pressed here in Canvas or asked for by name: Mini hears which one, for the project the window is in. */
  const createHere = async (name?: string): Promise<void> => { const id = await create(name); if (id) h.current.made?.(id); };
  /** Whether a team board can be made here, by this person. */
  const canTeam = () => h.current.team.team && h.current.team.canWrite;
  const askNew = (forTeam: boolean) => {
    const boardsHere = forTeam ? h.current.team.boards : listRef.current.boards;
    setAsking({ kind: "new", team: forTeam, title: "", given: nextTitle({ boards: boardsHere }), where: h.current.team.where });
  };
  const made = async (ask: NewBoardAsk, name: string, forTeam: boolean) => {
    setBusy(true);
    try {
      if (!forTeam) { await createHere(name); setAsking(null); return; }
      const ops = ask.kind === "share" ? h.current.shareOps() : undefined;
      if (ops === null) { h.current.setToast("This board can’t be shared now. Try again when it has opened."); setAsking(null); return; }
      const id = await h.current.team.make(name, ops);
      setAsking(null);
      if (!id) return;
      h.current.openBoard(id);
      if (ops) h.current.toastDone(`The team has a copy of “${name}” now. Yours is still on this device.`);
    } catch (e) { setAsking(null); h.current.setToast(h.current.explain(e)); } finally { setBusy(false); }
  };
  /** Say what was removed, with Undo for a moment. */
  const offerUndo = (words: string, back: () => Promise<unknown>, after: () => void = () => {}) => {
    const mine = { back };
    undo.current = mine;
    try { mini.ui.toast(words, "Undo"); } catch { /* a host without toasts */ }
    setTimeout(() => { if (undo.current === mine) undo.current = null; after(); }, UNDO_MS + 50);
  };
  const putBack = async (id: string) => { if (!(await h.current.team.putBack(id))) h.current.setToast("That board could not be put back from here."); };
  /** One of the removed boards is the team's again, and opens. */
  const bringBack = async (board: TeamBoard) => {
    setListing(false);
    if (!(await h.current.team.putBack(board.id))) { h.current.setToast("That board could not be put back from here."); return; }
    h.current.openBoard(board.id);
    h.current.toastDone(`“${board.title}” is on the team’s list again.`);
  };
  const removeTeamBoard = async (id: string) => {
    const board = h.current.team.find(id);
    if (!board || !(await h.current.team.remove(id))) return;
    if (h.current.copyBoard === id) h.current.openBoard(null);
    offerUndo(`Removed “${board.title}” for everyone`, () => putBack(id));
  };
  const removeBoard = async (id: string) => {
    const index = listRef.current.boards.findIndex((b) => b.id === id), board = listRef.current.boards[index];
    if (!board) return;
    await change((b) => deleted(b, id, Date.now()));
    if (h.current.copyBoard === id) h.current.openBoard(null);
    offerUndo(`Deleted “${board.title}”`, () => change((b) => restored(b, board, index)), () => { void sweep().catch(() => { /* swept when Canvas next opens */ }); });
  };

  /** The shared board on screen again, so a press on its row finds it. */
  const toShared = async () => {
    if (h.current.copyBoard === null) return;
    h.current.openBoard(null);
    for (let i = 0; i < 100 && !placeBoard(h.current.roomRef.current); i++) await new Promise((ok) => setTimeout(ok, 30));
  };
  const handlers = useRef(new Map<string, (a: Args) => unknown>());
  const answer = async (command: string, a: Args): Promise<unknown> => {
    if (command === "create") { if (canTeam()) askNew(false); else await create(); return { ok: true }; }
    if (isTeamBoard(a.id)) {
      await h.current.team.ready();
      const board = h.current.team.find(a.id);
      if (!board || board.gone) { void publish(); return { opened: false }; }
      if (command === "activate" || a.action === "rename") h.current.openBoard(a.id);
      if (a.action === "rename" && canTeam()) setNaming(a.id);
      if (a.action === "move") h.current.move?.(a.id, board.title);
      if (a.action === "remove") await removeTeamBoard(a.id).catch((e) => h.current.setToast(h.current.explain(e)));
      return { opened: true };
    }
    if (isOwnBoard(a.id)) {
      if (!listRef.current.boards.some((b) => b.id === a.id)) await change((b) => b).catch(() => {}); // another pane may just have made it
      if (!listRef.current.boards.some((b) => b.id === a.id)) return { opened: false };
      if (command === "activate" || a.action === "rename") h.current.openBoard(a.id);
      if (a.action === "rename") setNaming(a.id);
      if (a.action === "move") h.current.move?.(a.id, listRef.current.boards.find((b) => b.id === a.id)?.title ?? COPY_TITLE);
      if (a.action === "delete") await removeBoard(a.id);
      return { opened: true };
    }
    if (a.id === shared.current?.key) {
      if (command === "activate") { h.current.openBoard(null); return { opened: true }; }
      await toShared();
    }
    return handlers.current.get(command)?.(a);
  };
  useEffect(() => {
    const sb = real();
    if (!sb) return;
    const offs = ["activate", "action", "create"].map((c) => sb.on(c, (a) => answer(c, a)));
    const offToast = mini.on("command", (c) => {
      const back = undo.current;
      if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== "Undo" || !back) return;
      undo.current = null;
      quietly(back.back());
    });
    return () => { for (const off of offs) off(); offToast(); };
  }, []);

  return {
    // An older Mini has only `set`: the pins go straight to it, as they did.
    sidebar: () => {
      if (!real()) return h.current.sidebarApi();
      return {
        set: async (entries) => { pins.current = entries as BoardEntry[]; await publish(); return entries.length; },
        on: (command, fn) => { handlers.current.set(command, fn); return () => { handlers.current.delete(command); }; },
      };
    },
    title, several: boards.boards.length > 0, naming: naming !== null && naming === copyBoard, named: () => setNaming(null), can: !!real() && !!host.kvApi(),
    lay,
    open: (board, missing) => { if (isOwnBoard(board)) quietly(answer("activate", { id: board }).then((r) => { if ((r as { opened?: boolean }).opened === false) missing?.(); })); else missing?.(); },
    canRename: !isTeamBoard(copyBoard) || (!!theirs && !theirs.gone && team.canWrite),
    ...(real() && team.team && team.canWrite ? { createForTeam: () => askNew(true) } : {}),
    ...(real() && team.team && team.canWrite && title && isOwnBoard(copyBoard) && !isChatBoard(copyBoard) ? { share: () => setAsking({ kind: "share", team: true, title, given: title, where: h.current.team.where, notes: h.current.notes() }) } : {}),
    ...(real() && team.team && team.canWrite && team.removed.length ? { showRemoved: () => setListing(true) } : {}),
    removedBoards: listing && team.team && team.canWrite ? { boards: team.removed, me: team.me, back: (b) => quietly(bringBack(b)), close: () => setListing(false) } : null,
    asking: asking && { ask: asking, busy, make: (name, forTeam) => void made(asking, name, forTeam), close: () => setAsking(null) },
    removed: theirs?.gone ? { text: goneWords(theirs.gone, team.me), ...(team.canWrite ? { putBack: () => quietly(putBack(theirs.id)) } : {}) } : null,
    create: () => createHere().catch((e) => h.current.setToast(h.current.explain(e))),
    away: async (board) => { if (!isOwnBoard(board)) return false; await reread().catch(() => {}); return listRef.current.gone.some((b) => b.id === board && b.left); },
    make,
    rename: (t) => { if (isTeamBoard(copyBoard)) quietly(team.rename(copyBoard, t)); else if (copyBoard) quietly(change((b) => renamed(b, copyBoard, t))); },
    remove: removeBoard, offerUndo: (words, back) => offerUndo(words, back),
    drop: (board) => quietly(change((b) => forgotten(deleted(b, board, Date.now()), [board]))),
    note: (board, t) => quietly(change((b) => withBoard(b, { id: board, title: t, at: Date.now() }))),
  };
}
