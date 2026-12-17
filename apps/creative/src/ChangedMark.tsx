// Closing the loop (Trail, Labs; feedbackLink.ts): a card that was dealt with in Builder says so, quietly, to everyone in the
// session: "Changed in Builder · Launch tracker". When the mark arrives while the card is on screen it fades in once; with reduced
// motion, or in a hidden frame, it simply appears. A mark that was already there when the card was drawn does not move.
import { useRef } from "preact/hooks";
import { frameHidden, Icon, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import type { ChangedMark as Mark } from "./model";

/** The mark's words: "Changed in Builder", with the app's name when the hand-off kept one. */
export const changedWords = (m: Mark): string => (m.app ? `Changed in Builder · ${m.app}` : "Changed in Builder");

export function ChangedMark({ mark }: { mark: Mark | null | undefined }) {
  // Whether a mark was there at the last draw, and whether this one arrived while the card was on screen.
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
    <span class="changed-mark" title={changedWords(mark)} data-arriving={arriving.current ? "" : undefined}
      onTransitionEnd={(e) => { if (e.target === e.currentTarget) { arriving.current = false; e.currentTarget.removeAttribute("data-arriving"); } }}>
      <Icon name={TRAIL_APP_ICON.builder} size={12} /><span class="ell">{changedWords(mark)}</span>
    </span>
  );
}
