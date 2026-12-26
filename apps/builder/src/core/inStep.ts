// Keeping the board and session in step (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Keeping the board and session in
// step"). An app put on a board ("Send to… › Put on a board") or sent for feedback ("Get feedback in a session") keeps changing
// here, while the board and the review session still show it as it was sent. Builder keeps what it last sent of each app to each
// place (its name and the words of its headings, buttons and fields, on this device) and, when the app now differs, offers one
// quiet line: "Sent an older version to the board and the review session" with Update. Update asks Canvas over
// `work.feedback.canvas` to bring the board up to date in place, and Creative over `work.feedback.creative` to tell the newest
// review session what changed (`update`, @mini/sdk workFeedback.ts 1.2), each only where the app was sent and is behind.
//
// A sketch of the screen (1.4): a board is also behind when only the page order (or a part's kind) changed, since the sketch
// shows the parts in that order; that is counted only for a board whose Canvas says it takes the page order (`screen`), so an
// older Canvas, which draws stickies by kind, is not offered an Update that would change nothing.
//
// Say only what was confirmed (docs/design/trail.md): Builder knows what it sent, not what the board or the session shows now, so
// the line says Builder's own act ("Sent an older version to the board", the words of Where this app is's rows), never "The board
// shows an older version". What the other app holds is said only from its answer to an Update just now ("Board updated: 3 new",
// "The review session already has this version"); when Update gets no answer, the line says so in the kit's shared words ("Canvas
// board not confirmed", "Creative review not confirmed") and keeps its one Update.
//
// Every step has its moment (docs/design/trail.md "The story so far"): each book's entry also keeps when this device sent the app
// there (`sentAt`) and when an Update there was confirmed (`updatedAt`, the newest 3), times only, so "How it got here" can date
// "Put on Launch board" and show each confirmed Update as a step of its own. An Update that got no answer, or was refused, keeps
// nothing: only the other app's own "updated" is a fact worth keeping. A send to the place again starts its times over.
//
// Pure: the books of what was sent, the outline the app would send now, and the words of the line.
import { TRAIL_BOARD_NOT_CONFIRMED, TRAIL_REVIEW_NOT_CONFIRMED } from "@mini/kit";
import { fitWorkOutline, parseWorkOutline, readWorkScreen, sameWorkOutline, type WorkBoardUpdate, type WorkOutline, type WorkScreen, type WorkScreenPart } from "@mini/sdk";
import { canvasOutline, type AppSummary } from "./handoff";

/** Where this device keeps what was last put on a board, per app (project). */
export const BOARDS_KEY = "mini.builder.boards.v1";
/** Where this device keeps what a review session was last sent or told, per app (project), in the same shape. */
export const SESSIONS_KEY = "mini.builder.sessions.v1";
/** The places an app can be sent to and brought up to date in. */
export type InStepTo = "canvas" | "creative";
export const IN_STEP_TO: readonly InStepTo[] = ["canvas", "creative"];
/**
 * At most this many apps are remembered per place, the newest; each outline is small (the link's own limits). Per app, at most
 * `updates` confirmed Updates are kept, the newest.
 */
export const BOARDS_LIMITS = { projects: 20, updates: 3 } as const;
/** How long "Board updated: …" stays. */
export const BOARD_UPDATED_MS = 5000;

/**
 * What was last sent to a place, per app: the outline, and for a board the parts in page order when they went along; and, for the
 * story so far, when this device sent it there (`sentAt`) and when Updates there were confirmed since (`updatedAt`, oldest first).
 */
export type BoardsBook = { project: string; outline: WorkOutline; screen?: WorkScreen; sentAt?: number; updatedAt?: number[] }[];
type BookEntry = BoardsBook[number];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
/** A time as the book keeps it: unix milliseconds, a whole number, not negative. */
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);

/**
 * The confirmed Updates' times as stored, read strictly: an array of times, none before the send they updated; anything else (not
 * an array, a time off the rules) is no times at all. Oldest first, the newest `BOARDS_LIMITS.updates`.
 */
function readUpdated(v: unknown, sentAt: number | undefined): number[] | undefined {
  if (!Array.isArray(v) || v.length > BOARDS_LIMITS.updates * 4) return undefined;
  const out: number[] = [];
  for (const x of v) {
    const t = time(x);
    if (t === undefined) return undefined;
    if (sentAt === undefined || t >= sentAt) out.push(t);
  }
  out.sort((a, b) => a - b);
  return out.length ? out.slice(-BOARDS_LIMITS.updates) : undefined;
}
const timesOf = (sentAt: number | undefined, updatedAt: number[] | undefined) => ({
  ...(sentAt === undefined ? {} : { sentAt }), ...(updatedAt?.length ? { updatedAt } : {}),
});

/** What the app would put on a board now, cut to fit the link the way the update goes. */
export const outlineNow = (a: Pick<AppSummary, "name" | "parts">): WorkOutline => fitWorkOutline(canvasOutline(a));

/** The book as stored (`{ v: 1, projects }`): well-formed entries only, each app once (the last kept), the newest last. */
export function readBoards(stored: unknown): BoardsBook {
  const o = stored as { v?: unknown; projects?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== 1 || !Array.isArray(o.projects)) return [];
  const by = new Map<string, Omit<BookEntry, "project">>();
  for (const e of o.projects) {
    const x = e as { project?: unknown; outline?: unknown; screen?: unknown; sentAt?: unknown; updatedAt?: unknown } | null;
    if (!x || typeof x.project !== "string" || !PROJECT.test(x.project)) continue;
    const outline = parseWorkOutline(x.outline);
    if (!outline) continue;
    const screen = x.screen === undefined ? null : readWorkScreen(x.screen);
    // The times are extra: an entry without them (an older book) or with times off the rules is still what was sent, untimed.
    const sentAt = time(x.sentAt);
    by.delete(x.project);
    by.set(x.project, { outline, ...(screen ? { screen } : {}), ...timesOf(sentAt, readUpdated(x.updatedAt, sentAt)) });
  }
  return [...by].map(([project, v]) => ({ project, ...v })).slice(-BOARDS_LIMITS.projects);
}

/**
 * The book with `outline` (and, for a board drawn as a sketch, `screen`, the parts in page order) as what is in the place for
 * `project` now, sent `at` (untimed when left out); that app becomes the newest. A new send starts the place's times over: the Updates
 * kept before were of what was sent then.
 */
export function keepSent(book: BoardsBook, project: string, outline: WorkOutline, screen?: readonly WorkScreenPart[] | null, at?: number): BoardsBook {
  if (!PROJECT.test(project)) return book;
  const parts = screen?.length ? readWorkScreen(screen) : null;
  return [...book.filter((e) => e.project !== project), { project, outline: fitWorkOutline(outline), ...(parts ? { screen: parts } : {}), ...timesOf(time(at), undefined) }]
    .slice(-BOARDS_LIMITS.projects);
}

/**
 * The book after the place confirmed an Update for `project` `at` (no time kept when left out): what it holds now, as `keepSent`, keeping
 * when it was sent and adding this Update's time to the newest `BOARDS_LIMITS.updates`. Call it only on the place's own "updated":
 * an Update with no answer, or refused, is not kept.
 */
export function keepUpdated(book: BoardsBook, project: string, outline: WorkOutline, screen?: readonly WorkScreenPart[] | null, at?: number): BoardsBook {
  if (!PROJECT.test(project)) return book;
  const was = book.find((e) => e.project === project);
  const t = time(at);
  const updatedAt = t === undefined ? was?.updatedAt : readUpdated([...(was?.updatedAt ?? []), t], was?.sentAt);
  const parts = screen?.length ? readWorkScreen(screen) : null;
  return [...book.filter((e) => e.project !== project), { project, outline: fitWorkOutline(outline), ...(parts ? { screen: parts } : {}), ...timesOf(was?.sentAt, updatedAt) }]
    .slice(-BOARDS_LIMITS.projects);
}

export const storedBoards = (book: BoardsBook) => ({ v: 1 as const, projects: book });
export const sentFor = (book: BoardsBook, project: string | null | undefined): WorkOutline | null =>
  (project ? book.find((e) => e.project === project)?.outline ?? null : null);

/** When this device sent the app to the place, and the confirmed Updates there since (oldest first): the story so far's times. */
export interface SentTimes { sentAt?: number; updatedAt?: readonly number[] }
export const sentTimesFor = (book: BoardsBook, project: string | null | undefined): SentTimes | null => {
  const e = project ? book.find((x) => x.project === project) : undefined;
  return e ? timesOf(e.sentAt, e.updatedAt) : null;
};

/** True when the app was put on a board and what it would show now differs from what was sent. */
export const boardBehind = (sent: WorkOutline | null, now: WorkOutline | null): boolean => !!sent && !!now && !sameWorkOutline(sent, now);

/** The parts in page order last sent to a board for `project`, when they went along. */
export const sentScreenFor = (book: BoardsBook, project: string | null | undefined): WorkScreen | null =>
  (project ? book.find((e) => e.project === project)?.screen ?? null : null);
/**
 * True when a board was sent the parts in page order and the app's now differ (an order, a kind or words). Counted only for a
 * board whose Canvas takes the page order: on any other, what a board shows is the outline.
 */
export const screenBehind = (sent: readonly WorkScreenPart[] | null | undefined, now: readonly WorkScreenPart[] | null | undefined): boolean => {
  if (!sent?.length || !now?.length) return false;
  const read = readWorkScreen(now);
  return !!read && JSON.stringify(sent) !== JSON.stringify(read);
};

/** What this device sent a place, from its own book: the words of Where this app is's rows (core/whereItIs.ts). */
export const SENT_OLDER = "Sent an older version";
export const SENT_THIS = "Sent this version";
const both = (to: readonly InStepTo[]) => to.includes("canvas") && to.includes("creative");
/** The places, as the line names them. */
const placesWords = (to: readonly InStepTo[]): string =>
  both(to) ? "the board and the review session" : to.includes("creative") ? "the review session" : "the board";
/** The whole sentence (the strip's tooltip): what Builder knows, that the app changed after it last went there. */
export const behindWords = (to: readonly InStepTo[]): string => `This app has changed since it was last sent to ${placesWords(to)}.`;
export const BEHIND_WORDS = behindWords(["canvas"]);
export const SESSION_BEHIND_WORDS = behindWords(["creative"]);
export const BOTH_BEHIND_WORDS = behindWords(["canvas", "creative"]);
/** The same, short, as the strip under the app's name says it (ui/AroundThisApp.tsx): "Sent an older version to the board". */
export const behindShort = (to: readonly InStepTo[]): string => `${SENT_OLDER} to ${placesWords(to)}`;
/** The button: one word on screen; its name says which places it updates. */
export const UPDATE_WORDS = "Update";
/** Update got no answer from Canvas (not open, older, its lab off, late): nothing is known of the board now. The kit's words. */
export const ABSENT_WORDS = TRAIL_BOARD_NOT_CONFIRMED;
export const REFUSED_WORDS = "Canvas couldn't update the board. Open the board there and try again.";
/** Update got no answer from Creative: nothing is known of the review session now. The kit's words. */
export const SESSION_ABSENT_WORDS = TRAIL_REVIEW_NOT_CONFIRMED;
export const SESSION_REFUSED_WORDS = "Creative couldn't tell the review session. Open the session there and try again.";
/** What to do about a place that gave no answer, said as the line's tooltip: the line itself keeps the kit's words. */
export const absentHint = (to: readonly InStepTo[]): string => {
  const apps = both(to) ? "Canvas and Creative" : to.includes("creative") ? "Creative" : "Canvas";
  return `${apps} didn't answer. Open ${both(to) ? "them" : "it"} and press Update again.`;
};
/** The button's name, by the places it updates. */
export const updateLabel = (to: readonly InStepTo[]): string => `Update ${placesWords(to)}`;
const changes = (added: number, gone: number) => [...(added ? [`${added} new`] : []), ...(gone ? [`${gone} not in the app now`] : [])].join(", ");

/** "Board updated: 3 new, 1 not in the app now." */
export function updatedWords(added: number, gone: number): string {
  const said = changes(added, gone);
  return said ? `Board updated: ${said}.` : "Board updated.";
}
/** "Review session told: 2 new." */
export function sessionToldWords(added: number, gone: number): string {
  const said = changes(added, gone);
  // No change, by Creative's own answer just now: the session already has what Builder would tell it.
  return said ? `Review session told: ${said}.` : "The review session already has this version.";
}

/** What one press did, per place it asked: done (with counts), refused, or no answer. */
export type InStepResults = Partial<Record<InStepTo, WorkBoardUpdate>>;

/** Words as a sentence, when something follows them: the kit's "Canvas board not confirmed" carries no full stop of its own. */
export const asSentence = (s: string): string => (/[.…]$/.test(s) ? s : `${s}.`);

/**
 * What the line says after Update, and whether every place it asked is in step now. Both done: "Updated: board 3 new, 1 not in
 * the app now; session told." One place, or a part that did not go: that place's own words, then why the other did not, in
 * plain words: what it answered ("Canvas couldn't update the board. …"), or, with no answer, the kit's "Canvas board not
 * confirmed", with `hint` (the tooltip) saying what to do.
 */
export function inStepSaid(results: InStepResults): { text: string; ok: boolean; hint?: string } {
  const board = results.canvas, session = results.creative;
  const done = (r: WorkBoardUpdate | undefined): r is { state: "updated"; added: number; gone: number } => r?.state === "updated";
  if (done(board) && done(session)) {
    const b = changes(board.added, board.gone);
    const s = session.added || session.gone ? "session told" : "session up to date";
    return { text: `Updated: ${b ? `board ${b}` : "board up to date"}; ${s}.`, ok: true };
  }
  const parts: string[] = [];
  const silent: InStepTo[] = [];
  let ok = true;
  if (board) {
    if (done(board)) parts.push(updatedWords(board.added, board.gone));
    else { ok = false; parts.push(board.state === "refused" ? REFUSED_WORDS : ABSENT_WORDS); if (board.state !== "refused") silent.push("canvas"); }
  }
  if (session) {
    if (done(session)) parts.push(sessionToldWords(session.added, session.gone));
    else { ok = false; parts.push(session.state === "refused" ? SESSION_REFUSED_WORDS : SESSION_ABSENT_WORDS); if (session.state !== "refused") silent.push("creative"); }
  }
  const text = parts.length > 1 ? parts.map(asSentence).join(" ") : parts.join("");
  return { text, ok, ...(silent.length ? { hint: absentHint(silent) } : {}) };
}
