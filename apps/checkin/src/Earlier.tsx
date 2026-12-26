// The end of a project's check-ins. The list starts with the newest ones the portal sends by itself, and it used to end there without
// a word: this asks for the earlier ones, and says so when there are more than can be shown.
import { Button } from "@mini/kit";
import { FEED_FIRST, FEED_MOST } from "./service";

/**
 * The keyboard goes on from the last check-in shown, to the first of the earlier ones. The button is off while they are read and gone
 * after that, and focus lost with it would go to the first control of the list, which scrolls the page back to its top.
 */
function goOnFrom(button: HTMLElement): void {
  const last = [...button.closest("section")?.querySelectorAll<HTMLElement>("article.entry") ?? []].at(-1);
  if (!last) return;
  last.tabIndex = -1;
  last.focus({ preventScroll: true });
}

export function Earlier({ readTo, asked, failed, searching, onAsk }: {
  /** How many were read: as many as were asked for, so there may be more. */ readTo: number;
  /** The earlier ones were asked for. */ asked: boolean; failed: boolean; /** A search or a filter is on: what it looked through is what matters. */ searching: boolean; onAsk: () => void;
}) {
  if (readTo >= FEED_MOST) return <p class="muted earlier" role="status">{searching ? `The newest ${FEED_MOST} check-ins were searched.` : `These are the newest ${FEED_MOST} check-ins.`} Older ones are still in the project.</p>;
  const busy = asked && !failed;
  return <div class="actions earlier">
    {searching && <span class="muted">The newest {FEED_FIRST} check-ins were searched.</span>}
    <Button size="sm" disabled={busy} onClick={(e) => { goOnFrom(e.currentTarget as HTMLElement); onAsk(); }}>{busy ? "Reading earlier check-ins…" : failed && asked ? "Try again" : searching ? "Search earlier ones too" : "Show earlier check-ins"}</Button>
  </div>;
}
