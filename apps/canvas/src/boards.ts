// More boards (docs/design/open-apps.md): besides the board of the workspace or project, a person can have boards of their own, and go
// from one to another in Mini's sidebar. Each is a room on this device (the same rooms Copy makes, duplicate.ts); this list, kept in
// Canvas's own storage per workspace, gives them names. A deleted board waits a moment under `gone`, so Undo is only taking it back.
// Pure: no DOM, no host but the storage passed in.
import type { SidebarEntry } from "@mini/sdk";
import type { LauncherAnswer } from "@mini/types/launcher";
import { boardOf } from "./duplicate";
import type { BoardEntry, PlacesKv } from "./place";

export const boardsKey = (workspace: string): string => `mini.canvas.boards.v1:${encodeURIComponent(workspace)}`;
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
}
export interface Boards { v: 1; boards: OwnBoard[]; gone: OwnBoard[] }
export const NONE: Boards = { v: 1, boards: [], gone: [] };

export const isOwnBoard = (id: unknown): id is string => boardOf({ board: id }) === id && typeof id === "string";
export const cleanTitle = (t: string): string => t.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);

function readList(v: unknown): OwnBoard[] {
  const out: OwnBoard[] = [];
  for (const b of Array.isArray(v) ? (v as Partial<OwnBoard>[]) : []) {
    if (!b || !isOwnBoard(b.id) || typeof b.title !== "string" || typeof b.at !== "number" || !Number.isFinite(b.at) || out.some((o) => o.id === b.id)) continue;
    out.push({ id: b.id, title: cleanTitle(b.title) || "Board", at: b.at });
  }
  return out.slice(0, MAX_BOARDS);
}
/** A stored value read back defensively. */
export function readBoards(raw: unknown): Boards {
  const v = raw as { v?: unknown; boards?: unknown; gone?: unknown } | null | undefined;
  return v && typeof v === "object" && v.v === 1 ? { v: 1, boards: readList(v.boards), gone: readList(v.gone) } : NONE;
}

/** "Board 2", "Board 3": the first number no board has. The shared board is the first one. */
export function nextTitle(b: Boards): string {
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
/** The boards for Mini's launcher, the one opened last first: names only. Mini keeps those that fit what is typed. */
export const boardsFound = (b: Boards): LauncherAnswer => ({
  screen: "list", placeholder: "Find a board", empty: { title: "No boards of your own yet" },
  items: [...b.boards].sort((x, y) => y.at - x.at).map((x) => ({ id: x.id, title: x.title, subtitle: "Board", icon: "lay1", actions: [{ do: "open", title: "Open board", view: "main", params: { board: x.id } }] })),
});

/** The deleted boards whose time for Undo has passed: they can be emptied. */
export const lapsed = (b: Boards, now: number): OwnBoard[] => b.gone.filter((x) => now - x.at >= UNDO_MS || x.at > now);
export const forgotten = (b: Boards, ids: readonly string[]): Boards => (b.gone.some((x) => ids.includes(x.id)) ? { ...b, gone: b.gone.filter((x) => !ids.includes(x.id)) } : b);

/** Change the kept list without writing over another Canvas pane's newer one. */
export async function updateBoards(kv: PlacesKv, workspace: string, change: (b: Boards) => Boards): Promise<Boards> {
  const key = boardsKey(workspace);
  for (let i = 0; i < 4; i++) {
    const raw = await kv.get(key, workspace), was = readBoards(raw), next = change(was);
    if (next === was) return was;
    if (!kv.compareExchange) { await kv.set(key, next, workspace); return next; }
    if (await kv.compareExchange(key, raw, next, workspace)) return next;
  }
  throw new Error("Another Canvas pane kept changing the boards. Try again.");
}

// ---------------------------------------------------------------- the rows in Mini's sidebar

/** The board of the workspace or project: always there, and first. */
export interface SharedBoard { key: string; title: string; subtitle: string }
type Row = Omit<BoardEntry, "lastActiveAt"> & { lastActiveAt?: number; order: number; state: { active?: boolean }; ownerInstance: string };

export const boardActions = (): { id: string; label: string; destructive?: boolean }[] => [{ id: "rename", label: "Rename…" }, { id: "delete", label: "Delete board", destructive: true }];

/**
 * Every row Canvas shows: the shared board, the other pinned ones, then the person's own. `open` is the row of the board on screen in
 * this view (`me`). A row another view has open keeps saying so.
 */
export function boardRows(o: { have: readonly SidebarEntry[]; shared: SharedBoard | null; pins: readonly BoardEntry[]; boards: readonly OwnBoard[]; open: string | null; me: string }): Row[] {
  const was = new Map(o.have.map((e) => [e.id, e]));
  const own = (id: string): Pick<Row, "state" | "ownerInstance"> => {
    if (o.open === id) return { state: { active: true }, ownerInstance: o.me };
    const old = was.get(id);
    return old?.ownerInstance && old.ownerInstance !== o.me ? { state: old.state?.active ? { active: true } : {}, ownerInstance: old.ownerInstance } : { state: {}, ownerInstance: "" };
  };
  const pinned = o.shared && o.pins.find((p) => p.id === o.shared?.key);
  const first = pinned ?? (o.shared ? { id: o.shared.key, kind: "item" as const, title: o.shared.title, subtitle: o.shared.subtitle, actions: [] } : null);
  const list = [
    ...(first ? [first] : []), ...o.pins.filter((p) => p !== pinned),
    ...o.boards.map((b) => ({ id: b.id, kind: "item" as const, title: b.title, subtitle: "Board on this device", lastActiveAt: b.at, actions: boardActions() })),
  ];
  return list.map((r, i) => ({ ...r, order: i, ...own(r.id) }));
}

const same = (a: SidebarEntry | undefined, b: Row): boolean => !!a
  && (["title", "subtitle", "lastActiveAt", "order", "ownerInstance"] as const).every((k) => (a[k] ?? "") === (b[k] ?? ""))
  && !!a.state?.active === !!b.state.active && JSON.stringify((a.actions ?? []).map((x) => x.id)) === JSON.stringify(b.actions.map((x) => x.id));

/** What to send so that `have` becomes `rows`. While the pins are not read yet (`pinsKnown` false) a pinned row is left alone. */
export function boardChanges(have: readonly SidebarEntry[], rows: readonly Row[], pinsKnown: boolean): { upsert: Row[]; remove: string[] } {
  const was = new Map(have.map((e) => [e.id, e])), now = new Set(rows.map((r) => r.id));
  const pin = (e: SidebarEntry): boolean => !!e.actions?.some((a) => a.id === "unpin");
  return { upsert: rows.filter((r) => !same(was.get(r.id), r)), remove: have.filter((e) => !now.has(e.id) && (pinsKnown || !pin(e))).map((e) => e.id) };
}

/** A fresh title for a board that came from a copy, when nothing named it. */
export const COPY_TITLE = "Copy of the board";
