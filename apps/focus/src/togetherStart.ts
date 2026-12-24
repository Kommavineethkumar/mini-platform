// A time to focus together begins: one entry in the island says so, with Start on it, whether Focus is open or not. Nothing starts by
// itself, and closing the entry is the end of it. It names nobody and nothing: the island is also seen while Mini is locked.
import type { WorkerCtx } from "@mini/sdk/worker";
import { nextLook, readTimes, stillOn, minuteOnce, TIMES_KEY, TIMES_MAX, type TogetherTime } from "./togetherTimes";

export const START_ALARM = "focus.together.start", TOGETHER_ACTIVITY = "together";
const DUE = "focus.together.due.v1", START = "focus.together.start.v1";

/** `told`: when the time began that the island has said. It is said once. */
interface Kept { times: TogetherTime[]; told?: number }
interface Store { get: (key: string) => Promise<unknown>; set: (key: string, value: unknown) => Promise<unknown> }

async function kept(store: Store, now: number): Promise<Kept> {
  const v = (await store.get(TIMES_KEY)) as Partial<Kept> | null | undefined;
  return { times: readTimes(v?.times, now), ...(typeof v?.told === "number" ? { told: v.told } : {}) };
}
/** Keep it, and ask to be woken for what comes next. The page still says it on a Mini that cannot do that. */
async function keep(c: WorkerCtx, store: Store, k: Kept, now: number) {
  await store.set(TIMES_KEY, k);
  const at = nextLook(k.times, k.told, now);
  await (at === undefined
    ? c.cap("schedule", "remove", { id: START_ALARM })
    : c.cap("schedule", "set", { id: START_ALARM, cron: minuteOnce(at), tzOffsetMinutes: 0, catchUp: true, action: DUE, input: {}, label: "A time to focus together", enabled: true })
  ).catch(() => {});
}
const away = (c: WorkerCtx) => c.cap("notify", "activity", { op: "end", id: TOGETHER_ACTIVITY, dismissAfterMs: 0 }).catch(() => {});

/** What the island says. */
export function startCall(t: TogetherTime, now: number, workspace: string | undefined): Record<string, unknown> {
  return {
    op: "start", id: TOGETHER_ACTIVITY, kind: "generic", icon: "clock", startedAt: now, staleAt: t.end,
    title: now - t.start < 60_000 ? "Your time to focus is now" : "Your time to focus has begun",
    subtitle: t.others ? `With ${t.others === 1 ? "1 other person" : `${t.others} others`}` : "Planned in Focus",
    actions: [{ id: "start", label: "Start", action: START, input: { start: t.start, ...(workspace ? { expectedWorkspace: workspace } : {}) } }],
  };
}

/** The times someone is in at one place, as their open Focus has them now. One they are out of again is taken out of the island. */
export async function tellTimes(c: WorkerCtx, store: Store, times: unknown, place: string, now: number) {
  const was = await kept(store, now), here = readTimes(times, now).slice(0, TIMES_MAX).map((t) => ({ ...t, place }));
  const next = readTimes([...was.times.filter((t) => t.place !== place), ...here], now), told = next.some((t) => t.start === was.told) ? was.told : undefined;
  if (was.told !== undefined && told === undefined) await away(c);
  await keep(c, store, { times: next, ...(told === undefined ? {} : { told }) }, now);
  return { times: here.length };
}

/** Woken: a time begins, or the one that was said is over. `busy`: a block runs. `began`: when the last block did. */
export async function togetherDue(c: WorkerCtx, store: Store, s: { busy: boolean; began: number | null }, now: number) {
  const k = await kept(store, now), on = k.times.filter((t) => stillOn(t, now)).at(-1);
  if (k.told !== undefined && k.told !== on?.start) await away(c);
  const answered = !on || s.busy || (s.began !== null && s.began >= on.start), said = !!on && on.start === k.told;
  // A block they began themselves is the answer to it. It counts as said, or it would come up when that block ends.
  if (on && !answered && !said) await c.cap("notify", "activity", startCall(on, now, c.context.workspace)).catch(() => {});
  await keep(c, store, { times: k.times, ...(on ? { told: on.start } : {}) }, now);
  return { shown: !!on && !answered && !said };
}

/** The time that Start was pressed for, or null when it is over or was called off. */
export async function timeToStart(store: Store, start: unknown, now: number): Promise<TogetherTime | null> {
  return (await kept(store, now)).times.find((t) => t.start === start && stillOn(t, now)) ?? null;
}

/** A block has begun: whatever the island asked is answered. */
export async function togetherAnswered(c: WorkerCtx, store: Store, now: number) {
  const k = await kept(store, now);
  if (k.told !== undefined && k.times.some((t) => t.start === k.told)) await away(c);
}
