// "On the board Launch plan": which Canvas boards a note or a table is laid out on, and starting one from it (Canvas, Labs "Boards as
// notes, tables and files"; docs/design/boards-out-and-back.md, "The way back"). Notes, Tables and Files ask the same question about their
// own things, so what is asked, how the answer is read and what Canvas is opened with stand here once.
//
//   import { onBoards, layOutParams, ON_BOARD_ICON } from "@mini/sdk/onBoards";
//   const on = await onBoards(mini, "note", noteId);   // null: Canvas does not offer it here, so show nothing
//
// The answer is another app's, so it is read strictly: what is malformed is dropped. Canvas answers the app that owns the thing and the
// person, and nobody else. What a board is called is for the person's eyes: it is never stored or passed on.

import * as MINI from "@mini/types/appIds";

export const ON_BOARDS_ACTION = "canvas.copies.where.v1";
/** The same icon, and the same words, in every app. */
export const ON_BOARD_ICON = "lay1";
export const LAY_OUT_LABEL = "Lay out on a board…";
export const OPEN_BOARD_LABEL = "Open its board";
export const ON_BOARDS_MOST = 8;
/** An app that may not open other apps' views (no `shell.views`) opens Canvas with this intent: the same params, as its data. */
export const CANVAS_OPEN_INTENT = "canvas.open";
export const CANVAS_APP = MINI.canvas;

export type BoardThing = "note" | "table" | "file";
/** View params that open Canvas there: a frame, or a whole board. Canvas checks them again. */
export type BoardBack = Partial<Record<"go" | "board" | "ws" | "prj", string>>;
export interface OnBoard { title: string; frame?: string; back: BoardBack }
/** What starting a board from it opens Canvas with. Canvas shows what would come, and puts nothing down before the person presses. */
export type LayOutParams = { layOut: { kind: "note" | "table"; id: string; at: number } };

/** What of `mini` is needed. */
export interface OnBoardsHost {
  cap(capability: string, op: string, args?: unknown): Promise<unknown>;
  call(action: string, input: unknown, opts?: { timeoutMs?: number }): Promise<unknown>;
}

const ASK_MS = 10_000, TITLE_MOST = 200, BACK_MOST = 1000;
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, TITLE_MOST) : "");

function readBack(v: unknown): BoardBack | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const back: BoardBack = {};
  for (const k of ["go", "board", "ws", "prj"] as const) {
    const x = rec(v)[k];
    if (x === undefined) continue;
    // A way back with a part that does not read leads somewhere else than Canvas meant.
    if (typeof x !== "string" || !x || x.length > BACK_MOST) return null;
    back[k] = x;
  }
  return back;
}

/** The boards in the answer, the newest first; null when Canvas does not offer this here (its Labs switch is off) or answered something else. */
export function readOnBoards(answer: unknown): OnBoard[] | null {
  const { on, boards } = rec(answer);
  if (on !== true || !Array.isArray(boards)) return null;
  return boards.slice(0, ON_BOARDS_MOST).flatMap((b: unknown): OnBoard[] => {
    const { title, frame, back } = rec(b), at = readBack(back), name = text(title), inside = text(frame);
    return at && name ? [{ title: name, ...(inside ? { frame: inside } : {}), back: at }] : [];
  });
}

/** Asks Canvas. Never throws: without an answer there is nothing to show. */
export async function onBoards(host: OnBoardsHost, kind: BoardThing, ref: string): Promise<OnBoard[] | null> {
  try {
    // An action nobody offers is a failed request in Mini's log, so the list is read first; one that cannot be read stops nothing.
    const list = rec(await host.cap("actions.invoke", "list", {}).catch(() => null)).actions;
    if (Array.isArray(list) && !list.some((a) => rec(a).id === ON_BOARDS_ACTION)) return null;
    return readOnBoards(await host.call(ON_BOARDS_ACTION, { kind, ref }, { timeoutMs: ASK_MS }));
  } catch { return null; }
}

/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;
/**
 * Asks now, and again each time the person comes back to this view: never on a timer. `tell` hears each answer, null for none; an answer
 * that a later question overtook, or that comes after the stop, is dropped. Answers the stop. For a view only: it listens to the window.
 */
export function watchOnBoards(host: OnBoardsHost & { onActive: (cb: (active: boolean) => void) => () => void }, kind: BoardThing, ref: string, tell: (on: OnBoard[] | null) => void): () => void {
  let turn = 0, last = 0;
  const look = () => {
    if (Date.now() - last < AGAIN_MS) return;
    last = Date.now();
    const mine = ++turn;
    void onBoards(host, kind, ref).then((on) => { if (mine === turn) tell(on); });
  };
  let off = () => {};
  try { off = host.onActive((active) => { if (active) look(); }); } catch { look(); /* a host that does not say */ }
  window.addEventListener("focus", look);
  return () => { turn++; off(); window.removeEventListener("focus", look); };
}

/** "On the board Launch plan", or how many there are; "" for none. */
export const onBoardsWords = (on: readonly OnBoard[]): string => (on.length > 1 ? `On ${on.length} boards` : on[0] ? `On the board ${on[0].title}` : "");
/** The second line of a row about one board. */
export const onBoardSub = (b: OnBoard): string | undefined => (b.frame && b.frame !== b.title ? `In the frame “${b.frame}”` : undefined);

/** `at` is the press: Canvas acts on it once, and not on one that comes back with a restored window. */
export const layOutParams = (kind: "note" | "table", id: string, at: number): LayOutParams => ({ layOut: { kind, id, at } });
