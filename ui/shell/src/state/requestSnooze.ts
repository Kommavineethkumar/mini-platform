// Snoozing an approval request under the Tide lab (BUILD.md row 18; command.html#tide: "A request that needs your OK is
// different: it can never be swiped away. It can only be answered or snoozed, with its wait shown."). With Tide on, a
// request's toast has no close button, no swipe and no Esc: it offers Snooze, which takes the toast away for
// REQUEST_SNOOZE_MS and then raises it again, even when the request is older than the toasts' usual freshness window,
// because the person asked to be reminded. Snoozing never answers anything: the request stays pending, in the island and
// on the Requests page, and the Agent waits exactly as before. Session only: nothing is persisted.
import { signal } from "@preact/signals";

/** How long Snooze takes a request's toast away. */
export const REQUEST_SNOOZE_MS = 10 * 60_000;

/** Request id to the time its snooze ends. An entry whose time has passed means "snoozed, and now due again". */
export const snoozedRequests = signal<ReadonlyMap<string, number>>(new Map());

let wake: ReturnType<typeof setTimeout> | null = null;
/** Redraws the toasts when the next snooze ends (a new map, so anything reading the signal sees the change). */
function scheduleWake(now: number): void {
  if (wake) { clearTimeout(wake); wake = null; }
  const next = Math.min(...[...snoozedRequests.peek().values()].filter((t) => t > now));
  if (!Number.isFinite(next)) return;
  wake = setTimeout(() => {
    wake = null;
    snoozedRequests.value = new Map(snoozedRequests.peek());
    scheduleWake(Date.now());
  }, next - now);
}

/** Snooze request `id` until `now + REQUEST_SNOOZE_MS`. `pending`: the ids still waiting, so snoozes of answered
 *  requests are forgotten. */
export function snoozeRequest(id: string, pending: Iterable<string>, now = Date.now()): void {
  const live = new Set(pending);
  const next = new Map([...snoozedRequests.peek()].filter(([k]) => live.has(k)));
  next.set(id, now + REQUEST_SNOOZE_MS);
  snoozedRequests.value = next;
  scheduleWake(now);
}

/** Where a request stands: "snoozed" (its toast is away), "due" (a snooze ended, so it is raised again whatever its age),
 *  or null (never snoozed). */
export function snoozeState(id: string, now = Date.now(), snoozes: ReadonlyMap<string, number> = snoozedRequests.value): "snoozed" | "due" | null {
  const until = snoozes.get(id);
  if (until == null) return null;
  return until > now ? "snoozed" : "due";
}

/** How long a request has waited for the person, in words: "waiting under a minute", "waiting 4 min", "waiting 2 h". */
export function waitText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "waiting under a minute";
  if (m < 60) return `waiting ${m} min`;
  return `waiting ${Math.floor(m / 60)} h`;
}

/** Forget every snooze (tests). With Tide off the toasts read no snoozes at all. */
export function clearSnoozes(): void {
  if (wake) { clearTimeout(wake); wake = null; }
  if (snoozedRequests.peek().size) snoozedRequests.value = new Map();
}
