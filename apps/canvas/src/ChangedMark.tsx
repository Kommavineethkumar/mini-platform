// Closing the loop (Trail, Labs; feedbackLink.ts): a comment thread that was dealt with in Builder says so, quietly, to everyone
// on the board: "Changed in Builder · Launch tracker". It is not a resolution; the people who wrote the thread still decide that.
// When the mark arrives while the thread is on screen it fades in once; with reduced motion, or in a hidden frame, it simply
// appears. A mark that was already there when the thread was drawn does not move.
import { useRef } from "preact/hooks";
import { frameHidden, Icon, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import type { ChangedMark as Mark } from "./feedback";

/** The mark's words: "Changed in Builder", with the app's name when the hand-off kept one. */
export const changedWords = (m: Mark): string => (m.app ? `Changed in Builder · ${m.app}` : "Changed in Builder");

export function ChangedMark({ mark }: { mark: Mark | null | undefined }) {
  // Whether a mark was there at the last draw, and whether this one arrived while the thread was on screen.
  const had = useRef<boolean | null>(null);
  const arriving = useRef(false);
  const now = !!mark;
  if (had.current === null) had.current = now;
  else if (had.current !== now) {
    had.current = now;
    arriving.current = now && motionLevel() === "full" && !frameHidden();
  }
  if (!mark) return null;
  return (
    <p class="fb-changed" data-arriving={arriving.current ? "" : undefined}
      onTransitionEnd={(e) => { if (e.target === e.currentTarget) { arriving.current = false; e.currentTarget.removeAttribute("data-arriving"); } }}>
      <Icon name={TRAIL_APP_ICON.builder} size={12} /><span>{changedWords(mark)}</span>
    </p>
  );
}
