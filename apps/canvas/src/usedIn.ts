// "Used in", Canvas's part (docs/design/sources.md): which boards hold a shape that came from a page or a PDF, answered to Notes'
// panel through the shared `kept.items` contract (developer/kept-items.md), and the list of boards that contract asks for.
//
// What it may say. Only Notes' own call for the person gets rows (`isNotesActor`): board names and the words on a card are theirs,
// and no agent's run or other app learns them here. Only boards of where the call is made: the board of this workspace or
// project, the person's own boards here and their chats' boards. A team's board is read from the copy this device keeps for as
// long as the person may see it; the copy of a board they were taken off says so (`access-removed`) and is not read.
//
// It reads and never writes, from storage alone, at most `READ_MOST` shapes and `LOOK_MS`: past either it answers what it has and
// says there may be more (`partial`). Runs in the worker, which has no `URL` and cannot open a room.
import type { WorkerCtx } from "@mini/sdk/worker";
import {
  KEPT_LIMITS, atKeptPlace, isNotesActor, keptLimit, keptPlain, parseKeptPlace,
  type KeptAbout, type KeptAboutInput, type KeptItem, type KeptList, type KeptListInput, type KeptPlace,
} from "@mini/sdk/kept";
import { collabScopeKey } from "@mini/types";
import { SESSION_PREFIX, isChatBoard } from "./chatBoard";
import { goneKey } from "./chatGone";
import { LINK_MAX_TARGETS, linkParams, placeOf } from "./links";
import type { ShapeId } from "./model";
import { BOARD_LABEL, ownBoardsKey, type BoardKind } from "./widgets";

/** Shapes read for one question, and of one board (what one read of storage gives at most). */
export const READ_MOST = 6000;
const BOARD_MOST = 2000;
/** How long one question may take. Notes waits a little longer than this. */
export const LOOK_MS = 1500;
/** Boards of chats looked at, and own boards (boards.ts keeps no more). */
const CHAT_BOARDS = 40, OWN_MOST = 100;
/** Where App.tsx keeps the sources that may not go on a shared board (shapeSource.ts `HELD_SOURCES_KEY`). */
const HELD = "mini.canvas.sources.v1";
const EXCERPT = 160;

/** A board of this place: its room in storage, how the app names it in a link (null: the shared one), and its name. */
export interface Room { prefix: string; board: string | null; title: string; kind: BoardKind | "own" | "chat"; at?: number }

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
const keysOf = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => k.startsWith(prefix));

/** The scope of the shared board here, as the board's own room is named (sdk collab.ts). */
export function scopeHere(ctx: WorkerCtx): { key: string; kind: BoardKind } {
  const c = ctx.context;
  if (!c.account) return { kind: "personal", key: collabScopeKey("personal", { workspaceId: c.workspace }) };
  const kind = c.project ? "project" : "workspace";
  return { kind, key: collabScopeKey(kind, { account: c.account, ...(c.org ? { orgId: c.org } : {}), workspaceId: c.workspace, ...(c.project ? { projectId: c.project } : {}) }) };
}

/** The boards here that may be read, the shared one first, then the person's own by when they were last opened, then chats'. */
export async function rooms(ctx: WorkerCtx): Promise<{ list: Room[]; partial: boolean }> {
  const { key, kind } = scopeHere(ctx), list: Room[] = [];
  if (kind === "personal") list.push({ prefix: "collab/v1/p/canvas", board: null, title: BOARD_LABEL.personal, kind });
  else {
    const prefix = `collab/v1/t/${key}/canvas`;
    const [meta, removed] = await Promise.all([get(ctx, `${prefix}/meta`), get(ctx, `${prefix}/access-removed`)]);
    if (meta !== undefined && meta !== null && removed !== true) list.push({ prefix, board: null, title: BOARD_LABEL[kind], kind });
  }
  const own = rec(await get(ctx, ownBoardsKey(ctx.context.workspace)));
  const mine = (own?.v === 1 && Array.isArray(own.boards) ? own.boards : []).flatMap((raw): Room[] => {
    const b = rec(raw);
    return b && typeof b.id === "string" && /^canvas\.copy\.[a-z0-9._-]{1,52}$/.test(b.id) && typeof b.at === "number" && Number.isFinite(b.at)
      ? [{ prefix: `collab/v1/p/${b.id}`, board: b.id, title: keptPlain(b.title, 80) || "Board", kind: "own", at: b.at }] : [];
  }).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, OWN_MOST);
  const sessions = `collab/v1/p/${SESSION_PREFIX}`;
  const chats = [...new Set((await keysOf(ctx, sessions)).map((k) => k.slice("collab/v1/p/".length).split("/")[0] ?? ""))].filter(isChatBoard);
  const kept = await Promise.all(chats.slice(0, CHAT_BOARDS).map(async (b) => ((await get(ctx, goneKey(b))) ? null : b)));
  for (const b of kept) if (b) mine.push({ prefix: `collab/v1/p/${b}`, board: b, title: "A chat's board", kind: "chat" });
  return { list: [...list, ...mine], partial: chats.length > CHAT_BOARDS };
}

/** Where the boards other people see got their PDFs and notes from: kept on this device beside the board, by shape. */
async function heldOn(ctx: WorkerCtx, room: string, place: KeptPlace): Promise<Map<string, unknown>> {
  const book = rec(await get(ctx, HELD));
  const rows = book?.v === 1 && Array.isArray(book.rows) ? book.rows.map(rec) : [];
  return new Map(rows.flatMap((r) => (r && r.board === room && typeof r.shape === "string" && atKeptPlace(r.source, place) ? [[r.shape, r.source] as const] : [])));
}

/** The words a person knows a card by: what it quotes, else what it says. */
function wordsOf(shape: Record<string, unknown>, source: unknown): string {
  return keptPlain(rec(source)?.quote, EXCERPT) || keptPlain(typeof shape.text === "string" ? shape.text.trim().replace(/\s*\n\s*/g, " · ") : "", EXCERPT);
}

const badgeOf = (kind: Room["kind"], n: number): string | null => (n > 1 ? `${n} shapes` : kind === "workspace" || kind === "project" ? "Shared board" : null);

/** `canvas.kept.about.v1`: the boards with something from the page or PDF, one row each, opening at those shapes. */
export async function usedInBoards(input: KeptAboutInput | undefined, ctx: WorkerCtx, now: () => number = Date.now): Promise<KeptAbout> {
  const limit = keptLimit(input?.limit, KEPT_LIMITS.sectionItems, KEPT_LIMITS.aboutDefault), place = parseKeptPlace(input?.source);
  if (!place || !isNotesActor(ctx.actor, ctx.task)) return { sections: [] };
  const end = now() + LOOK_MS, here = placeOf(ctx.context), found = await rooms(ctx), scope = scopeHere(ctx);
  // A shared board's own copy never holds a PDF's path: only what this device kept beside it says so.
  const held = scope.kind === "personal" ? new Map<string, unknown>() : await heldOn(ctx, `${scope.key}|`, place);
  const items: (KeptItem & { at: number })[] = [];
  let left = READ_MOST, partial = found.partial;
  for (const r of found.list) {
    if (left <= 0 || now() > end) { partial = true; break; }
    const shared = r.kind === "workspace" || r.kind === "project", prefix = `${r.prefix}/e/`;
    const most = Math.min(BOARD_MOST, left);
    const rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: most }))?.entries ?? [];
    left -= rows.length;
    if (rows.length >= most) partial = true;
    const hits: { id: ShapeId; at: number; words: string }[] = [];
    for (const row of rows) {
      const id = row.key.slice(prefix.length), entry = rec(row.value), shape = rec(entry?.value);
      if (!entry || entry.tomb === true || !shape) continue;
      // A path on a board others can open is never offered back (shapeSource.ts), whoever wrote it there.
      const on = rec(shape.source), source = on && (!shared || on.kind === "page") && atKeptPlace(on, place) ? on : shared ? held.get(id) : undefined;
      if (source) hits.push({ id: id as ShapeId, at: typeof entry.at === "number" && Number.isFinite(entry.at) ? entry.at : 0, words: wordsOf(shape, source) });
    }
    if (!hits.length) continue;
    hits.sort((a, b) => b.at - a.at);
    const params = linkParams(hits.slice(0, LINK_MAX_TARGETS).map((h) => h.id), r.board, here);
    if (!params) continue;
    const snippet = hits.find((h) => h.words)?.words, badge = badgeOf(r.kind, hits.length), at = hits[0]?.at ?? 0;
    items.push({ id: r.board ?? "shared", source: "boards", title: r.title, ...(snippet ? { snippet } : {}), ...(badge ? { badge } : {}), ...(at ? { updatedAt: at } : {}), open: { view: "main", params }, at });
  }
  items.sort((a, b) => b.at - a.at);
  const rows = items.slice(0, limit).map(({ at: _, ...i }) => i);
  return { sections: rows.length ? [{ id: "boards", label: "Boards", total: items.length, items: rows, uses: true }] : [], ...(partial ? { partial: true as const } : {}) };
}

/** `canvas.kept.list.v1`: the boards here by name. Counts and words stay in Canvas. */
export async function keptBoards(input: KeptListInput | undefined, ctx: WorkerCtx): Promise<KeptList> {
  const limit = keptLimit(input?.limit, KEPT_LIMITS.listItems, KEPT_LIMITS.listDefault);
  if (!isNotesActor(ctx.actor, ctx.task)) return { sources: [], items: [] };
  const own = (await rooms(ctx)).list.filter((r) => r.kind !== "chat");
  const words = typeof input?.query === "string" ? input.query.slice(0, KEPT_LIMITS.query).toLowerCase().split(/\s+/).filter(Boolean) : [];
  const drawn = (await Promise.all(own.map(async (r) => ((await keysOf(ctx, `${r.prefix}/e/`)).length ? [r] : [])))).flat();
  const hits = input?.source && input.source !== "boards" ? [] : drawn.filter((r) => words.every((w) => r.title.toLowerCase().includes(w)));
  return {
    sources: [{ id: "boards", label: "Boards", icon: "lay1", count: drawn.length }],
    items: hits.slice(0, limit).map((r) => ({
      id: r.board ?? "shared", source: "boards", title: r.title, badge: r.kind === "own" ? "On this device" : r.kind === "personal" ? "Personal" : "Shared board",
      ...(r.at ? { updatedAt: r.at } : {}), open: { view: "main", ...(r.board ? { params: { board: r.board } } : {}) },
    })),
    total: hits.length,
  };
}
