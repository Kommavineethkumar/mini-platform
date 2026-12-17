// Ask the board (Trail, Labs; askLink.ts): the header of a comment thread that Builder opened rather than a person. It reads
// "Question from Builder" with Builder's icon, in the quiet look of the "Changed in Builder" mark (ChangedMark.tsx) and the kit's
// Trail chips: muted, the meta size, tokens only. Nobody wrote it, so there is no name, no avatar and no "You".
//
// The thread fades in once when the question arrives while the comments are on screen (`useQuestionArrival`); with reduced
// motion (the Settings choice, else the system's), or in a hidden frame, it simply appears. A question that was already there
// when the list was drawn does not move.
import { useRef } from "preact/hooks";
import { frameHidden, Icon, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import type { AppMark } from "./feedback";
import "./askedMark.css";

/** The header's words. */
export const QUESTION_FROM = "Question from Builder";
/** Who a question from Builder is, where a thread's writer is named ("Reply to Builder"). */
export const ASKED_BY = "Builder";
/** A question this new when it is first drawn arrived while the comments were on screen. */
const ARRIVING_MS = 4000;

export function QuestionFrom() {
  return (
    <span class="fb-asked"><Icon name={TRAIL_APP_ICON.builder} size={12} /><span>{QUESTION_FROM}</span></span>
  );
}

/**
 * Whether a question from Builder is arriving now: decided once, on the first draw of its thread. Props for the thread's row:
 * `data-asked` always, `data-arriving` while it fades in (taken off once the fade ends, so it never fades again).
 */
export function useQuestionArrival(mark: AppMark | undefined, now: () => number = Date.now): Record<string, unknown> {
  const arriving = useRef<boolean | null>(null);
  if (!mark) return {};
  if (arriving.current === null) arriving.current = now() - mark.at < ARRIVING_MS && motionLevel() === "full" && !frameHidden();
  return {
    "data-asked": "",
    ...(arriving.current ? {
      "data-arriving": "",
      onTransitionEnd: (e: TransitionEvent) => {
        if (e.target !== e.currentTarget) return;
        arriving.current = false;
        (e.currentTarget as HTMLElement).removeAttribute("data-arriving");
      },
    } : {}),
  };
}
