// A project laid out on a board (Labs: Projects, core setting `labs.projects`; docs/design/projects.md, "On a board"). Mini's window and
// Canvas say four things to each other, and both read them here. Pure.
//
// - The person presses "Lay out on a board": the window hands one Canvas view the project's name, what it is for and the things in it, and
//   Canvas answers with the board it made (`BOARD_LAY`).
// - While that board is the one open in a Canvas view, the window tells that view what is in that one project (`BOARD_TOLD`), and `{}` as
//   soon as it isn't, or someone else may be looking, or the lab is off.
// - The person asks for it in Canvas ("Lay out pages…"): Canvas asks the window (`BOARD_ASK`), which does what its own press does and
//   answers whether it did (`BOARD_ASKED`).
// - The person makes a board in Canvas: it says which one (`BOARD_MADE`), so a window that is in a project can put it there.
//
// Never in any of them: the project's environment, another project, a private or hidden row, or what the team was given.
import { plainName } from "./projectNames";

/** The window asks one Canvas view: `BoardLay`. The answer is `{board}`. */
export const BOARD_LAY = "project.board.lay";
/** The window tells a Canvas view what is in the project whose board it has open: `BoardWord`, or `{}` for nothing. */
export const BOARD_TOLD = "labs.project.board";
/** A Canvas view says which board the person just made in it: `{board}`. */
export const BOARD_MADE = "project.board.made";
/** Canvas asks the window, on the person's press there, to lay out a project as above: `{name?}`, and without a name the one Mini is in. */
export const BOARD_ASK = "project.board.ask";
/** The window's answer to that view, as a command: `{ok}`. Whether there is such a project, and what it is called, is not said. */
export const BOARD_ASKED = "labs.project.board.asked";
export const BOARD_MAX = { things: 300, name: 60, title: 120, about: 600, id: 2048, url: 2048 } as const;

export type BoardThingKind = "tab" | "task" | "session" | "chat" | "item";
/** One thing of a project, as Canvas may put it on a board. */
export interface BoardThing {
  app: string;
  /** What the app is called, which names its frame. */
  appName: string;
  kind: BoardThingKind;
  /** The app's own id for it. Canvas writes it on a card only as the way back to a note, a task, a file, a chat or a PDF. */
  id: string;
  title: string;
  /** A page's address, already without sign-in details. */
  url?: string;
}
export interface BoardLay { name: string; about?: string; things: BoardThing[] }
export interface BoardWord { board: string; name: string; things: BoardThing[] }

const OWN = /^canvas\.copy\.[a-z0-9-]{1,52}$/;
/** A board of the person's own, on this device: never a shared one, and never a chat's. */
export const isOwnBoardId = (v: unknown): v is string => typeof v === "string" && OWN.test(v);

const KINDS: readonly string[] = ["tab", "task", "session", "chat", "item"];
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const line = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max && !CONTROL.test(v) ? v : null);

function parseThing(v: unknown): BoardThing | null {
  const o = rec(v), app = line(o?.app, 200), id = line(o?.id, BOARD_MAX.id);
  if (!o || !app || !id || !KINDS.includes(o.kind as string)) return null;
  const url = line(o.url, BOARD_MAX.url);
  const page = url && /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
  // A page with no address that opens is no page.
  if (o.kind === "tab" && !page) return null;
  return { app, id, appName: plainName(o.appName, BOARD_MAX.name) || "Other", kind: o.kind as BoardThingKind, title: plainName(o.title, BOARD_MAX.title) || "Untitled", ...(o.kind === "tab" && page ? { url: page } : {}) };
}
/** Things, each once, at most `BOARD_MAX.things`; one that does not read is left out without losing the rest. */
function parseThings(v: unknown): BoardThing[] | null {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>(), out: BoardThing[] = [];
  for (const x of v.slice(0, BOARD_MAX.things)) {
    const t = parseThing(x), key = t && `${t.app}\n${t.id}`;
    if (t && key && !seen.has(key)) { seen.add(key); out.push(t); }
  }
  return out;
}

/** What to lay out, with only the fields above kept; null when there is no name or nothing to lay out. */
export function parseBoardLay(v: unknown): BoardLay | null {
  const o = rec(v), name = plainName(o?.name, BOARD_MAX.name), things = parseThings(o?.things);
  if (!o || !name || !things?.length) return null;
  const about = plainName(o.about, BOARD_MAX.about);
  return { name, ...(about ? { about } : {}), things };
}
/** What is in the project of the open board; null for `{}` and for anything that does not read. */
export function parseBoardWord(v: unknown): BoardWord | null {
  const o = rec(v), name = plainName(o?.name, BOARD_MAX.name), things = parseThings(o?.things);
  return o && isOwnBoardId(o.board) && name && things ? { board: o.board, name, things } : null;
}
/** The board in Canvas's answer to `BOARD_LAY`, or in its `BOARD_MADE`; null for a shared board, a chat's or anything else. */
export function parseBoardId(v: unknown): string | null {
  const board = rec(v)?.board;
  return isOwnBoardId(board) ? board : null;
}
