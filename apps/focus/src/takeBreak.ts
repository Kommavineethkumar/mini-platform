// A break between two blocks: kept for this workspace until it is over, so closing Focus does not lose it, with the time left in the
// island and one notice there when it is over. Only the times are kept. The block's own timer never waits on it.
import type { WorkerCtx } from "@mini/sdk/worker";

export const BREAK_KEY = "focus.break";
const BREAK_ALARM = "focus.break.end";
export const BREAK_ACTIVITY = "break";
/** The longest a break may be. */
export const BREAK_MAX = 60;
const MINUTE = 60_000;
/** The host wakes the worker by the minute: this close to the end it is over. */
const NEARLY_MS = 20_000;

export interface Break { /** When it is over (ms). */ until: number; minutes: number }

/** What is kept, checked; null for anything else. */
export function readBreak(raw: unknown): Break | null {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return typeof o.until === "number" && Number.isFinite(o.until) && typeof o.minutes === "number" && o.minutes >= 1 && o.minutes <= BREAK_MAX ? { until: o.until, minutes: o.minutes } : null;
}
/** How long after a block a word to take a breath is still about that block: as long as the longest break offered with it. */
const BREATH_MS = 15 * MINUTE;
/**
 * Whether a finished block has only just ended. One that ran out while the computer slept is written down as done when it wakes, so
 * the time it was to end counts when that is earlier; not for one finished from a pause, whose end was never set again. One with no
 * time to tell by still counts as new.
 */
export function justEnded(s: { completedAt?: string; endsAt?: string; remainingMs?: number }, now: number): boolean {
  const times = [s.completedAt, s.remainingMs === undefined ? s.endsAt : undefined].map((v) => Date.parse(v ?? "")).filter(Number.isFinite);
  return !times.length || now - Math.min(...times) < BREATH_MS;
}

const isOver = (b: Break, now: number): boolean => b.until - now <= NEARLY_MS;
/** The break that is on, or null. */
export const breakNow = (raw: unknown, now: number): Break | null => { const b = readBreak(raw); return b && b.until > now ? b : null; };

/** The entry in the island: it says nothing but that there is a break, how long is left, and that it is over. */
export function breakCall(m: "on" | "over" | "gone", b: Break, now: number): Record<string, unknown> {
  const id = BREAK_ACTIVITY;
  if (m === "gone") return { op: "end", id, dismissAfterMs: 0 };
  if (m === "over") return { op: "end", id, final: { title: "Break is over", subtitle: "Ready for the next block", icon: "clock", tint: "accent" }, dismissAfterMs: 10_000 };
  return { op: "start", id, kind: "timer", title: "Break", subtitle: "Counting down to the end of the break", icon: "clock", startedAt: now, endsAt: b.until, staleAt: b.until + 2 * MINUTE };
}

const show = (c: WorkerCtx, m: "on" | "over" | "gone", b: Break): Promise<unknown> => c.cap("notify", "activity", breakCall(m, b, Date.now())).catch(() => { /* an older Mini: the screen still counts down */ });
const read = async (c: WorkerCtx): Promise<Break | null> => readBreak((await c.cap<{ value?: unknown }>("storage.kv", "get", { key: BREAK_KEY }))?.value);
const wake = (c: WorkerCtx, b: Break): Promise<unknown> => c.cap("schedule", "set", { id: BREAK_ALARM, every: Math.max(1, Math.ceil((b.until - Date.now()) / MINUTE)), catchUp: true, action: "focus.session.alarm.v1", input: { breakUntil: b.until }, label: "Break is over", enabled: true })
  .catch(() => { /* the screen ends it while it is open */ });

export async function startBreak(c: WorkerCtx, minutes: unknown): Promise<Break> {
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > BREAK_MAX) throw Object.assign(new Error(`A break is between 1 and ${BREAK_MAX} minutes.`), { code: "invalid_input" });
  const b: Break = { until: Date.now() + minutes * MINUTE, minutes };
  await c.cap("storage.kv", "set", { key: BREAK_KEY, value: b });
  await wake(c, b);
  await show(c, "on", b);
  return b;
}

/**
 * The break is over, or was ended sooner: the notice says so only for one that ran its time. `until`: only that break, so the wake-up
 * of an earlier one never ends another. `quiet`: a block begins, which needs no word about the break. Without a break there is nothing to do.
 */
export async function endBreak(c: WorkerCtx, until?: unknown, quiet = false): Promise<{ ended: boolean }> {
  const b = await read(c);
  if (!b) { if (until !== undefined) await c.cap("schedule", "remove", { id: BREAK_ALARM }).catch(() => {}); return { ended: false }; }
  const over = isOver(b, Date.now());
  if (until !== undefined && until !== b.until) return { ended: false };
  if (until !== undefined && !over) { await wake(c, b); return { ended: false }; }
  // Whoever takes it out of storage says it, so the screen and the wake-up do not both.
  const mine = await c.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key: BREAK_KEY, expected: { present: true, value: b }, replacement: { present: false }, expectedWorkspace: c.context.workspace });
  if (mine?.swapped !== true) return { ended: false };
  await c.cap("schedule", "remove", { id: BREAK_ALARM }).catch(() => {});
  await show(c, over && !quiet ? "over" : "gone", b);
  return { ended: true };
}
