// Where this frame went (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "Where this frame went").
// A frame a Builder app was made from can go to more places than the app: its sketch may have been reviewed in Creative before it
// was built (sketchReview.ts), its differences talked over there (talkAgain.ts, talkGoing.ts), and the board keeps the sketch as
// drawn (sketchKept.ts). Each was reached its own way. This is the pure part of one quiet panel that lists them all, opened from
// the frame's "Made in Builder · Tally" mark (FrameWhereMark.tsx, MadeMark.tsx):
//
// - One row per place, always in this order: the app, the review of the sketch, the talk, the saved sketch. Each is the place's
//   app (Builder, Creative, or this board), its name in words, its state in a short phrase, and at most one action: "Open" or
//   "Compare" on screen, its whole name read out (One look: the talk's Open is named as Builder names it, from the kit).
// - Rows only for places this device knows: no empty rows. The app is always there (the frame says it was made); its Open only
//   where this device knows the app's project, as the mark today. A talk Creative says was never started is no place.
// - The mark becomes the panel's way in only when the frame went somewhere besides the app (a review or a talk known here). The
//   saved sketch is listed in the panel but is not a place the frame went: it is the board's own, already said by the "Keeps 4
//   of 6 sketched parts" line beside the mark, so it alone never turns the mark into a panel. Otherwise the mark is exactly as
//   it was: it opens the app, or it is words.
//
// Say only what was confirmed (docs/design/trail.md): each state says where it comes from. The app's "Made from this frame" is
// what Builder told this board when it made the app (the frame's own mark); "Sketch sent for review" is what this device did, or what
// the board says when the frame carries the review's key (The review travels with the board, sketchReview.ts), never Creative's word; the
// talk's state is Creative's answer for this opening only, in the kit's shared words (trailSaid.ts), and "Creative review not
// confirmed" while there is none; the saved sketch is the board's own. A talk known only from the key the frame carries on the board
// (The talk travels with the board) is listed the same way: the key says which talk, never how it is going.
//
// Live across apps (docs/design/trail.md "Live across apps"): when Creative confirms people are in the talk's session right now, the
// talk's row carries the count (`live`), drawn as "Live in Creative · 3 here", and the mark's name says it too. No count, no word.
// Live in the review too: the review of the sketch carries its own count the same way (`reviewLive`, asked by the sketch's key). Each
// row says its own; the mark has room for one, so it says the talk's when the talk has people in it, else the review's (`liveOf`).
//
// Words only: the app's name, the review's name as it was offered, counts. No people, ids or votes.
import type { WorkTalk } from "@mini/sdk";
import { TRAIL_TALK_NAME, TRAIL_TALK_OPEN, trailCardsDone, trailLiveHere, trailPlaceInSentence, type TrailApp } from "@mini/kit";
import { TALKED_LINE } from "./talkAgain";
import { TALK_UNCONFIRMED } from "./talkGoing";

/** The made mark's words (MadeMark.tsx). */
export const madeWords = (app: string): string => `Made in Builder · ${app}`;
/** The panel's name. */
export const WHERE_TITLE = "Where this frame went";
/** The review's name when it was kept without one (sent before names were kept). */
export const REVIEW_NAME = "Review of the sketch";
export const REVIEW_STATE = "Sketch sent for review";
export const TALK_NAME = TRAIL_TALK_NAME;
export const TALK_STATE = TALK_UNCONFIRMED;
export const KEPT_NAME = "The saved sketch";
export const APP_STATE = "Made from this frame";

export type WherePlace = "app" | "review" | "talk" | "kept";
export type WhereAct = "open-app" | "open-review" | "open-talk" | "compare";

/** One row: the place, its app's mark, its name and state in words, and its one action (null: words only). */
export interface WhereRow {
  place: WherePlace;
  app: TrailApp;
  name: string;
  state: string;
  action: { act: WhereAct; label: string; title: string } | null;
  /** The review and the talk: how many people Creative says are in that session right now, when 1 or more. */
  live?: number;
}

/** What this device knows of one frame. */
export interface FrameWhereInput {
  /** The app's own name ("Tally"). */
  app: string;
  /** The app's project, when this device's book knows it: the only way to open the app. */
  project?: string;
  /**
   * The frame's sketch was sent for review: from this device, or by anyone, when the frame carries the sketch's key on the board
   * (sketchReview.ts `reviewHere`). `title` is the name it was offered under, kept only by the device that sent it, and `key` the
   * sketch's key it went with (asked by, for the review's live count; never shown).
   */
  review?: { title?: string; key?: string } | null;
  /** The frame has a talk known here: talked over from this device, or carrying a talk's key on the board (talkAgain.ts `talkHere`). */
  talked?: boolean;
  /** What Creative said about the talk when the panel opened; null or absent while waiting or with no answer. */
  going?: WorkTalk | null;
  /** The kept line's words, when the frame keeps its sketch and no longer shows exactly it. */
  kept?: string | null;
  /** How many people Creative says are in the talk's session right now (Live across apps); null or absent: nothing is said. */
  live?: number | null;
  /** How many people Creative says are in the review of the sketch right now (Live in the review too); null or absent: nothing. */
  reviewLive?: number | null;
}

/** A count worth saying: a whole number of 1 or more, else null. */
const liveCount = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : null);

/** The talk's state in words: use only the progress or start Creative confirmed. */
export function talkState(going: WorkTalk | null | undefined): string {
  if (going?.state !== "started") return TALK_STATE;
  return (going.cards !== undefined && going.done !== undefined && trailCardsDone(going.cards, going.done)) || TALKED_LINE;
}

/** The rows, in their one order, for the places this device knows. */
export function frameWhere(i: FrameWhereInput): WhereRow[] {
  const rows: WhereRow[] = [{
    place: "app", app: "builder", name: i.app, state: APP_STATE,
    action: i.project ? { act: "open-app", label: "Open", title: `Open ${trailPlaceInSentence(i.app)} in Builder` } : null,
  }];
  if (i.review) {
    const name = i.review.title?.trim() || REVIEW_NAME;
    const live = liveCount(i.reviewLive);
    rows.push({
      place: "review", app: "creative", name, state: REVIEW_STATE, action: { act: "open-review", label: "Open", title: "Open the review in Creative" },
      ...(live ? { live } : {}),
    });
  }
  // Creative says no session was started for the talk: it went nowhere.
  if (i.talked && i.going?.state !== "none") {
    const live = liveCount(i.live);
    rows.push({
      place: "talk", app: "creative", name: TALK_NAME, state: talkState(i.going), action: { act: "open-talk", label: "Open", title: TRAIL_TALK_OPEN },
      ...(live ? { live } : {}),
    });
  }
  if (i.kept) rows.push({ place: "kept", app: "canvas", name: KEPT_NAME, state: i.kept, action: { act: "compare", label: "Compare", title: "Compare the saved sketch with this frame" } });
  return rows;
}

/** Whether the mark opens the panel: only when the frame went somewhere besides the app (a review or a talk known here). */
export const whereOpens = (i: Pick<FrameWhereInput, "review" | "talked">): boolean => !!i.review || !!i.talked;

/** Whether the talk is live: its count, only for a frame whose talk is a place (known here, not "never started"). */
export function talkLiveOf(i: Pick<FrameWhereInput, "talked" | "going" | "live">): number | null {
  return i.talked && i.going?.state !== "none" ? liveCount(i.live) : null;
}

/** Whether the review of the sketch is live: its count, only for a frame whose review is known here. */
export const reviewLiveOf = (i: Pick<FrameWhereInput, "review" | "reviewLive">): number | null => (i.review ? liveCount(i.reviewLive) : null);

/**
 * The one count the mark shows: the talk's when people are in it (the newer conversation, about the frame as it is now), else the
 * review's. Never two dots on one mark; the panel's rows each say their own.
 */
export function liveOf(i: Pick<FrameWhereInput, "talked" | "going" | "live" | "review" | "reviewLive">): number | null {
  return talkLiveOf(i) ?? reviewLiveOf(i);
}

/**
 * What the mark's button is called when it opens the panel: its words, then whether people are in the talk now, then what pressing
 * it does: "Made in Builder · Tally, Live in Creative · 3 here, see where this frame went".
 */
export const whereLabel = (app: string, live?: number | null): string => {
  const now = trailLiveHere(live);
  return `${madeWords(app)}${now ? `, ${now}` : ""}, see where this frame went`;
};
