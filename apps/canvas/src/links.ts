// Links to a place on a board: a frame, or the selected shapes. Pure; App.tsx copies them and follows them.
//
// The platform's way to open an app at a place is view params (CONTRACT § 5): the shell hands them over as
// `init.view.params` and later as `view.params`, and anything in Mini opens a view with them through
// `mini.ui.openView({ app, view, params })`. A Canvas link is those params: `{ go: "<id>,<id>", board?: "<copy>" }`,
// next to the two the Canvas already reads (`board`, duplicate.ts; `surfaceShape`, surface.ts). As text it is the
// platform's deep-link spelling, `mini://open?app=dev.mini.canvas&view=main&go=…`, so one string serves the clipboard
// and, once the shell resolves `mini://open` links on the desktop, a click from outside the Canvas.
import type { Doc, ShapeId } from "./model";

export const LINK_APP = "dev.mini.canvas";
export const LINK_VIEW = "main";
/** The view param that names what to show. */
export const LINK_PARAM = "go";
/** No more shapes than this in one link: it has to stay a link. */
export const LINK_MAX_TARGETS = 24;

const SHAPE_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
const BOARD = /^[A-Za-z0-9._-]{1,64}$/;

export interface LinkTarget { ids: ShapeId[]; board: string | null }

const cleanIds = (ids: Iterable<unknown>): ShapeId[] => {
  const out: ShapeId[] = [];
  for (const v of ids) {
    if (typeof v !== "string" || !SHAPE_ID.test(v) || out.includes(v as ShapeId)) continue;
    out.push(v as ShapeId);
    if (out.length === LINK_MAX_TARGETS) break;
  }
  return out;
};

/** The view params that open the board on these shapes, or null when there is nothing to point at. */
export function linkParams(ids: readonly ShapeId[], board: string | null = null): Record<string, string> | null {
  const list = cleanIds(ids);
  if (!list.length) return null;
  return { [LINK_PARAM]: list.join(","), ...(board && BOARD.test(board) ? { board } : {}) };
}

/** The link as text, or null when there is nothing to point at. */
export function encodeLink(ids: readonly ShapeId[], board: string | null = null): string | null {
  const params = linkParams(ids, board);
  if (!params) return null;
  const q = new URLSearchParams({ app: LINK_APP, view: LINK_VIEW, ...params });
  // Ids are `client:number`: the colon and comma are legal in a query, and the link reads better with them.
  return `mini://open?${q.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",")}`;
}

/** What view params ask to show, or null when they carry no link (anything malformed is no link). */
export function linkOfParams(params: unknown): LinkTarget | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as Record<string, unknown>;
  const go = p[LINK_PARAM];
  const ids = cleanIds(typeof go === "string" ? go.split(",") : Array.isArray(go) ? go : []);
  if (!ids.length) return null;
  return { ids, board: typeof p.board === "string" && BOARD.test(p.board) ? p.board : null };
}

/** A link as text back to its target, or null when it is not a link to the Canvas. */
export function decodeLink(text: string): LinkTarget | null {
  const m = /^mini:\/\/open\/?\?(.*)$/.exec(String(text).trim());
  if (!m) return null;
  let q: URLSearchParams;
  try { q = new URLSearchParams(m[1]); } catch { return null; }
  if (q.get("app") !== LINK_APP || (q.get("view") ?? LINK_VIEW) !== LINK_VIEW) return null;
  return linkOfParams({ [LINK_PARAM]: q.get(LINK_PARAM) ?? "", board: q.get("board") ?? undefined });
}

export type Resolved =
  | { kind: "found"; ids: ShapeId[]; missing: number }
  | { kind: "gone" };

/** The link's shapes that are still on the board. `gone` when none is: the board opens as usual, with a notice. */
export function resolveLink(target: LinkTarget, doc: Doc): Resolved {
  const ids = target.ids.filter((id) => doc.has(id));
  return ids.length ? { kind: "found", ids, missing: target.ids.length - ids.length } : { kind: "gone" };
}

/** The words for a link whose target is not there any more. */
export const LINK_GONE = "That link's target was deleted. The board is open as usual.";
