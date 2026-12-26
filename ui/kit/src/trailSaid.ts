// Say only what was confirmed (Trail, Labs; docs/design/trail.md "Say only what was confirmed"). Canvas, Creative and Builder each
// show where shared work went: the talk about a frame in Creative, the boards a session was put on in Canvas, the app made in
// Builder. Every such line is one of three things: what this app did or made itself ("Sketch sent for review"), what the other app
// confirmed just now ("Review started in Creative", "3 of 5 cards done"), or what this app only remembers, which it never shows as
// if it were current. When the other app gave no usable answer (not there, older, its lab off, late), the line says so plainly.
//
// These are the shared words for the lines that speak of another app's state, so the same situation reads the same in all three
// apps: each app imports them from here rather than keeping its own copy. Pure, no host.
import { TRAIL_APP_NAME, type TrailApp } from "./trailModel";

/** The other app gave no usable answer now, so this app cannot say what became of the work there: "Creative review not confirmed". */
export const trailNotConfirmed = (app: TrailApp, what: string): string => `${TRAIL_APP_NAME[app]} ${what} not confirmed`;

/** The talk about a frame's differences is a review session in Creative, and Creative did not confirm it now. */
export const TRAIL_REVIEW_NOT_CONFIRMED = trailNotConfirmed("creative", "review");
/** Creative confirmed that the review started, with no cards it can count. */
export const TRAIL_REVIEW_STARTED = "Review started in Creative";
/** A board Canvas named earlier that Canvas did not confirm now. */
export const TRAIL_BOARD_NOT_CONFIRMED = trailNotConfirmed("canvas", "board");

/**
 * How a review's cards are going, as Creative counted them: "3 of 5 cards done", "All 5 cards done", "1 of 1 card done", or, after a
 * " · " in a line, "all 5 cards done". Empty when there are no cards to count.
 */
export function trailCardsDone(cards: number, done: number, after = false): string {
  if (!(cards > 0)) return "";
  if (cards >= 2 && done >= cards) return `${after ? "all" : "All"} ${cards} cards done`;
  return `${Math.min(done, cards)} of ${cards} ${cards === 1 ? "card" : "cards"} done`;
}

/** The line for a review Creative confirmed: "Review started in Creative · 3 of 5 cards done", or without counts when it has none. */
export function trailReviewGoing(cards?: number, done?: number): string {
  const counted = cards !== undefined && done !== undefined ? trailCardsDone(cards, done, true) : "";
  return counted ? `${TRAIL_REVIEW_STARTED} · ${counted}` : TRAIL_REVIEW_STARTED;
}

// ------------------------------------------------------------------ one look (docs/design/trail.md "One look")

/** The talk over a frame's differences, as Canvas's and Builder's panels name its row. */
export const TRAIL_TALK_NAME = "Talk about the differences";
/** Its action, read out and in its tooltip, in both panels (on screen it says "Open", as every other row's). */
export const TRAIL_TALK_OPEN = "Open the talk about the differences in Creative";

// ------------------------------------------------------------------ live across apps (docs/design/trail.md "Live across apps")

/** A count another app confirmed: a whole number of 1 or more, else null (no count is never "nobody"). */
const liveCount = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : null);

/** How many are there, in two words: "3 here", "1 here". Empty for no count. */
export function trailLiveShort(n: unknown): string {
  const c = liveCount(n);
  return c === null ? "" : `${c} here`;
}

/**
 * People are in the other app's place right now, as that app counted them: "Live in Creative · 3 here", "Live in Creative · 1 here".
 * Empty for no count, 0, or anything but a whole number: with no one there, or no answer, nothing is said, never "no one is there".
 */
export function trailLiveHere(n: unknown, app: TrailApp = "creative"): string {
  const short = trailLiveShort(n);
  return short ? `Live in ${TRAIL_APP_NAME[app]} · ${short}` : "";
}

// ------------------------------------------------------------------ a place's name in a sentence

/**
 * The names an app gives a place it knows no name for: Builder's "The board" and "The review session" before the place answered,
 * Canvas's "The board" for a shared board with no project or workspace name and "Copy of the board" for a copy of one, its "Review of
 * the sketch" for a review it knows only from the board, Creative's "Session" for a session with no title and "The app" for an app it
 * knows only from the list of sessions, and "Untitled app" for an app that was never named. Each is written to stand alone, as a
 * row's name.
 */
export const TRAIL_PLACE_DEFAULTS: readonly string[] = [
  "The board", "The review session", "The app", "Review of the sketch", "Copy of the board", "Session", "Untitled app",
];

/** Canvas's own words before a copied board's name ("Copy of Launch board"). */
const COPY_OF = "Copy of ";

/**
 * A place's name as it reads in the middle of a sentence (an action read out, "3 notes from …"): a name an app gave a place it knows
 * no name for starts lower-case ("Open the board in Canvas", "Open copy of Launch board in Canvas"); a name a person gave keeps its
 * case ("Open Launch board in Canvas", "Open The Board Room in Canvas"). Only the exact names above, and Canvas's "Copy of " before a
 * copied board's name, are changed.
 */
export function trailPlaceInSentence(name: string): string {
  const n = name.trim();
  const ours = TRAIL_PLACE_DEFAULTS.includes(n) || (n.startsWith(COPY_OF) && n.length > COPY_OF.length);
  return ours ? `${n.charAt(0).toLowerCase()}${n.slice(1)}` : name;
}
