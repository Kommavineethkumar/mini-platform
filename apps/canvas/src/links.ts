// Links to a place on a board: a frame, or the selected shapes. Pure; App.tsx copies them and follows them.
//
// The platform's way to open an app at a place is view params (CONTRACT § 5): the shell hands them over as
// `init.view.params` and later as `view.params`, and anything in Mini opens a view with them through
// `mini.ui.openView({ app, view, params })`. A Canvas link is those params: `{ go: "<id>,<id>", board?: "<copy>" }`,
// next to the two the Canvas already reads (`board`, duplicate.ts; `surfaceShape`, surface.ts). As text it is the
// platform's deep-link spelling, `mini://open?app=dev.mini.canvas&view=main&go=…&ws=…`, so one string serves the
// clipboard and a click from outside the Canvas. A link also names the workspace (`ws`, and `prj` for a project's
// board) it was copied in: the shell opens the Canvas there, or refuses when the reader is not in it.
import type { Doc, ShapeId } from "./model";

export const LINK_APP = "dev.mini.canvas";
export const LINK_VIEW = "main";
/** The view param that names what to show. */
export const LINK_PARAM = "go";
/** No more shapes than this in one link: it has to stay a link. */
export const LINK_MAX_TARGETS = 24;

const SHAPE = "[a-z0-9]{1,16}:\\d{1,9}";
/**
 * Everything a link may carry: each view param and the shape its value must have. `go` is the shapes, `board` a copy
 * board on this device, `ws` and `prj` the workspace and project the link was copied in. The shell refuses a link
 * before the Canvas sees it by its own copy of this list (`LINK_PARAMS`, ui/shell/src/state/openLink.ts); a shell
 * test holds the two together, pattern for pattern.
 */
export const LINK_RULES: Readonly<Record<"go" | "board" | "ws" | "prj", RegExp>> = {
  go: new RegExp(`^${SHAPE}(?:,${SHAPE}){0,${LINK_MAX_TARGETS - 1}}$`),
  board: /^[A-Za-z0-9._-]{1,64}$/,
  ws: /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/,
  prj: /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/,
};

/** Where a board lives: the workspace, and the project when the board is a project's. */
export interface LinkPlace { workspace: string; project: string | null }
export interface LinkTarget { ids: ShapeId[]; board: string | null; place: LinkPlace | null }

const tail = (id: string) => id.slice(id.lastIndexOf("/") + 1);

/** The place a context names, or null when it cannot be written into a link (the link then carries none). */
export function placeOf(context: unknown): LinkPlace | null {
  if (!context || typeof context !== "object") return null;
  const c = context as { workspace?: unknown; project?: unknown };
  if (typeof c.workspace !== "string" || !LINK_RULES.ws.test(c.workspace)) return null;
  if (c.project === undefined || c.project === null || c.project === "") return { workspace: c.workspace, project: null };
  const project = typeof c.project === "string" ? tail(c.project) : "";
  return LINK_RULES.prj.test(project) ? { workspace: c.workspace, project } : null;
}

/** Is the link for the place this Canvas is open in? A link that names no place is for wherever it is opened. */
export function linkIsHere(target: LinkTarget, here: LinkPlace | null): boolean {
  if (!target.place) return true;
  return !!here && target.place.workspace === here.workspace && target.place.project === here.project;
}

/**
 * The view params that open the board on these shapes, or null when there is nothing to point at or more than a link
 * holds (`planLink` decides what to do then: a link is never cut short).
 */
export function linkParams(ids: readonly ShapeId[], board: string | null = null, place: LinkPlace | null = null): Record<string, string> | null {
  const go = [...new Set(ids)].join(",");
  if (!LINK_RULES.go.test(go)) return null;
  if (board !== null && !LINK_RULES.board.test(board)) return null;
  const at = place && LINK_RULES.ws.test(place.workspace) && (place.project === null || LINK_RULES.prj.test(place.project)) ? place : null;
  return { [LINK_PARAM]: go, ...(board ? { board } : {}), ...(at ? { ws: at.workspace, ...(at.project ? { prj: at.project } : {}) } : {}) };
}

/** The link as text, or null when there is nothing to point at. */
export function encodeLink(ids: readonly ShapeId[], board: string | null = null, place: LinkPlace | null = null): string | null {
  const params = linkParams(ids, board, place);
  if (!params) return null;
  const q = new URLSearchParams({ app: LINK_APP, view: LINK_VIEW, ...params });
  // Ids are `client:number` and a workspace is `account/workspace`: the colon, comma and slash are legal in a query,
  // and the link reads better with them.
  return `mini://open?${q.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",").replace(/%2F/gi, "/")}`;
}

/**
 * What view params ask to show, or null when they carry no link. Strict, as the shell is: one value out of shape
 * (an id, more ids than a link holds, a board, a workspace) and the whole is no link, rather than a link to
 * somewhere the sender did not mean.
 */
export function linkOfParams(params: unknown): LinkTarget | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as Record<string, unknown>;
  const go = p[LINK_PARAM];
  // Schedule opens the thing an event is for as `{ task }`: for a shape that is its link in one string (`shapeTask`).
  if (go === undefined && p.task !== undefined) return linkOfTask(p.task);
  if (typeof go !== "string" || !LINK_RULES.go.test(go)) return null;
  const opt = (k: "board" | "ws" | "prj"): string | null | undefined => {
    const v = p[k];
    if (v === undefined || v === null) return null;
    return typeof v === "string" && LINK_RULES[k].test(v) ? v : undefined;
  };
  const board = opt("board"), ws = opt("ws"), prj = opt("prj");
  if (board === undefined || ws === undefined || prj === undefined || (prj !== null && ws === null)) return null;
  return { ids: [...new Set(go.split(","))] as ShapeId[], board, place: ws === null ? null : { workspace: ws, project: prj } };
}

/**
 * What view params with no shapes in them ask for: a whole board. `{ board }` alone names one on this device, and `{}` is the
 * shared board (undefined when they ask for no board). Linked work on a task opens a board again this way (addWork.ts). Only
 * the params object itself is read (`args.params` of `view.params`), so another command's own fields are never taken for one.
 */
export function wholeBoardOf(params: unknown): string | null | undefined {
  if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
  const p = params as Record<string, unknown>, keys = Object.keys(p);
  if (!keys.length) return null;
  return keys.length === 1 && typeof p.board === "string" && LINK_RULES.board.test(p.board) ? p.board : undefined;
}

// ------------------------------------------------------------------ one shape as another app keeps it

/** What Schedule keeps of the thing an event is for is one id of at most this many characters, with no white space. */
export const TASK_MAX = 200;

/**
 * One shape, its board and its place in one string: the query of its link, `go=ab12:3&board=…&ws=…&prj=…`. Schedule keeps it with an
 * event set aside for the shape and hands it back unread. Null when it cannot be written, or without a place: ids are only unique on
 * their own board, so a shape without one could be taken for another's.
 */
export function shapeTask(id: ShapeId, board: string | null, place: LinkPlace | null): string | null {
  const params = place && linkParams([id], board, place);
  if (!params?.ws) return null;
  const text = new URLSearchParams(params).toString().replace(/%3A/gi, ":").replace(/%2F/gi, "/");
  return text.length <= TASK_MAX ? text : null;
}

/** Back to its target. Only a string `shapeTask` itself would write is one: any other key, order, spelling or a second shape is not. */
export function linkOfTask(task: unknown): LinkTarget | null {
  if (typeof task !== "string" || task.length > TASK_MAX) return null;
  const { go, board, ws, prj } = Object.fromEntries(new URLSearchParams(task));
  const target = go === undefined ? null : linkOfParams({ go, board, ws, prj }), [id] = target?.ids ?? [];
  return target && id && shapeTask(id, target.board, target.place) === task ? target : null;
}

/** A link as text back to its target, or null when it is not a link to the Canvas. */
export function decodeLink(text: string): LinkTarget | null {
  const m = /^mini:\/\/open\/?\?(.*)$/.exec(String(text).trim());
  if (!m) return null;
  let q: URLSearchParams;
  try { q = new URLSearchParams(m[1]); } catch { return null; }
  if (q.get("app") !== LINK_APP || (q.get("view") ?? LINK_VIEW) !== LINK_VIEW) return null;
  const params: Record<string, string> = {};
  for (const k of Object.keys(LINK_RULES)) {
    const all = q.getAll(k);
    if (all.length > 1) return null;
    if (all[0] !== undefined) params[k] = all[0];
  }
  return linkOfParams(params);
}

/**
 * What "Copy link" does with a selection. Up to `LINK_MAX_TARGETS` shapes the link names them. Past that it never
 * names some of them: when they all sit in one frame it names the frame, which shows them all, and otherwise there is
 * no link and the person is told why.
 */
export type LinkPlan =
  | { kind: "none" }
  | { kind: "shapes"; ids: ShapeId[] }
  | { kind: "frame"; frame: ShapeId; count: number }
  | { kind: "too_many"; count: number };

export function planLink(selected: readonly ShapeId[], frameOf: (id: ShapeId) => ShapeId | null): LinkPlan {
  const ids = [...new Set(selected)];
  if (!ids.length) return { kind: "none" };
  if (ids.length <= LINK_MAX_TARGETS) return { kind: "shapes", ids };
  const frames = new Set(ids.map((id) => frameOf(id)));
  const frame = frames.size === 1 ? [...frames][0] : null;
  return frame ? { kind: "frame", frame, count: ids.length } : { kind: "too_many", count: ids.length };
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
export const LINK_GONE = "What you opened was deleted from this board. The board is open as usual.";
/** The words for a link to a copy board that is not on this device. */
export const LINK_NO_BOARD = "That link is for a copy of a board that is not on this device. The board is open as usual.";
/** The words for a link to a team board that this workspace does not have. */
export const LINK_NO_TEAM_BOARD = "That team board is not in this workspace. The board you had open is unchanged.";
/** The words for a link that reached a Canvas open in another workspace than the one it names. */
export const LINK_ELSEWHERE = "That link is for another workspace. The board is open as usual.";
/** The words while a link waits for a dialog to close. */
export const LINK_HELD = "The link opens when this dialog is closed.";
/** The words for a selection too large to link to. */
export const linkTooMany = (count: number) =>
  `A link points to ${LINK_MAX_TARGETS} shapes at most, and ${count} are selected. Select fewer, or put them in one frame and copy a link to the frame.`;
