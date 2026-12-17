// Keeping the board and session in step (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Keeping the board and session in
// step"). An app put on a board ("Send to… › Put on a board") or sent for feedback ("Get feedback in a session") keeps changing
// here, while the board and the review session still show it as it was sent. Builder keeps what it last sent of each app to each
// place (its name and the words of its headings, buttons and fields, on this device) and, when the app now differs, offers one
// quiet line: "The board and the review session show an older version." with Update. Update asks Canvas over
// `work.feedback.canvas` to bring the board up to date in place, and Creative over `work.feedback.creative` to tell the newest
// review session what changed (`update`, @mini/sdk workFeedback.ts 1.2), each only where the app was sent and is behind.
//
// Pure: the books of what was sent, the outline the app would send now, and the words of the line.
import { fitWorkOutline, parseWorkOutline, sameWorkOutline, type WorkBoardUpdate, type WorkOutline } from "@mini/sdk";
import { canvasOutline, type AppSummary } from "./handoff";

/** Where this device keeps what was last put on a board, per app (project). */
export const BOARDS_KEY = "mini.builder.boards.v1";
/** Where this device keeps what a review session was last sent or told, per app (project), in the same shape. */
export const SESSIONS_KEY = "mini.builder.sessions.v1";
/** The places an app can be sent to and brought up to date in. */
export type InStepTo = "canvas" | "creative";
export const IN_STEP_TO: readonly InStepTo[] = ["canvas", "creative"];
/** At most this many apps are remembered per place, the newest; each outline is small (the link's own limits). */
export const BOARDS_LIMITS = { projects: 20 } as const;
/** How long "Board updated: …" stays. */
export const BOARD_UPDATED_MS = 5000;

export type BoardsBook = { project: string; outline: WorkOutline }[];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/** What the app would put on a board now, cut to fit the link the way the update goes. */
export const outlineNow = (a: Pick<AppSummary, "name" | "parts">): WorkOutline => fitWorkOutline(canvasOutline(a));

/** The book as stored (`{ v: 1, projects }`): well-formed entries only, each app once (the last kept), the newest last. */
export function readBoards(stored: unknown): BoardsBook {
  const o = stored as { v?: unknown; projects?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== 1 || !Array.isArray(o.projects)) return [];
  const by = new Map<string, WorkOutline>();
  for (const e of o.projects) {
    const x = e as { project?: unknown; outline?: unknown } | null;
    if (!x || typeof x.project !== "string" || !PROJECT.test(x.project)) continue;
    const outline = parseWorkOutline(x.outline);
    if (!outline) continue;
    by.delete(x.project);
    by.set(x.project, outline);
  }
  return [...by].map(([project, outline]) => ({ project, outline })).slice(-BOARDS_LIMITS.projects);
}

/** The book with `outline` as what is on the board for `project` now; that app becomes the newest. */
export function keepSent(book: BoardsBook, project: string, outline: WorkOutline): BoardsBook {
  if (!PROJECT.test(project)) return book;
  return [...book.filter((e) => e.project !== project), { project, outline: fitWorkOutline(outline) }].slice(-BOARDS_LIMITS.projects);
}

export const storedBoards = (book: BoardsBook) => ({ v: 1 as const, projects: book });
export const sentFor = (book: BoardsBook, project: string | null | undefined): WorkOutline | null =>
  (project ? book.find((e) => e.project === project)?.outline ?? null : null);

/** True when the app was put on a board and what it would show now differs from what was sent. */
export const boardBehind = (sent: WorkOutline | null, now: WorkOutline | null): boolean => !!sent && !!now && !sameWorkOutline(sent, now);

export const BEHIND_WORDS = "The board shows an older version.";
export const SESSION_BEHIND_WORDS = "The review session shows an older version.";
export const BOTH_BEHIND_WORDS = "The board and the review session show an older version.";
/** The button: one word on screen; its name says which places it updates. */
export const UPDATE_WORDS = "Update";
export const ABSENT_WORDS = "Canvas isn't open. Open it and try again.";
export const REFUSED_WORDS = "Canvas couldn't update the board. Open the board there and try again.";
export const SESSION_ABSENT_WORDS = "Creative isn't open. Open it and try again.";
export const SESSION_REFUSED_WORDS = "Creative couldn't tell the review session. Open the session there and try again.";

const both = (to: readonly InStepTo[]) => to.includes("canvas") && to.includes("creative");
/** The line, by the places that show an older version. */
export const behindWords = (to: readonly InStepTo[]): string =>
  both(to) ? BOTH_BEHIND_WORDS : to.includes("creative") ? SESSION_BEHIND_WORDS : BEHIND_WORDS;
/** The same, short, as the strip under the app's name says it (ui/AroundThisApp.tsx): "Older version on the board". */
export const behindShort = (to: readonly InStepTo[]): string =>
  both(to) ? "Older version on the board and in the review session" : to.includes("creative") ? "Older version in the review session" : "Older version on the board";
/** The button's name, by the places it updates. */
export const updateLabel = (to: readonly InStepTo[]): string =>
  both(to) ? "Update the board and the review session" : to.includes("creative") ? "Update the review session" : "Update the board";

const changes = (added: number, gone: number) => [...(added ? [`${added} new`] : []), ...(gone ? [`${gone} not in the app now`] : [])].join(", ");

/** "Board updated: 3 new, 1 not in the app now." */
export function updatedWords(added: number, gone: number): string {
  const said = changes(added, gone);
  return said ? `Board updated: ${said}.` : "Board updated.";
}
/** "Review session told: 2 new." */
export function sessionToldWords(added: number, gone: number): string {
  const said = changes(added, gone);
  return said ? `Review session told: ${said}.` : "The review session already shows this version.";
}

/** What one press did, per place it asked: done (with counts), refused, or no answer. */
export type InStepResults = Partial<Record<InStepTo, WorkBoardUpdate>>;

/**
 * What the line says after Update, and whether every place it asked is in step now. Both done: "Updated: board 3 new, 1 not in
 * the app now; session told." One place, or a part that did not go: that place's own words, then why the other did not, in
 * plain words.
 */
export function inStepSaid(results: InStepResults): { text: string; ok: boolean } {
  const board = results.canvas, session = results.creative;
  const done = (r: WorkBoardUpdate | undefined): r is { state: "updated"; added: number; gone: number } => r?.state === "updated";
  if (done(board) && done(session)) {
    const b = changes(board.added, board.gone);
    const s = session.added || session.gone ? "session told" : "session up to date";
    return { text: `Updated: ${b ? `board ${b}` : "board up to date"}; ${s}.`, ok: true };
  }
  const parts: string[] = [];
  let ok = true;
  if (board) {
    if (done(board)) parts.push(updatedWords(board.added, board.gone));
    else { ok = false; parts.push(board.state === "refused" ? REFUSED_WORDS : ABSENT_WORDS); }
  }
  if (session) {
    if (done(session)) parts.push(sessionToldWords(session.added, session.gone));
    else { ok = false; parts.push(session.state === "refused" ? SESSION_REFUSED_WORDS : SESSION_ABSENT_WORDS); }
  }
  return { text: parts.join(" "), ok };
}
