// The end of a project's check-ins. The list starts with the newest ones the portal sends by itself, and it used to end there without
// a word: this asks for the earlier ones, and says so when there are more than can be shown.
import { Button } from "@mini/kit";
import { FEED_FIRST, FEED_MOST } from "./service";

export function Earlier({ readTo, asked, failed, searching, onAsk }: {
  /** How many were read: as many as were asked for, so there may be more. */ readTo: number;
  /** The earlier ones were asked for. */ asked: boolean; failed: boolean; /** A search or a filter is on: what it looked through is what matters. */ searching: boolean; onAsk: () => void;
}) {
  if (readTo >= FEED_MOST) return <p class="muted earlier" role="status">{searching ? `The newest ${FEED_MOST} check-ins were searched.` : `These are the newest ${FEED_MOST} check-ins.`} Older ones are still in the project.</p>;
  const busy = asked && !failed;
  return <div class="actions earlier">
    {searching && <span class="muted">The newest {FEED_FIRST} check-ins were searched.</span>}
    <Button size="sm" disabled={busy} onClick={onAsk}>{busy ? "Reading earlier check-ins…" : failed && asked ? "Try again" : searching ? "Search earlier ones too" : "Show earlier check-ins"}</Button>
  </div>;
}
