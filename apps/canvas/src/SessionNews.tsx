// New cards from the session (Trail, Labs; sessionInStep.ts): the one quiet line in the board's notice place, "3 new cards in
// Spring launch · Bring them in". No dismiss and no "Not now": it asks nothing of anyone, and goes once the cards are brought in.
// Update from the session (sessionUpdate.ts): opened from Creative's Update, the line takes the focus once, on Bring them in;
// when nothing is new it says "This board already shows the session's cards" for a moment, with no button.
import { useEffect, useId, useRef } from "preact/hooks";
import { Icon, linkButtonClass } from "@mini/kit";

export function SessionNewsLine({ text, onBring, focus, onFocused }: { text: string; onBring?: () => void; focus?: boolean; onFocused?: () => void }) {
  const id = useId();
  const bring = useRef<HTMLButtonElement>(null);
  // Once the line is in place: the button takes the focus, and says so, so it is not taken again.
  useEffect(() => {
    const b = bring.current;
    if (!focus || !b?.isConnected) return;
    b.focus({ preventScroll: true });
    onFocused?.();
  }, [focus]);
  return (
    <div role="status" class="mini-toast session-news" data-mini-region="session-news" data-mini-region-label="New cards from the session">
      <span class="ti"><Icon name="users" size={15} /></span>
      <span class="tt"><span id={id}>{text}</span>{onBring && <><span aria-hidden="true"> · </span>
        <button ref={bring} type="button" class={linkButtonClass("accent", "inline", "hover")} aria-describedby={id} onClick={onBring}>Bring them in</button></>}
      </span>
    </div>
  );
}
