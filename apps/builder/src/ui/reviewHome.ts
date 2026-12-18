// The review follows the sketch into the app (Trail, Labs; core/reviewFollows.ts): once an app made from a sketch that was reviewed
// in Creative is built and named, Creative hears once that this app was made from it (`made` on `work.feedback.creative`), and its
// review session becomes the app's. Builder then counts that session among the places the app was sent to, the way Get feedback
// does, so Where this app is lists it and Update keeps it in step.
import { useEffect, useRef } from "preact/hooks";
import type { WorkMadeResult, WorkReviewMade, WorkScreen } from "@mini/sdk";
import { sketchFor, type SketchBook } from "../core/arrivedSketch";
import { reviewMadeArgs } from "../core/reviewFollows";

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
