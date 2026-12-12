// Request toasts follow the tide (command.html#tide's request card: "Needs your OK · 2 more under it"). Without Tide the
// stack draws the three newest requests, the newest in front, and an older one drops out of the toasts while it still
// waits: the one nearest to lapsing, which then expires unanswered ("Nobody answered in time"). With Tide on, the toasts
// keep the order the tide's tray (frame/tideAsks.tsx) and the Island app (frame/voice/tideIslandApp.ts) already use:
// the three that have waited longest, the longest-waiting in front, and the front one's line says how many more wait
// ("2 more waiting"), counting the toasts behind it and any request with no toast of its own. Only the order and the
// words change: no request is answered, snoozed, dismissed or timed here, and every one that waits is still counted.
import type { ApprovalRequest } from "@mini/types";

/** The most request toasts the stack draws at once. */
export const REQUEST_TOASTS_MAX = 3;

/** Host times may be seconds or milliseconds. */
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** Which requests get a toast, in the order the stack takes them (the last item is the front of the stack).
 *  Without Tide: the newest `max`, in arrival order, so the newest is in front. With Tide: the `max` that have waited
 *  longest, the longest-waiting last, so it is in front. Requests made at the same moment keep their arrival order. */
export function requestToastOrder<T extends Pick<ApprovalRequest, "createdAt">>(toastable: readonly T[], tide: boolean, max = REQUEST_TOASTS_MAX): T[] {
  if (!tide) return toastable.slice(-max);
  const byWait = toastable.map((r, i) => ({ r, i })).sort((a, b) => asMs(a.r.createdAt) - asMs(b.r.createdAt) || a.i - b.i);
  return byWait.slice(0, max).map((x) => x.r).reverse();
}

/** How many other requests wait besides the front toast's: every request still pending that Quiet hour or Focus does not
 *  hold, whether it has a toast behind the front one or none (snoozed, put away with Not now, or past the three). */
export function moreWaiting(pending: readonly Pick<ApprovalRequest, "id" | "status">[], held: ReadonlySet<string>, front: string): number {
  return pending.filter((r) => r.id !== front && r.status === "pending" && !held.has(r.id)).length;
}

/** The front toast's words for the rest: "1 more waiting", "2 more waiting"; empty when none. */
export function moreWaitingText(n: number): string {
  return n > 0 ? `${n} more waiting` : "";
}
