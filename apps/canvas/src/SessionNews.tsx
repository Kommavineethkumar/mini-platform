// New cards from the session (Trail, Labs; sessionInStep.ts): the one quiet line in the board's notice place, "3 new cards in
// Spring launch · Bring them in". No dismiss and no "Not now": it asks nothing of anyone, and goes once the cards are brought in.
import { useId } from "preact/hooks";
import { Icon, linkButtonClass } from "@mini/kit";

export function SessionNewsLine({ text, onBring }: { text: string; onBring: () => void }) {
  const id = useId();
  return (
    <div role="status" class="mini-toast session-news" data-mini-region="session-news" data-mini-region-label="New cards from the session">
      <span class="ti"><Icon name="users" size={15} /></span>
      <span class="tt"><span id={id}>{text}</span><span aria-hidden="true"> · </span>
        <button type="button" class={linkButtonClass("accent", "inline", "hover")} aria-describedby={id} onClick={onBring}>Bring them in</button>
      </span>
    </div>
  );
}
