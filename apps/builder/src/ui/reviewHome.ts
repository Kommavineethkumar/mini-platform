// The review follows the sketch into the app (Trail, Labs; core/reviewFollows.ts): once an app made from a sketch that was reviewed
// in Creative is built and named, Creative hears once that this app was made from it (`made` on `work.feedback.creative`), and its
// review session becomes the app's. Builder then counts that session among the places the app was sent to, the way Get feedback
// does, so Where this app is lists it and Update keeps it in step.
//
// Live in the review too (docs/design/trail.md "Live across apps"): once Creative was told, `useReviewLive` gives Where this app is
// the sketch's key and a way to ask Creative how many people are in that review now (`review-live`, 1.11), with the session the
// review row names; the sheet asks while it is open (ui/WhereItIs.tsx). Each ask opens the link and rests it after.
import { useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import type { WorkMadeResult, WorkReviewMade, WorkScreen } from "@mini/sdk";
import { sketchFor, type SketchBook, type SketchRecord } from "../core/arrivedSketch";
import { reviewMadeArgs } from "../core/reviewFollows";
import { askReviewLive, reviewKeyOf, type TalkAsker } from "../core/whereItIs";

/** What telling Creative needs of the feedback link: the `made` call on Creative (1.5), and closing the link after. */
export interface ReviewMadeSource { reviewMade?(m: WorkReviewMade): Promise<WorkMadeResult>; rest(): void }

/**
 * Tell Creative once, with the lab on, for the open app, while nothing is being built. Creative answering (taken, or refused: no
 * such session there any more) marks the sketch `reviewTold`, so it is never sent again; taken, `followed` records the session as
 * a place the app was sent to. No answer (Creative not open, or one that does not list `made`) is quiet, and is tried again the
 * next time the app is opened. One try per app per visit; nothing on screen either way.
 */
export function useTellReviewMade(
  on: boolean, book: SketchBook, project: string | null | undefined, name: string, screen: WorkScreen | null, ready: boolean,
  source: (() => ReviewMadeSource | null) | undefined, told: (project: string) => void, followed: (project: string) => void,
): void {
  const tried = useRef(new Set<string>());
  const said = useRef({ told, followed });
  said.current = { told, followed };
  const args = on && ready ? reviewMadeArgs(sketchFor(book, project), name, screen) : null;
  const key = args ? JSON.stringify(args) : "";
  useEffect(() => {
    if (!args || !source || tried.current.has(args.project)) return;
    tried.current.add(args.project);
    let s: ReviewMadeSource | null = null;
    try { s = source(); } catch { s = null; }
    if (!s?.reviewMade) { s?.rest(); return; }
    const link = s;
    void link.reviewMade?.(args).then((out) => {
      if (out === "absent") return;
      said.current.told(args.project);
      if (out === "made") said.current.followed(args.project);
    }, () => {}).finally(() => { try { link.rest(); } catch { /* the bridge is gone */ } });
  }, [key, source]);
}

/** What asking who is in the review needs of the feedback link: Creative's `review-live` (1.11), and resting it after. */
export interface ReviewLiveSource extends Pick<TalkAsker, "reviewLive"> { rest(): void }

/** Live in the review too: the sketch's key, and how to ask Creative how many are in its review now, in the session the row names. */
export interface ReviewLiveAsk { sketch: string; ask: (sketch: string, session: string) => Promise<number | null> }

/** The review to ask about for the open app, with the lab on; undefined with no reviewed sketch Creative was told about, or no link. */
export function useReviewLive(
  on: boolean, project: string | null | undefined, sketch: SketchRecord | null, source: (() => ReviewLiveSource | null) | undefined,
): ReviewLiveAsk | undefined {
  const now = useRef(source);
  now.current = source;
  const key = on && source ? reviewKeyOf(sketch, project) : null;
  // Each ask opens the link and rests it after; no link, no answer.
  const ask = useCallback(async (k: string, session: string): Promise<number | null> => {
    let s: ReviewLiveSource | null = null;
    try { s = now.current?.() ?? null; } catch { s = null; }
    if (!s) return null;
    const link = s;
    try { return await askReviewLive(link, k, session); } finally { try { link.rest(); } catch { /* the bridge is gone */ } }
  }, []);
  return useMemo(() => (key ? { sketch: key, ask } : undefined), [key, ask]);
}
