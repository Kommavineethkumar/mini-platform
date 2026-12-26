// Talk over the differences (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "Talk over the
// differences"). A frame a Builder app was made from keeps its parts as drawn (sketchKept.ts), and "Saved sketch and current frame" lists
// how the app differs. "Talk it over" in that list starts a Creative review session about the frame, the way "Start a session
// about this" does (`toCreative`, with the frame's parts now as `screen`), with first cards seeded from the differences: one per
// difference, in plain words, each tied to its part so it shows the part's chip in the session, at most 12.
//
// - Not in this frame now: "Not in this frame now: the field “Due date”", about the sketched part.
// - Other words: "Sketch said “Log in”, this frame says “Sign in”", about the frame's part.
// - Only in this frame: "Only in this frame: the button “Export”", about the frame's part.
//
// The cards travel as one optional, versioned field of the hand-off, `seeded: { v: 1, cards: [{ text, part? }] }`. An older
// Creative ignores it and starts an empty review with the sketch, as before. Words only: no names, ids or votes.
//
// Pure, no DOM.
import type { WorkCompareRow, WorkScreen } from "@mini/sdk";
import { toCreative, type CanvasBack, type Outline, type SentToCreative } from "./handoff";
import type { TalkMark } from "./talkAgain";

/** At most this many cards are seeded; the rest of the differences stay in the list on the board. */
export const TALK_LIMITS = { cards: 12 } as const;
export const TALK_V = 1;

type WorkScreenKind = WorkScreen[number]["k"];
/** A part a card is about: its kind and its words, as Creative's card keeps it (`about`). */
export interface TalkPart { k: WorkScreenKind; t: string }
/** One seeded card: its words, and the part it is about. */
export interface TalkCard { text: string; part: TalkPart }
/** The hand-off's field. */
export interface SeededCards { v: typeof TALK_V; cards: TalkCard[] }

/** The action's words in the list. */
export const TALK_LABEL = "Talk it over";

const KIND: Readonly<Record<WorkScreenKind, string>> = { heading: "heading", button: "button", field: "field" };
const kind = (k: WorkScreenKind): string => KIND[k];

/** The card for one difference, or null for a part that is the same in both. */
export function talkCard(r: WorkCompareRow): TalkCard | null {
  if (r.state === "missing") return { text: `Not in this frame now: the ${kind(r.k)} “${r.sketch}”`, part: { k: r.k, t: r.sketch } };
  if (r.state === "renamed") return { text: `Sketch said “${r.sketch}”, this frame says “${r.app}”`, part: { k: r.k, t: r.app } };
  if (r.state === "added") return { text: `Only in this frame: the ${kind(r.k)} “${r.app}”`, part: { k: r.k, t: r.app } };
  return null;
}

/** The cards for a comparison's differences, in its order (the sketch's parts, then what only the app has), at most 12. */
export function talkCards(rows: readonly WorkCompareRow[]): TalkCard[] {
  const out: TalkCard[] = [];
  for (const r of rows) {
    if (out.length >= TALK_LIMITS.cards) break;
    const c = talkCard(r);
    if (c) out.push(c);
  }
  return out;
}

export type SentToTalk = { handoff: SentToCreative["handoff"] & { seeded?: SeededCards; talk?: TalkMark } };

/**
 * Start a review session about the frame with the differences as its first cards: `toCreative` as for a frame drawn as a screen
 * (kind review, no plain cards, the frame's parts now as `screen` when they read as one), plus `seeded`. Never a sketch key: the app
 * is already made, so there is no later app for this review to follow into. `talk` (talkAgain.ts) names the frame's talk, so
 * Creative can pick it up again rather than start another.
 */
export function toCreativeTalk(o: Outline, id: string, at: number, back: CanvasBack | null, screen: WorkScreen | null, cards: readonly TalkCard[], talk?: TalkMark | null): SentToTalk {
  const h = toCreative(o, id, at, null, screen).handoff;
  const seeded = cards.slice(0, TALK_LIMITS.cards).map((c) => ({ text: c.text, part: { k: c.part.k, t: c.part.t } }));
  return {
    handoff: {
      ...h, kind: "review", cards: [],
      ...(seeded.length ? { seeded: { v: TALK_V, cards: seeded } } : {}),
      ...(talk ? { talk: { v: talk.v, key: talk.key, ...(talk.add ? { add: [...talk.add] } : {}) } } : {}),
      ...(back ? { back } : {}),
    },
  };
}
