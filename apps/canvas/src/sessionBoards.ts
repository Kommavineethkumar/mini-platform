// The board knows the session (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "Where this session
// is"). A Creative session put on a board ("Put on a board") is kept here, in Trail's book, against the shapes it put down, with
// the session's way back as the arrival's last stop; New cards from the session keeps beside it which of the session's cards the
// arrival has (`mini.canvas.sessioncards.v1`, sessionInStep.ts). Creative, which never learns where a session was put, asks over
// `work.feedback.canvas` 1.7 (`boards`, @mini/sdk workFeedback.ts) with only the session's id, as Canvas already keeps it. Canvas
// answers, for each board on this device that shows that session (the newest arrival of it on each, at most 8):
//
// - the board's name in words: the workspace's or project's name for its shared board, "Copy of the board" for a copy;
// - `older`, when it can tell: true when the session now has a card that arrival does not, by the card ids kept with it and the
//   session's cards as Creative gives them now (`work.cards.creative`, the same ask and the same comparison New cards from the
//   session makes on the board); left out for an arrival kept before card ids were, or when Creative's cards do not come in time;
// - the board's way back, a Canvas link to the arrival's frames (a copy's name with it), which Creative reads again by its own rule.
//
// Only boards Creative can open from here: the shared board of the current workspace or project, and the copies on this device
// in the same workspace. A board open here whose arrival is gone (undone, deleted) does not show the session and is left out; a
// board not open here is taken as still showing it, as Feedback comes home does. Nothing else leaves: no card words, names, ids of
// people or votes, and nothing is kept.
import type { TrailEntry } from "@mini/kit";
import type { WorkBoardShown, WorkCards, WorkCardsSource } from "@mini/sdk";
import { collabScopeKey, type CollabScope } from "@mini/types";
import { copyTitle, COPY_PREFIX } from "./duplicate";
import { LINK_MAX_TARGETS, LINK_RULES } from "./links";
import type { SessionCardsRecord } from "./sessionInStep";
import { checkBack } from "./trail";

/** At most this many boards are answered, the newest first. */
export const SESSION_BOARDS_MAX = 8;
/** The name a copy of a board goes by: Canvas keeps no other name for one. */
export const COPY_NAME = copyTitle(undefined);

/** Where the board of a Trail book key is: the scope and the copy's name ("" for the shared board). */
const boardOfKey = (key: string): string | null => { const i = key.lastIndexOf("#"); return i > 0 ? key.slice(0, i) : null; };

/** The boards Creative can open from here: the current scope's shared board, and this workspace's copies on this device. */
export interface BoardsHere {
  /** The shared board's key in Trail's book (`<scope>|`). */
  shared: string;
  /** The shared board's name: the project's, else the workspace's. */
  name: string;
  /** What a copy board's key starts with in Trail's book (`<personal scope>|canvas.copy.`). */
  copies: string;
}

/** The boards here, from the current scope. */
export function boardsHere(scope: Pick<CollabScope, "key" | "workspaceId" | "label">): BoardsHere {
  const name = (scope.label.project || scope.label.workspace || "").replace(/\s+/g, " ").trim() || "The board";
  return { shared: `${scope.key}|`, name, copies: `${collabScopeKey("personal", { workspaceId: scope.workspaceId })}|${COPY_PREFIX}` };
}

export interface SessionBoardsInput {
  book: readonly TrailEntry[];
  records: readonly SessionCardsRecord[];
  session: string;
  here: BoardsHere;
  /** Whether a shape is on a board, for the board open here; undefined for any other board (nothing known to be gone). */
  has: (board: string) => ((id: string) => boolean) | undefined;
  /** The session's cards now, as Creative gave them; null when they did not come. */
  cards: WorkCards | null;
}

/** The newest arrival of `session` on each board Creative can open from here, newest first, at most SESSION_BOARDS_MAX. */
export function sessionArrivalsOn(book: readonly TrailEntry[], session: string, here: BoardsHere): { board: string; entry: TrailEntry }[] {
  const out: { board: string; entry: TrailEntry }[] = [];
  const seen = new Set<string>();
  for (let i = book.length - 1; i >= 0 && out.length < SESSION_BOARDS_MAX; i--) {
    const e = book[i];
    const last = e?.trail.at(-1);
    const board = e ? boardOfKey(e.key) : null;
    if (!e || !board || !e.ids?.length || last?.from !== "creative" || last.back?.session !== session || seen.has(board)) continue;
    if (board !== here.shared && !board.startsWith(here.copies)) continue;
    seen.add(board);
    out.push({ board, entry: e });
  }
  return out;
}

/** Is a card in the session now that the arrival does not have? Null when it cannot tell. */
function isOlder(record: SessionCardsRecord | undefined, cards: WorkCards | null): boolean | null {
  if (!record || !cards) return null;
  const has = new Set(record.cards);
  return cards.lanes.some((l) => l.cards.some((c) => !has.has(c.id)));
}

/** The boards that show `session`, as `boards` answers them: name, `older` when known, and the way back. */
export function sessionBoards(input: SessionBoardsInput): WorkBoardShown[] {
  const out: WorkBoardShown[] = [];
  for (const { board, entry } of sessionArrivalsOn(input.book, input.session, input.here)) {
    const on = input.has(board);
    const ids = (entry.ids ?? []).filter((id) => !on || on(id));
    // Open here and nothing of the arrival left: the board no longer shows the session.
    if (!ids.length) continue;
    const copy = board === input.here.shared ? null : board.slice(board.indexOf("|") + 1);
    const go = ids.slice(0, LINK_MAX_TARGETS).join(",");
    const back = LINK_RULES.go.test(go) ? checkBack("canvas", { go, ...(copy ? { board: copy } : {}) }) : undefined;
    if (!back) continue;
    const older = isOlder(input.records.find((r) => r.key === entry.key), input.cards);
    out.push({ name: copy ? COPY_NAME : input.here.name, ...(older === null ? {} : { older }), back });
  }
  return out;
}

/** What `readSessionBoards` reads at the moment it is asked. */
export interface SessionBoardsPane {
  scope: () => Pick<CollabScope, "key" | "workspaceId" | "label"> | null;
  book: () => Promise<readonly TrailEntry[]>;
  records: () => Promise<readonly SessionCardsRecord[]>;
  /** The board open here (its key in Trail's book) and whether a shape is on it; null when no board is open. */
  open: () => { board: string; has: (id: string) => boolean } | null;
  /** Ask Creative for the session's cards now; null on a host without links. */
  cards: WorkCardsSource | null;
  now?: () => number;
}

/**
 * Answer `boards` for `session`: the boards this device knows show it, asked of Creative for its cards only when some arrival
 * kept card ids, and only until `until` (ms); a late answer leaves `older` out rather than holding the reply. Null when nothing
 * can be read (no scope, the book unreadable).
 */
export async function readSessionBoards(session: string, pane: SessionBoardsPane, until: number): Promise<WorkBoardShown[] | null> {
  const scope = pane.scope();
  if (!scope) return null;
  const here = boardsHere(scope);
  let book: readonly TrailEntry[], records: readonly SessionCardsRecord[];
  try { [book, records] = await Promise.all([pane.book(), pane.records()]); } catch { return null; }
  const arrivals = sessionArrivalsOn(book, session, here);
  if (!arrivals.length) return [];
  const open = pane.open();
  const has = (board: string) => (open && open.board === board ? open.has : undefined);
  let cards: WorkCards | null = null;
  const newest = arrivals[0]?.entry.trail.at(-1)?.back;
  if (pane.cards && newest && arrivals.some((a) => records.some((r) => r.key === a.entry.key))) {
    const left = until - (pane.now ?? Date.now)() - 100;
    if (left > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), left); });
      cards = await Promise.race([pane.cards.ask({ ...newest }).catch(() => null), late]);
      clearTimeout(timer);
    }
  }
  return sessionBoards({ book, records, session, here, has, cards });
}
