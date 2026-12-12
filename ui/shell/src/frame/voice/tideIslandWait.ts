// A request's wait shown in the Island app's own presenter (Tide, command.html#tide: "A request that needs your OK ... can
// only be answered or snoozed, with its wait shown"). The toast, the shell's island card and the tide's tray all say how long
// a request has waited and, once it is near, when it expires (state/requestSnooze.ts `waitText`, `expiryText`). When the Island
// app presents the island the shell's card is not drawn, and the app's Needs you entry said neither: a request could lapse
// there with nothing on screen saying its time was running out.
//
// With Tide on, the Needs you entry the app gets now carries one more row, Waiting: for one request how long it has waited and,
// within five minutes of its expiry, when it expires ("6 min · expires in 3 min"); for several, how long the oldest has waited
// and when the soonest expires ("6 min for the oldest · one expires in 3 min"). Once an expiry is near the pill at rest says
// how long is left too ("3 min left"). While someone else may be looking, or Mini is locked or presenting, only the wait shows,
// as in the tray. It counts the same requests the entry counts (not set aside with Not now, not held by Quiet hour or Focus).
//
// It only shows. Nothing here answers, hides, snoozes or times a request, adds an action, or changes Approve's guard: the
// row is added after round sixty's cells and never takes the place of one (an entry already holding four rows is left as it
// is). The words are read from the wall clock and checked every WAIT_TICK_MS while the row shows, as the toast's line is.
import { signal } from "@preact/signals";
import type { PresentedActivity } from "@mini/sdk/island";
import type { ApprovalRequest } from "@mini/types";
import { labTide } from "../../state/labSignals";
import { livePending } from "../../state/store";
import { expiryOf, expiryText } from "../../state/requestSnooze";
import { REQUESTS_KEY, showsWords, waitingAsks } from "./tideIslandApp";

/** How often the words are read again while the row shows (the toast's own tick). */
export const WAIT_TICK_MS = 30_000;
/** The row's label. */
export const WAIT_LABEL = "Waiting";
/** An entry carries at most this many rows (the activity contract's limit). */
const MAX_ROWS = 4;

/** Host times may be seconds or milliseconds. */
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** How long something has waited, in words: "under a minute", "6 min", "2 h". */
export function waitedFor(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h`;
}

/** The pill's words once an expiry is near: "3 min left", "under 1 min left". Undefined while it is further off. */
export function leftText(now: number, expiresAt?: number | null): string | undefined {
  const exp = expiryOf(expiresAt);
  if (exp == null || !expiryText(now, expiresAt)) return undefined;
  const m = Math.floor((exp - now) / 60_000);
  return m < 1 ? "under 1 min left" : `${m} min left`;
}

/** The request among `asks` that expires soonest, or undefined when none has an expiry the shell can read. */
function soonest(asks: readonly ApprovalRequest[]): ApprovalRequest | undefined {
  let best: ApprovalRequest | undefined;
  let bestAt = Number.POSITIVE_INFINITY;
  for (const r of asks) {
    const at = expiryOf(r.expiresAt);
    if (at != null && at < bestAt) { best = r; bestAt = at; }
  }
  return best;
}

/** The Waiting row's words and the pill's, for the requests the entry stands for (oldest first). */
export function waitWords(asks: readonly ApprovalRequest[], now: number): { value: string; left?: string } | null {
  const oldest = asks[0];
  if (!oldest) return null;
  const waited = waitedFor(now - asMs(oldest.createdAt));
  const soon = soonest(asks);
  // While someone else may be looking (or Mini is locked or presenting) only the wait shows, as in the tray.
  const near = soon && asks.every(showsWords) ? expiryText(now, soon.expiresAt) : undefined;
  const left = near && soon ? leftText(now, soon.expiresAt) : undefined;
  if (asks.length === 1) return { value: near ? `${waited} · ${near}` : waited, ...(left ? { left } : {}) };
  const one = near ? ` · one ${near}` : "";
  return { value: `${waited} for the oldest${one}`, ...(left ? { left } : {}) };
}

/** Moves every WAIT_TICK_MS while a row shows, so whatever reads `tideWaitItems` reads the clock again. */
const waitTick = signal(0);
let tick: ReturnType<typeof setTimeout> | undefined;
function keepTicking(on: boolean): void {
  if (!on) { clearTimeout(tick); tick = undefined; return; }
  if (tick) return;
  tick = setTimeout(() => { tick = undefined; waitTick.value++; }, WAIT_TICK_MS);
}

/**
 * The list for the Island app with the waiting requests' wait added to the Needs you entry, when Tide is on; otherwise the
 * list as it is. Call it on what `tideAnswerItems` returned. Reads signals: an effect that calls it follows every change and
 * is woken again every WAIT_TICK_MS while the row shows.
 */
export function tideWaitItems(items: PresentedActivity[], now = Date.now()): PresentedActivity[] {
  void waitTick.value;
  if (!labTide.value) { keepTicking(false); return items; }
  const place = items.findIndex((a) => a.key === REQUESTS_KEY && !a.endedAt && a.legacy?.state === "needs");
  const entry = place < 0 ? undefined : items[place];
  if (!entry) { keepTicking(false); return items; }
  const counted = waitingAsks(true);
  // The entry names one request: that one, if it is still waiting. Otherwise the ones it counts.
  const named = entry.legacy?.requestId;
  const asks = named ? livePending.value.filter((r) => r.id === named) : counted;
  const words = waitWords(asks, now);
  const rows = entry.expanded?.rows ?? [];
  if (!words || rows.length >= MAX_ROWS) { keepTicking(false); return items; }
  keepTicking(true);
  const out = [...items];
  out[place] = {
    ...entry,
    expanded: { ...entry.expanded, rows: [...rows, { label: WAIT_LABEL, value: words.value }] },
    ...(words.left ? { compact: { ...entry.compact, text: words.left } } : {}),
  };
  return out;
}

/** Stop the clock (the host unmounts; tests). */
export function stopTideWait(): void {
  keepTicking(false);
}
