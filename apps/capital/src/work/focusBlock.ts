// Focus's block, read and ended from the worker: what a widget says of the hour being worked on, and the end of its time when that
// hour is closed from a widget, the command bar or the Agent. Where Focus is not here, or does not answer, there is simply no time.
import type { WorkerCtx } from "@mini/sdk/worker";
import { isOn, leftOf, readTimer, type Timer } from "./workModel";

const STATUS = "focus.session.status.v1", COMPLETE = "focus.session.complete.v1";
/** Longer than this and the hour is told, or closed, without it. */
const WAIT_MS = 1500;

async function ask<T>(work: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work(), new Promise<null>((r) => { timer = setTimeout(() => r(null), WAIT_MS); })]); } catch { return null; } finally { clearTimeout(timer); }
}
export const focusTimer = (c: WorkerCtx): Promise<Timer | null> => ask(async () => {
  const listed = await c.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", { ids: [STATUS] });
  return listed?.actions?.some((a) => a?.id === STATUS) ? readTimer(await c.invoke(STATUS, {})) : null;
});

/** Ends the time of this hour, if it is the one on. Answers the minutes worked, or null when it was not. */
export async function endTimerOf(c: WorkerCtx, hourId: string): Promise<number | null> {
  const t = await focusTimer(c);
  if (!isOn(t) || t.hourId !== hourId) return null;
  const worked = Math.max(0, Math.round((t.minutes * 60_000 - leftOf(t, Date.now())) / 60_000));
  await ask(() => c.invoke(COMPLETE, { expectedTimer: t.as }));
  return worked;
}
