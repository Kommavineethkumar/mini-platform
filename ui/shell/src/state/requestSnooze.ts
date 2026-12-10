// Snoozing an approval request under the Tide lab (BUILD.md row 18; command.html#tide: "A request that needs your OK is
// different: it can never be swiped away. It can only be answered or snoozed, with its wait shown."). With Tide on, a
// request's toast has no close button, no swipe and no Esc: it offers Snooze, which takes the toast away for
// REQUEST_SNOOZE_MS and then raises it again, even when the request is older than the toasts' usual freshness window,
// because the person asked to be reminded. Snoozing never answers anything: the request stays pending, in the island and
// on the Requests page, and the Agent waits exactly as before. Session only: nothing is persisted.
//
// A snooze never outlasts the request (CRITIQUE.md: "A request that expires in 4:52 ... can be snoozed"). The host lets a
// request lapse after ten minutes (REQUEST_TTL_MS in crates/mini-host/src/dispatch.rs), so a plain ten-minute snooze
// would hide every request until it had lapsed, unanswered. Here a snooze ends SNOOZE_LEAD_MS before the request expires
// ("Snooze 6 min" says how long when that is shorter than the full snooze), and with less than SNOOZE_MIN_MS of snooze
// left Snooze is not offered at all: the request stays in view, answered or left to lapse in plain sight. A request's toast
// says when it expires once that is near (`expiryText`), so the person sees the time they have.
import { signal } from "@preact/signals";

/** How long Snooze takes a request's toast away. */
export const REQUEST_SNOOZE_MS = 10 * 60_000;

/** A snooze ends at least this long before the request expires, so the person still has time to answer it. */
export const SNOOZE_LEAD_MS = 2 * 60_000;
/** A snooze shorter than this is not offered (it would only blink the toast away). */
export const SNOOZE_MIN_MS = 60_000;
/** A request's toast says when it expires once it is this close. */
export const EXPIRY_SOON_MS = 5 * 60_000;
/** The toasts set a wake for a request's expiry line only when it is due within this long (the host lets requests lapse
 *  after ten minutes; one further off is read again on the next redraw, which any request event brings). */
export const EXPIRY_WATCH_MS = 30 * 60_000;

/** Host times may be seconds or milliseconds. */
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);
/** A request's expiry in ms, or null when it has none the shell can read. */
export const expiryOf = (expiresAt: number | null | undefined): number | null =>
  typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > 0 ? asMs(expiresAt) : null;

/** When a snooze pressed at `now` ends: REQUEST_SNOOZE_MS on, but never later than SNOOZE_LEAD_MS before the request
 *  expires. Null when that leaves less than SNOOZE_MIN_MS, so Snooze is not offered. */
export function snoozeEnd(now: number, expiresAt?: number | null): number | null {
  const exp = expiryOf(expiresAt);
  const end = exp == null ? now + REQUEST_SNOOZE_MS : Math.min(now + REQUEST_SNOOZE_MS, exp - SNOOZE_LEAD_MS);
  return end - now >= SNOOZE_MIN_MS ? end : null;
}

/** The Snooze button's words: "Snooze" for the full snooze, "Snooze 6 min" when the request's expiry cuts it short, or
 *  null when no snooze is offered. */
export function snoozeLabel(now: number, expiresAt?: number | null): string | null {
  const end = snoozeEnd(now, expiresAt);
  if (end == null) return null;
  const ms = end - now;
  return ms >= REQUEST_SNOOZE_MS ? "Snooze" : `Snooze ${Math.floor(ms / 60_000)} min`;
}

/** How soon a request expires, in words, once it is within EXPIRY_SOON_MS: "expires in 4 min", "expires in under a
 *  minute". Undefined while it is further off, has no expiry, or has passed (the host then takes it away). */
export function expiryText(now: number, expiresAt?: number | null): string | undefined {
  const exp = expiryOf(expiresAt);
  if (exp == null) return undefined;
  const left = exp - now;
  if (left <= 0 || left > EXPIRY_SOON_MS) return undefined;
  const m = Math.floor(left / 60_000);
  return m < 1 ? "expires in under a minute" : `expires in ${m} min`;
}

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

/** Snooze request `id` until `snoozeEnd(now, expiresAt)`. `pending`: the ids still waiting, so snoozes of answered
 *  requests are forgotten. Returns false, and changes nothing, when the request expires too soon to snooze. */
export function snoozeRequest(id: string, pending: Iterable<string>, now = Date.now(), expiresAt?: number | null): boolean {
  const end = snoozeEnd(now, expiresAt);
  if (end == null) return false;
  const live = new Set(pending);
  const next = new Map([...snoozedRequests.peek()].filter(([k]) => live.has(k)));
  next.set(id, end);
  snoozedRequests.value = next;
  scheduleWake(now);
  return true;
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
