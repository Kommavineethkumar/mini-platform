// Which boards name a web page (`page.links`, sdk/js/src/pageLinks.ts): one row for a board, with the pages its shapes name in
// their words or came from (`source`, shapeSource.ts). Read from this device's `storage.kv`, as the widget reads it (widgets.ts):
// the person's own boards, and of the shared ones the board the Canvas opens here, from the copy it keeps on this device. A shared
// board never opened on this device has none, so it is not here. Nothing is written and no room is opened.
import { collabScopeKey } from "@mini/types";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type PageLinks, pageLinksCollector, pagesIn, PAGE_LINKS_LIMITS } from "@mini/sdk/page-links";
import { LINK_MAX_TARGETS, linkParams } from "./links";
import type { ShapeId } from "./model";
import { type BoardKind, BOARD_LABEL, ownBoards, ownBoardsKey } from "./widgets";

/** Boards read for one answer, the ones opened last (which a changed one always is), and shapes over all of them. */
export const LINK_BOARDS = 100;
export const LINK_ENTRIES = 20_000;
/** The most rows one `getPrefix` answers, and the most keys one `getMany` takes (crates/mini-caps/src/kv.rs). */
const PAGE = 2000, MANY = 500;

type Entry = { id: string; value: unknown };

/** Every entry of a board: one `getPrefix`, and past its limit (a board with many deletions) the rest by their keys. */
async function entriesOf(ctx: WorkerCtx, prefix: string): Promise<Entry[]> {
  const row = (key: string, value: unknown): Entry => ({ id: key.slice(prefix.length), value });
  const rows = ((await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: PAGE }))?.entries ?? []).map((r) => row(r.key, r.value));
  if (rows.length < PAGE) return rows;
  const have = new Set(rows.map((r) => r.id));
  const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => !have.has(k.slice(prefix.length)));
  for (let i = 0; i < keys.length && rows.length < LINK_ENTRIES; i += MANY) {
    const values = (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: keys.slice(i, i + MANY) }))?.values ?? {};
    for (const key of Object.keys(values)) rows.push(row(key, values[key]));
  }
  return rows;
}

/** The pages one shape names: in its words, and the page it came from. */
function pagesOfShape(value: unknown): unknown[] {
  if (!value || typeof value !== "object") return [];
  const s = value as { text?: unknown; source?: { kind?: unknown; url?: unknown } | null };
  // `parseSource` needs `URL`, which a worker has not. The collector checks the address itself.
  return [...(s.source?.kind === "page" ? [s.source.url] : []), ...pagesIn(s.text)];
}

/** A board's pages, those of the shape changed last first, the shapes that name them, and when the board last changed. */
export function pagesOnBoard(entries: readonly Entry[]): { pages: unknown[]; shapes: string[]; editedAt: number } {
  let editedAt = 0;
  const found: { id: string; at: number; pages: unknown[] }[] = [];
  for (const { id, value } of entries) {
    if (!value || typeof value !== "object") continue;
    const e = value as { value?: unknown; at?: unknown; tomb?: unknown };
    const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : 0;
    editedAt = Math.max(editedAt, at);
    const pages = e.tomb === true ? [] : pagesOfShape(e.value);
    if (pages.length) found.push({ id, at, pages });
  }
  found.sort((a, b) => b.at - a.at);
  return { pages: [...new Set(found.flatMap((f) => f.pages))], shapes: found.map((f) => f.id), editedAt };
}

/** The shared board the Canvas opens here: the team's or the project's, or the one of a workspace on this device. */
function sharedBoard(ctx: WorkerCtx): { kind: BoardKind; prefix: string; removed?: string } {
  const { account, org, workspace, project } = ctx.context;
  if (!account) return { kind: "personal", prefix: "collab/v1/p/canvas" };
  const kind = project ? "project" : "workspace";
  const prefix = `collab/v1/t/${collabScopeKey(kind, { account, orgId: org, workspaceId: workspace, projectId: project })}/canvas`;
  return { kind, prefix, removed: `${prefix}/access-removed` };
}

export async function boardPageLinks(ctx: WorkerCtx): Promise<PageLinks> {
  const get = async (key: string) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
  const found = pageLinksCollector();
  let left = LINK_ENTRIES, more = false;
  const add = async (prefix: string, board: string | null, title: string, at = 0) => {
    if (left <= 0) { more = true; return; }
    const entries = await entriesOf(ctx, `${prefix}/e/`).catch((): Entry[] => []); // a board that cannot be read is left out
    left -= entries.length;
    const { pages, shapes, editedAt } = pagesOnBoard(entries);
    more ||= pages.length > PAGE_LINKS_LIMITS.pagesPerItem;
    // It opens on the shapes that name a page. The Canvas takes no more of them than this in one link.
    const params = linkParams(shapes.slice(0, LINK_MAX_TARGETS) as ShapeId[], board) ?? (board ? { board } : null);
    found.add({ id: board ?? "canvas", title, kind: "Board", updatedAt: editedAt || at, open: { view: "main", ...(params ? { params } : {}) } }, pages);
  };
  // The list first: when the storage itself cannot be read this says so, instead of an answer with nothing in it.
  const own = ownBoards(await get(ownBoardsKey(ctx.context.workspace)), Infinity);
  const shared = sharedBoard(ctx);
  // A copy kept from before this person's access was taken away is not theirs to see.
  if (!shared.removed || (await get(shared.removed)) !== true) await add(shared.prefix, null, BOARD_LABEL[shared.kind]);
  for (const b of own.slice(0, LINK_BOARDS - 1)) await add(`collab/v1/p/${b.id}`, b.id, b.title, b.at);
  const answer = found.answer();
  return more ? { ...answer, more: true } : answer;
}
