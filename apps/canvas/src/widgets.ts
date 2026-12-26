// The Canvas widget: pure shaping of what the canvas keeps in `storage.kv` into `WidgetData` (CONTRACT § 3.7). No DOM, no ctx.
// A canvas is a collab room named "canvas" (collab.ts). In a personal workspace its entries live under `collab/v1/p/canvas/e/<id>`;
// a team canvas keeps a read cache under `collab/v1/t/<scope key>/canvas/e/<id>`. Each entry is `{value, seq, by, at}` or a tombstone.
import type { LauncherAnswer } from "@mini/types";
import { linkParams } from "./links";

export const APP_ID = "dev.mini.canvas";
/** Entries read per board: a board with more is shown as "N+" so one refresh stays cheap. */
export const READ_CAP = 120;
export const MAX_ROWS = 6;

export type BoardKind = "personal" | "workspace" | "project";
export interface Board {
  kind: BoardKind; shapes: number; frames: number; texts: number; capped: boolean; editedAt: number | null;
  /** The shape changed last that is still there: where the board opens. */
  last?: string | null;
  /** One of the person's own boards on this device: its room and the name they gave it. */
  own?: { id: string; title: string };
  /** One of the team's boards besides its first: its room, its name, and whether a press can go right to it (`here`). */
  team?: { id: string; title: string; here: boolean };
}

export interface CanvasWidget {
  kind: "list" | "empty";
  title: string; updatedAt: number; private: true; value?: number; unit?: string; subtitle?: string;
  items?: { id: string; title: string; subtitle: string; time?: number; icon: string; private: true; open: { app: string; view: string; params?: Record<string, string> } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string };
  glance: { text: string; icon: string };
}

/** The kv prefixes of the boards in a list of storage keys: `collab/v1/p` (personal) and `collab/v1/t/<scope>` (team caches). */
export function boardPrefixes(keys: string[]): { prefix: string; kind: BoardKind }[] {
  const seen = new Map<string, BoardKind>();
  for (const k of keys) {
    const m = /^(collab\/v1\/(?:p|t\/[^\n]+?))\/canvas\/(?:meta|e\/[^/]+|a\/[^/]+)$/.exec(k);
    const prefix = m?.[1];
    if (!prefix) continue;
    seen.set(prefix, prefix === "collab/v1/p" ? "personal" : prefix.startsWith("collab/v1/t/j:") ? "project" : "workspace");
  }
  return [...seen].map(([prefix, kind]) => ({ prefix, kind })).sort((a, b) => a.prefix.localeCompare(b.prefix));
}

/** Own boards read per refresh, the ones opened last. */
export const OWN_BOARDS = 4;
/** Where the Canvas keeps the person's own boards (boards.ts, which is left out here for the board code it brings with it). */
export const ownBoardsKey = (workspace: string): string => `mini.canvas.boards.v1:${encodeURIComponent(workspace)}`;
const OWN_BOARD = /^canvas\.copy\.[a-z0-9._-]{1,52}$/;

/** The person's own boards from what `ownBoardsKey` holds, the one opened last first. A deleted one waits under `gone` and is not here. */
export function ownBoards(raw: unknown, max = OWN_BOARDS): { id: string; title: string; at: number }[] {
  const v = raw as { v?: unknown; boards?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.boards)) return [];
  return (v.boards as { id?: unknown; title?: unknown; at?: unknown }[])
    .flatMap((b) => (b && typeof b.id === "string" && OWN_BOARD.test(b.id) && typeof b.title === "string" && num(b.at) ? [{ id: b.id, title: b.title.trim().slice(0, 80) || "Board", at: b.at }] : []))
    .sort((a, b) => b.at - a.at).slice(0, max);
}

/** A launcher answer holds at most 200 rows. */
const MAX_FOUND = 200;
/**
 * The person's own boards for Mini's launcher: names only, nothing that is on a board. Mini keeps those that fit what is typed.
 * `listed`: the board is on the person's list, so it opens while it is still empty too (App.tsx `boardFound`).
 */
export const boardsFound = (raw: unknown): LauncherAnswer => ({
  screen: "list", placeholder: "Find a board", empty: { title: "No boards of your own yet", text: "Make one with New board in Mini's sidebar." },
  items: ownBoards(raw, MAX_FOUND).map((b) => ({ id: b.id, title: b.title.replace(/[\s\p{Cc}]+/gu, " "), subtitle: "Board on this device", icon: "lay1", actions: [{ do: "open", title: "Open board", icon: "lay1", view: "main", params: { board: b.id, listed: true } }] })),
});
/** Team boards read per refresh, the ones made last. */
export const TEAM_BOARDS = 4;
/** The team's list of boards (teamBoards.ts), under a team's prefix. */
export const teamListKey = (prefix: string): string => `${prefix}/canvas.boards/e/`;
const TEAM_BOARD = /^canvas\.team\.[a-z0-9][a-z0-9-]{5,39}$/;

/** The team boards in the list's kept entries, the one made last first. One taken off the list is not here. */
export function teamBoards(ids: readonly string[], entries: readonly unknown[], max = TEAM_BOARDS): { id: string; title: string; at: number }[] {
  return entries.flatMap((e, i) => {
    const id = ids[i] ?? "", v = (e as { value?: { title?: unknown; at?: unknown; gone?: unknown } } | null | undefined)?.value;
    return TEAM_BOARD.test(id) && v && typeof v === "object" && typeof v.title === "string" && v.title.trim() && num(v.at) && !v.gone ? [{ id, title: v.title.trim().slice(0, 80), at: v.at }] : [];
  }).sort((a, b) => b.at - a.at).slice(0, max);
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One board from the entries read: tombstones and malformed records are not shapes. `ids` names the shape of each entry. */
export function summarizeBoard(kind: BoardKind, entries: unknown[], keyCount: number, ids: readonly string[] = []): Board {
  let shapes = 0, frames = 0, texts = 0, editedAt: number | null = null, last: string | null = null, lastAt = -1;
  for (const [i, e] of entries.entries()) {
    if (!e || typeof e !== "object") continue;
    const r = e as { value?: { kind?: unknown }; at?: unknown; tomb?: unknown };
    if (num(r.at) && (editedAt === null || r.at > editedAt)) editedAt = r.at; // a deletion is an edit too
    if (r.tomb === true || !r.value || typeof r.value !== "object") continue;
    shapes++;
    if (num(r.at) && r.at > lastAt) { lastAt = r.at; last = ids[i] ?? null; }
    if (r.value.kind === "frame") frames++;
    else if (r.value.kind === "text") texts++;
  }
  const capped = keyCount > entries.length;
  return { kind, shapes, frames, texts, capped, editedAt, ...(last ? { last } : {}) };
}

/** What a board nobody named is called, by whose it is. */
export const BOARD_LABEL: Record<BoardKind, string> = { personal: "Personal canvas", workspace: "Team canvas", project: "Project canvas" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "12 shapes · 2 frames" (counts only: a shape's text is never shown). */
export function describeBoard(b: Board): string {
  if (b.capped && b.shapes === 0) return "Shape count unavailable";
  const n = b.capped ? `${b.shapes}+` : String(b.shapes);
  const base = b.shapes === 1 && !b.capped ? "1 shape" : `${n} shapes`;
  return b.frames ? `${base} · ${plural(b.frames, "frame")}` : base;
}

/** Opens a board at the shape changed last there. With two shared boards in the list nothing says which one the Canvas is on, so it just opens. */
function openAt(b: Board, onlyShared: boolean): { app: string; view: string; params?: Record<string, string> } {
  if (b.team && !b.team.here) return { app: APP_ID, view: "main" };
  const board = (b.own ?? b.team)?.id ?? null;
  const link = b.last && (board || onlyShared) ? linkParams([b.last as `${string}:${number}`], board) : null;
  const params = link ?? (board ? { board } : null);
  return { app: APP_ID, view: "main", ...(params ? { params } : {}) };
}

export function boardsWidget(boards: Board[], now = Date.now()): CanvasWidget {
  const used = boards.filter((b) => b.shapes > 0 || b.capped).sort((a, b) => (b.editedAt ?? 0) - (a.editedAt ?? 0));
  const open = { app: APP_ID, view: "main" };
  if (!used.length) return { kind: "empty", title: "Canvas", updatedAt: now, private: true, empty: { text: "Nothing on the board yet. Draw a shape and it shows up here." }, footer: { text: "Open Canvas", open }, glance: { text: "Empty", icon: "lay1" } };
  const total = used.reduce((n, b) => n + b.shapes, 0);
  const anyCapped = used.some((b) => b.capped);
  const onlyShared = used.filter((b) => !b.own && !b.team).length <= 1;
  const items = used.slice(0, MAX_ROWS).map((b, i) => ({
    id: b.own?.id ?? b.team?.id ?? `${b.kind}-${i}`, title: b.own?.title ?? b.team?.title ?? BOARD_LABEL[b.kind], subtitle: describeBoard(b), ...(b.editedAt ? { time: b.editedAt } : {}),
    icon: "lay1", private: true as const, open: openAt(b, onlyShared),
  }));
  return {
    kind: "list", title: used.length > 1 ? "Recent boards" : "Canvas", updatedAt: now, private: true, items,
    // One board is told by what is on it (a `unit`: it does not count the rows), several by how many there are.
    ...(used.length > 1 ? { value: used.length, subtitle: "boards" } : total > 0 && !anyCapped ? { value: total, unit: total === 1 ? "shape" : "shapes" } : { value: 1, subtitle: "board" }),
    footer: { text: used.length > MAX_ROWS ? `${used.length - MAX_ROWS} more` : "Open Canvas", open },
    glance: { text: total === 0 ? "Count unavailable" : `${total}${anyCapped ? "+" : ""} ${total === 1 && !anyCapped ? "shape" : "shapes"}`.slice(0, 24), icon: "lay1" },
  };
}
