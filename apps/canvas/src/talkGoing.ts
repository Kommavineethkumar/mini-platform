// How the talk is going (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "How the talk is going").
// Pick the talk up again (talkAgain.ts) says "This frame was talked over in Creative." as soon as the hand-off went, even when the
// person closed Creative's start sheet without starting a session, and the board never learned how the talk went. Now, when
// "Saved sketch and current frame" opens for a frame talked over from this device, Canvas asks Creative once, by the talk's key,
// over `work.feedback.creative` (`talk`, @mini/sdk workFeedback.ts 1.6):
//
// - a session was started and is still listed there: the quiet line says what Creative confirmed, "Review started in Creative ·
//   3 of 5 cards done" (or "· all 5 cards done"; with no cards to count, "Review started in Creative"), counts only, and the action
//   stays "Open the talk" or "Add N new differences";
// - none was started for that key (or it is gone): the list shows as before the talk, "Talk it over" and no line, and the same key
//   goes with it, so the session it starts is found next time;
// - no answer (Creative not there, older, its lab off, late): say it was not confirmed; keep the action.
//
// Say only what was confirmed (docs/design/trail.md): the words for Creative's state are the shared ones in the kit (trailSaid.ts),
// the same Builder's "Where this app is" uses for the same talk. Nothing remembered on this device is shown as Creative's answer.
//
// One ask each time the list opens, never on a render and never on a timer; while it waits the line says it is not confirmed yet,
// and the button is never held for it. The answer is words-free counts; nothing about the board goes to Creative but the key.
//
// Live across apps (docs/design/trail.md "Live across apps"): `useTalkLive` asks Creative, by the same key, how many people are in
// the talk's session right now (`talk-live`, work.feedback 1.10). The frame's mark asks it while it is on screen (FrameWhereMark.tsx,
// the kit's `useTrailLive`): a count of 1 or more is "Live in Creative · 3 here"; anything else says nothing.
// Live in the review too: `useReviewLive` asks the same of the review the frame's sketch was sent to, by the sketch's key
// (`review-live`, 1.11), for the review's row and, when the talk has nobody in it, the mark.
import { useEffect, useMemo } from "preact/hooks";
import { TRAIL_REVIEW_NOT_CONFIRMED, trailCardsDone, trailReviewGoing } from "@mini/kit";
import { mini, workFeedbackSource, workTalkLiveHere, type MiniLink, type WorkTalk } from "@mini/sdk";

/** How the talk's cards are going, in words after a " · ": "3 of 5 cards done", "all 5 cards done", "1 of 1 card done". */
export const talkProgressWords = (cards: number, done: number): string => trailCardsDone(cards, done, true);

/** No usable reply cannot confirm whether the earlier offer started a review. */
export const TALK_UNCONFIRMED = TRAIL_REVIEW_NOT_CONFIRMED;

/** The quiet line after a local offer: say a review started, and its progress, only when Creative reports it. */
export function talkedLine(going: WorkTalk | null | undefined): string {
  if (going?.state !== "started") return TALK_UNCONFIRMED;
  return trailReviewGoing(going.cards, going.done);
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** Ask Creative how a talk is going, while the lab is on; undefined when off or on a host without links. */
export function useTalkAsk(on: boolean): ((key: string) => Promise<WorkTalk>) | undefined {
  const source = useMemo(() => { const link = linkApi(); return on && link ? workFeedbackSource(link) : null; }, [on]);
  useEffect(() => () => source?.rest(), [source]);
  return useMemo(() => (source ? (key: string) => source.talk(key) : undefined), [source]);
}

/**
 * Ask Creative how many people are in a talk's session right now, while the lab is on: a count of 1 or more, else null (no one, no
 * answer, an older Creative). Undefined when off or on a host without links. Only the key goes to Creative; only a count comes back.
 */
export function useTalkLive(on: boolean): ((key: string) => Promise<number | null>) | undefined {
  const source = useMemo(() => { const link = linkApi(); return on && link ? workFeedbackSource(link) : null; }, [on]);
  useEffect(() => () => source?.rest(), [source]);
  return useMemo(() => (source ? (key: string) => source.talkLive(key).then(workTalkLiveHere, () => null) : undefined), [source]);
}

/**
 * Ask Creative how many people are in the review a sketch was sent to, right now, by the sketch's key, while the lab is on: a count of
 * 1 or more, else null. Undefined when off or on a host without links. Only the sketch's key goes to Creative; only a count comes back.
 */
export function useReviewLive(on: boolean): ((sketch: string) => Promise<number | null>) | undefined {
  const source = useMemo(() => { const link = linkApi(); return on && link ? workFeedbackSource(link) : null; }, [on]);
  useEffect(() => () => source?.rest(), [source]);
  return useMemo(() => (source ? (sketch: string) => source.reviewLive(sketch).then(workTalkLiveHere, () => null) : undefined), [source]);
}
