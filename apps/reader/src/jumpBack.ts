// The way back after a jump: a link, a contents entry, a page number, a find result, Home or End takes the person somewhere
// else in the PDF, and "Back to page 12" returns them to the very spot they were reading. The places are kept in the view's
// memory for the open PDF only, the latest first. Pure: useJumpBack.tsx reads and moves the view.

/** Where the person was: the page and, in the page view, the point on it at the pane's top; in the reading view, the paragraph. */
export interface Place { page: number; at?: { page: number; y: number; x?: number }; block?: string }

export interface Stop {
  from: Place;
  /** The page the jump went to, and when. */
  to: number;
  when: number;
  why: Why;
}
/** `find` steps through results: the way back is to where the search began, not to the result before. */
export type Why = "go" | "find";

/** Places kept, the oldest let go first. */
export const STOPS_MAX = 20;
/** A jump this soon after the last one, from where it landed, is still looking for the right page: the first place stays. */
export const LOOKING_MS = 5000;
/** Read this many pages on from where a jump landed, and the person has settled there: the button steps aside. */
export const SETTLED_PAGES = 3;

/** The places after a jump from `from` to page `to`. A jump that stays on the page changes nothing. */
export function jumped(stops: readonly Stop[], from: Place, to: number, why: Why, when: number): readonly Stop[] {
  if (to === from.page) return stops;
  const top = stops[stops.length - 1];
  if (top && top.to === from.page && ((why === "find" && top.why === "find") || when - top.when < LOOKING_MS)) {
    const rest = stops.slice(0, -1);
    // Back on the page it all started from: there is nowhere to go back to.
    return top.from.page === to ? rest : [...rest, { ...top, to, when, why }];
  }
  return [...stops, { from, to, when, why }].slice(-STOPS_MAX);
}

/** The place to offer on screen now: the last jump's, until the person has read on from where it landed, or is back already. */
export function offered(stops: readonly Stop[], page: number): Stop | null {
  const top = stops[stops.length - 1];
  return top && page !== top.from.page && Math.abs(page - top.to) < SETTLED_PAGES ? top : null;
}
