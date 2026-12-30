// More boards (docs/design/open-apps.md): besides the board of the workspace or project, a person can have boards of their own, and go
// from one to another in Mini's sidebar. Each is a room on this device (the same rooms Copy makes, duplicate.ts); this list, kept in
// Canvas's own storage per workspace, gives them names. A deleted board waits a moment under `gone`, so Undo is only taking it back.
// Pure: no DOM, no host but the storage passed in.
import type { SidebarEntry } from "@mini/sdk";
import { isChatBoard } from "./chatBoard";
import { boardOf } from "./duplicate";
import type { BoardEntry, PlacesKv } from "./place";
import { leftOut, listIn } from "./stored";

export const boardsKey = (workspace: string): string => `mini.canvas.boards.v1:${encodeURIComponent(workspace)}`;
/** How the room of a team board starts (teamBoards.ts), and its row's id with it. */
export const TEAM_PREFIX = "canvas.team.";
export const MAX_BOARDS = 100;
export const TITLE_MAX = 80;
/** How long a deleted board can be taken back. */
export const UNDO_MS = 10_000;

export interface OwnBoard {
  /** The room's name (`canvas.copy.<id>`), and its row's id in the sidebar. */
  id: string;
  title: string;
  /** When it was last opened (ms). */
  at: number;
  /** Only under `gone`: it moved to another workspace. */
  left?: Left;
}
/** What brings back a board that moved away: which move it was, and where the board stood. Its shapes stay in its room until `until`. */
export interface Left { token: string; until: number; at: number; index: number }
/** How long a board that moved away is kept here: Undo is Mini's own then, and is asked for until its window is gone. */
export const LEFT_MS = 86_400_000;
export interface Boards { v: 1; boards: OwnBoard[]; gone: OwnBoard[] }
export const NONE: Boards = { v: 1, boards: [], gone: [] };

export const isOwnBoard = (id: unknown): id is string => boardOf({ board: id }) === id && typeof id === "string";
/** One line of at most TITLE_MAX; a cut leaves no half of an emoji and no space at the end, so cleaning twice changes nothing. */
export const cleanTitle = (t: string): string => t.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "").trim();

const isRow = (v: unknown): v is OwnBoard => { const b = v as Partial<OwnBoard> | null; return !!b && isOwnBoard(b.id) && typeof b.title === "string" && typeof b.at === "number" && Number.isFinite(b.at); };
const readLeft = (v: unknown): Left | undefined => { const l = v as Partial<Left> | null | undefined; return l && typeof l === "object" && typeof l.token === "string" && [l.until, l.at, l.index].every(Number.isFinite) ? (l as Left) : undefined; };
function readList(v: unknown): OwnBoard[] {
  const out: OwnBoard[] = [];
  for (const b of Array.isArray(v) ? (v as unknown[]) : []) {
    if (!isRow(b) || out.some((o) => o.id === b.id)) continue;
    const left = readLeft(b.left);
    out.push({ id: b.id, title: cleanTitle(b.title) || "Board", at: b.at, ...(left ? { left } : {}) });
  }
  return out.slice(0, MAX_BOARDS);
}
/** A stored value read back defensively. */
export function readBoards(raw: unknown): Boards {
  const v = raw as { v?: unknown; boards?: unknown; gone?: unknown } | null | undefined;
  return v && typeof v === "object" && v.v === 1 ? { v: 1, boards: readList(v.boards), gone: readList(v.gone) } : NONE;
}

/** "Board 2", "Board 3": the first number no board has. The shared board is the first one. */
export function nextTitle(b: Boards | { boards: readonly { title: string }[] }): string {
  for (let n = 2; ; n++) { const t = `Board ${n}`; if (!b.boards.some((x) => x.title === t)) return t; }
}
/** Whether a title is one `nextTitle` gave, not one the person wrote. */
export const isGivenName = (title: string): boolean => /^Board \d+$/.test(title);
export const withBoard = (b: Boards, board: OwnBoard): Boards => (b.boards.some((x) => x.id === board.id) || b.boards.length >= MAX_BOARDS ? b : { ...b, boards: [...b.boards, board] });
export const renamed = (b: Boards, id: string, title: string): Boards => {
  const t = cleanTitle(title);
  return t && b.boards.some((x) => x.id === id && x.title !== t) ? { ...b, boards: b.boards.map((x) => (x.id === id ? { ...x, title: t } : x)) } : b;
};
export const opened = (b: Boards, id: string, at: number): Boards => (b.boards.some((x) => x.id === id) ? { ...b, boards: b.boards.map((x) => (x.id === id ? { ...x, at } : x)) } : b);
/** Off the list, and kept for Undo. `at` on a gone board is when it was deleted. */
export function deleted(b: Boards, id: string, now: number): Boards {
  const x = b.boards.find((y) => y.id === id);
  return x ? { ...b, boards: b.boards.filter((y) => y !== x), gone: [...b.gone, { ...x, at: now }] } : b;
}
/** Undo: back in the place it had. */
export function restored(b: Boards, board: OwnBoard, index: number): Boards {
  if (!b.gone.some((x) => x.id === board.id)) return b;
  const boards = [...b.boards];
  boards.splice(Math.max(0, Math.min(index, boards.length)), 0, board);
  return { ...b, boards, gone: b.gone.filter((x) => x.id !== board.id) };
}
/** The deleted boards whose time for Undo has passed: they can be emptied. */
export const lapsed = (b: Boards, now: number): OwnBoard[] => b.gone.filter((x) => (x.left ? now >= x.left.until || x.at > now + LEFT_MS : now - x.at >= UNDO_MS || x.at > now));
/** It is in another workspace now, or taken back to the one it came from: off the list, with its shapes kept here for a while. */
export function movedAway(b: Boards, id: string, token: string, now: number, keep = LEFT_MS): Boards {
  const index = b.boards.findIndex((y) => y.id === id), x = b.boards[index];
  return x ? { ...b, boards: b.boards.filter((y) => y !== x), gone: [...b.gone, { ...x, at: now, left: { token, until: now + keep, at: x.at, index } }] } : b;
}
/** That move is undone: the same board again, in the place it had. */
export function cameBack(b: Boards, id: string, token: string): Boards {
  const x = b.gone.find((y) => y.id === id && y.left?.token === token);
  return x?.left ? restored(b, { id: x.id, title: x.title, at: x.left.at }, x.left.index) : b;
}
export const forgotten = (b: Boards, ids: readonly string[]): Boards => (b.gone.some((x) => ids.includes(x.id)) ? { ...b, gone: b.gone.filter((x) => !ids.includes(x.id)) } : b);

/** Change the kept list without writing over another Canvas pane's newer one. */
export async function updateBoards(kv: PlacesKv, workspace: string, change: (b: Boards) => Boards): Promise<Boards> {
  const key = boardsKey(workspace);
  for (let i = 0; i < 4; i++) {
    const raw = await kv.get(key, workspace), was = readBoards(raw), next = change(was);
    if (next === was) return was;
    // Without its row a board cannot be opened again: one that could not be read stays on the list.
    const all = { ...next, boards: [...next.boards, ...leftOut(listIn(raw, "boards"), isRow, "Your boards")] };
    if (!kv.compareExchange) { await kv.set(key, all, workspace); return next; }
    if (await kv.compareExchange(key, raw, all, workspace)) return next;
  }
  throw new Error("Another Canvas pane kept changing the boards. Try again.");
}

// ---------------------------------------------------------------- the rows in Mini's sidebar

/** The board of the workspace or project: always there, and first. */
export interface SharedBoard { key: string; title: string; subtitle: string }
/** The team's other boards (teamBoards.ts), as this person may use them. */
export interface TeamRows { boards: readonly { id: string; title: string }[]; canWrite: boolean }
/** Under a row: whose board it is. */
export const WHOSE = { me: "Board on this device", team: "Team board" } as const;
type Row = Omit<BoardEntry, "lastActiveAt"> & { lastActiveAt?: number; order: number; state: { active?: boolean }; ownerInstance: string };

type RowAction = { id: string; label: string; destructive?: boolean };
/** `move`: the words of the row that takes a board to another workspace, where the person has one. */
const moveAction = (move: string | undefined): RowAction[] => (move ? [{ id: "move", label: move }] : []);
export const boardActions = (move?: string): RowAction[] => [{ id: "rename", label: "Rename…" }, ...moveAction(move), { id: "delete", label: "Delete board", destructive: true }];
/** A team board is taken off everyone's list, and can be put back: nothing is deleted. */
export const teamBoardActions = (move?: string): RowAction[] => [{ id: "rename", label: "Rename…" }, ...moveAction(move), { id: "remove", label: "Remove for everyone", destructive: true }];

/**
 * Every row Canvas shows: the shared board, the team's others, the other pinned ones, then the person's own. `open` is the row of the board on screen in
 * this view (`me`). A row another view has open keeps saying so.
 */
export function boardRows(o: { have: readonly SidebarEntry[]; shared: SharedBoard | null; team?: TeamRows | null; pins: readonly BoardEntry[]; boards: readonly OwnBoard[]; open: string | null; me: string; move?: string }): Row[] {
  const was = new Map(o.have.map((e) => [e.id, e]));
  const own = (id: string): Pick<Row, "state" | "ownerInstance"> => {
    if (o.open === id) return { state: { active: true }, ownerInstance: o.me };
    const old = was.get(id);
    return old?.ownerInstance && old.ownerInstance !== o.me ? { state: old.state?.active ? { active: true } : {}, ownerInstance: old.ownerInstance } : { state: {}, ownerInstance: "" };
  };
  const pinned = o.shared && o.pins.find((p) => p.id === o.shared?.key);
  const first = pinned ?? (o.shared ? { id: o.shared.key, kind: "item" as const, title: o.shared.title, subtitle: o.shared.subtitle, actions: [] } : null);
  // The sidebar shows only names. A board shared as a copy, and a "Board 2" of each kind, would be two rows nobody can tell apart.
  const theirs = new Set((o.team?.boards ?? []).map((b) => b.title));
  const list = [
    ...(first ? [first] : []),
    ...(o.team?.boards ?? []).map((b) => ({ id: b.id, kind: "item" as const, title: b.title, subtitle: WHOSE.team, actions: o.team?.canWrite ? teamBoardActions(o.move) : [] })),
    ...o.pins.filter((p) => p !== pinned),
    ...o.boards.map((b) => ({ id: b.id, kind: "item" as const, title: theirs.has(b.title) ? `${b.title} (only you)` : b.title, subtitle: WHOSE.me, lastActiveAt: b.at, actions: boardActions(o.move) })),
  ];
  return list.map((r, i) => ({ ...r, order: i, ...own(r.id) }));
}

const same = (a: SidebarEntry | undefined, b: Row): boolean => !!a
  && (["title", "subtitle", "lastActiveAt", "order", "ownerInstance"] as const).every((k) => (a[k] ?? "") === (b[k] ?? ""))
  && !!a.state?.active === !!b.state.active && JSON.stringify((a.actions ?? []).map((x) => x.id)) === JSON.stringify(b.actions.map((x) => x.id));

/** What to send so that `have` becomes `rows`. While the pins are not read yet (`pinsKnown` false) a pinned row is left alone, and so is a team board's while the team's list is not (`teamKnown`). */
export function boardChanges(have: readonly SidebarEntry[], rows: readonly Row[], pinsKnown: boolean, teamKnown = true): { upsert: Row[]; remove: string[] } {
  const was = new Map(have.map((e) => [e.id, e])), now = new Set(rows.map((r) => r.id));
  const pin = (e: SidebarEntry): boolean => !!e.actions?.some((a) => a.id === "unpin");
  return { upsert: rows.filter((r) => !same(was.get(r.id), r)), remove: have.filter((e) => !now.has(e.id) && (pinsKnown || !pin(e)) && (teamKnown || !e.id.startsWith(TEAM_PREFIX))).map((e) => e.id) };
}

/** A fresh title for a board that came from a copy, when nothing named it. */
export const COPY_TITLE = "Copy of the board";
/** A chat's board (chatBoard.ts) is no copy and has its own way in: it is on the list only where its person gave it a name. */
export const withoutChats = (b: Boards): Boards => (b.boards.some((x) => isChatBoard(x.id) && x.title === COPY_TITLE) ? { ...b, boards: b.boards.filter((x) => !isChatBoard(x.id) || x.title !== COPY_TITLE) } : b);
