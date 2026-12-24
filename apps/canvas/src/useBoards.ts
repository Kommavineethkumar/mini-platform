// More boards, live (boards.ts): the list, the rows in Mini's sidebar with what a press on them does, and making, naming and deleting a
// board. The pinned rows are usePins.ts's: it publishes through `sidebar()` here, so both are one list in the sidebar.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type SidebarEntry } from "@mini/sdk";
import type { CanvasOp, CanvasRoom } from "./collab";
import { newBoardName } from "./duplicate";
import { type Boards, COPY_TITLE, NONE, UNDO_MS, boardChanges, boardRows, deleted, forgotten, isOwnBoard, lapsed, nextTitle, opened, renamed, restored, updateBoards, withBoard } from "./boards";
import type { BoardEntry, BoardKind, PlacesKv } from "./place";
import { placeBoard } from "./usePins";

type Args = { id: string; action?: string };
interface Sidebar {
  set(entries: unknown[]): Promise<unknown>;
  on(command: string, fn: (args: Args) => unknown): () => void;
  list?(): Promise<SidebarEntry[]>;
  upsert?(entries: unknown[]): Promise<unknown>;
  remove?(ids: string[]): Promise<unknown>;
}
const WHERE: Record<BoardKind, string> = { personal: "Board on this device", workspace: "Shared board", project: "Shared board" };

export interface BoardsHost {
  room: CanvasRoom | null;
  roomRef: { current: CanvasRoom | null };
  /** The person's own board on screen, or null for the shared one. */
  copyBoard: string | null;
  openBoard(board: string | null): void;
  /** Open a board's room on this device; the caller closes it. */
  openRoom(name: string): Promise<CanvasRoom>;
  kvApi(): PlacesKv | undefined;
  workspaceNow(): string;
  sidebarApi(): Sidebar | undefined;
  /** This view's own id in Mini. */
  me(): string;
  setToast(text: string | null): void;
  explain(e: unknown): string;
}

export interface BoardsApi {
  /** The sidebar as usePins sees it. */
  sidebar(): Sidebar | undefined;
  /** The name of the person's own board on screen; null on the shared one. */
  title: string | null;
  /** The name of the board on screen is asked for: it was just made, or the sidebar's Rename… was pressed. */
  naming: boolean;
  /** The asking is over. */
  named(): void;
  /** Can boards be made here: not in an older Mini, or outside it. */
  can: boolean;
  create(): Promise<void>;
  /** Show one of the person's own boards, as a press on its row in the sidebar does. One that is not on the list is left alone. */
  open(board: string): void;
  rename(title: string): void;
  /** A copy made for another pane (duplicate.ts) has a name. */
  note(board: string, title: string): void;
  /** A copy was deleted again (duplicate.ts emptied it): off the list. */
  drop(board: string): void;
}

export function useBoards(host: BoardsHost): BoardsApi {
  const h = useRef(host);
  h.current = host;
  const { room, copyBoard } = host;
  const [boards, setBoards] = useState<Boards>(NONE);
  const [naming, setNaming] = useState<string | null>(null);
  const listRef = useRef<Boards>(NONE);
  const pins = useRef<readonly BoardEntry[] | null>(null);
  const shared = useRef<{ key: string; title: string; subtitle: string } | null>(null);
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = turn.current.then(fn, fn); turn.current = run.catch(() => {}); return run; };
  const undo = useRef<{ board: Boards["boards"][number]; index: number } | null>(null);

  const real = (): Required<Sidebar> | undefined => { const s = h.current.sidebarApi(); return s?.list && s.upsert && s.remove ? (s as Required<Sidebar>) : undefined; };
  const publish = () => inTurn(async () => {
    const sb = real();
    if (!sb) return;
    try {
      const have = await sb.list();
      const open = h.current.copyBoard ?? shared.current?.key ?? null;
      const rows = boardRows({ have, shared: shared.current, pins: pins.current ?? [], boards: listRef.current.boards, open, me: h.current.me() });
      const { upsert, remove } = boardChanges(have, rows, pins.current !== null);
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
    }
    if (gone.length) await change((b) => forgotten(b, gone.map((g) => g.id)));
  };

  // A board opened: which one is shared here, the list as it is kept, and this board on it.
  useEffect(() => {
    if (!room) return;
    if (placeBoard(room)) shared.current = { key: room.scope.key, title: room.scope.label.project ?? room.scope.label.workspace, subtitle: WHERE[room.scope.kind] };
    const kv = h.current.kvApi(), ws = h.current.workspaceNow();
    if (!kv || !ws || !real()) return;
    const at = Date.now();
    change((b) => (copyBoard && isOwnBoard(copyBoard) && !b.gone.some((x) => x.id === copyBoard) ? opened(withBoard(b, { id: copyBoard, title: COPY_TITLE, at }), copyBoard, at) : b))
      .then(sweep).catch(() => { /* the list is read again when the next board opens */ });
  }, [room]);
  const title = copyBoard ? boards.boards.find((b) => b.id === copyBoard)?.title ?? null : null;
  useEffect(() => { if (title && room) try { mini.ui.setTitle("Canvas", title); } catch { /* a host without titles */ } }, [title, room]);

  const create = async () => {
    const id = newBoardName();
    await change((b) => withBoard(b, { id, title: nextTitle(b), at: Date.now() }));
    if (!listRef.current.boards.some((b) => b.id === id)) { h.current.setToast("You have as many boards as Canvas keeps. Delete one first."); return; }
    h.current.openBoard(id);
    setNaming(id);
  };
  const removeBoard = async (id: string) => {
    const index = listRef.current.boards.findIndex((b) => b.id === id), board = listRef.current.boards[index];
    if (!board) return;
    await change((b) => deleted(b, id, Date.now()));
    undo.current = { board, index };
    if (h.current.copyBoard === id) h.current.openBoard(null);
    try { mini.ui.toast(`Deleted “${board.title}”`, "Undo"); } catch { /* a host without toasts */ }
    setTimeout(() => { if (undo.current?.board === board) undo.current = null; void sweep().catch(() => { /* swept when Canvas next opens */ }); }, UNDO_MS + 50);
  };

  /** The shared board on screen again, so a press on its row finds it. */
  const toShared = async () => {
    if (h.current.copyBoard === null) return;
    h.current.openBoard(null);
    for (let i = 0; i < 100 && !placeBoard(h.current.roomRef.current); i++) await new Promise((ok) => setTimeout(ok, 30));
  };
  const handlers = useRef(new Map<string, (a: Args) => unknown>());
  const answer = async (command: string, a: Args): Promise<unknown> => {
    if (command === "create") { await create(); return { ok: true }; }
    if (isOwnBoard(a.id)) {
      if (!listRef.current.boards.some((b) => b.id === a.id)) await change((b) => b).catch(() => {}); // another pane may just have made it
      if (!listRef.current.boards.some((b) => b.id === a.id)) return { opened: false };
      if (command === "activate" || a.action === "rename") h.current.openBoard(a.id);
      if (a.action === "rename") setNaming(a.id);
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
      quietly(change((b) => restored(b, back.board, back.index)));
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
    title, naming: naming !== null && naming === copyBoard, named: () => setNaming(null), can: !!real() && !!host.kvApi(),
    open: (board) => { if (isOwnBoard(board)) quietly(answer("activate", { id: board })); },
    create: () => create().catch((e) => h.current.setToast(h.current.explain(e))),
    rename: (t) => { if (copyBoard) quietly(change((b) => renamed(b, copyBoard, t))); },
    drop: (board) => quietly(change((b) => forgotten(deleted(b, board, Date.now()), [board]))),
    note: (board, t) => quietly(change((b) => withBoard(b, { id: board, title: t, at: Date.now() }))),
  };
}
