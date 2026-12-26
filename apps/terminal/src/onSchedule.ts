// What the person's own Schedule says of the event they made for a runbook (plan.ts), and the two ways to it. Schedule may be
// missing, off or older: then nothing is said of it. It is asked when the runbook is opened and when the person comes back, never on a timer.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { APP, ORIGIN_EVENTS, dayField, eventFor, eventOf, readFollowed, type PlannedEvent } from "./plan";

/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;

/** Schedule is here, on, and keeps the way back of an event. */
export async function scheduleHere(): Promise<boolean> {
  const wait = new Promise<null>((done) => { setTimeout(() => done(null), 3000); });
  try {
    const list = await Promise.race([mini.cap<{ actions?: { id?: unknown }[] } | null>("actions.invoke", "list", {}), wait]);
    return !!list?.actions?.some((a) => a.id === ORIGIN_EVENTS);
  } catch { return false; }
}

/** Schedule's form for a new event, filled in. The person makes the event there, or leaves it. */
export async function toSchedule(book: { key: string; title: string }, when: number, project: string | undefined): Promise<void> {
  const r = await mini.intents.send({ ...eventFor(book, when, project), beside: true }).catch(() => null);
  if (!r?.ok && r?.status !== "cancelled") throw new Error("Schedule could not be opened. Try again.");
}
export const openEvent = (e: PlannedEvent): void => { mini.ui.openView({ app: "dev.mini.schedule", view: "main", params: { eventId: e.id, day: dayField(e.start) } }); };

/** The ways back that a pane followed. Ids only, on this device. */
const FOLLOWED_KEY = "runbook-followed/v1", FOLLOWED_MOST = 50;
const pane = () => mini.view?.instance ?? "";
/** Whether this pane followed the way back to `key` before: Mini hands a pane the params it was opened with again each time it starts. */
export const wasFollowed = async (key: string): Promise<boolean> => readFollowed(await mini.kv.get(FOLLOWED_KEY).catch(() => null)).some(([p, k]) => p === pane() && k === key);
export async function keepFollowed(key: string): Promise<void> {
  try { await mini.kv.set(FOLLOWED_KEY, [[pane(), key], ...readFollowed(await mini.kv.get(FOLLOWED_KEY)).filter(([p, k]) => p !== pane() || k !== key)].slice(0, FOLLOWED_MOST)); } catch { /* it is followed once more next time */ }
}

/** The event of my plan for the runbook at `key`: null when there is none here, undefined while that is not known. */
export function usePlannedEvent(key: string | undefined, when: number | undefined): PlannedEvent | null | undefined {
  const at = key && when ? `${key} ${when}` : "";
  const [said, setSaid] = useState<{ at: string; event: PlannedEvent | null | undefined }>();
  useEffect(() => {
    if (!key || !when) return;
    let turn = 0, last = 0;
    const look = async () => {
      if (Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++turn;
      // An action nobody offers is a failed request in Mini's log, so the list is read first.
      const event = await scheduleHere() ? eventOf(await mini.call<unknown>(ORIGIN_EVENTS, { app: APP, params: { runbook: key } }, { timeoutMs: 15_000 }).catch(() => undefined), key, when) : undefined;
      if (mine === turn) setSaid({ at, event });
    };
    const back = () => { void look(); }, off = mini.onActive((active) => { if (active) back(); });
    window.addEventListener("focus", back);
    return () => { turn++; off(); window.removeEventListener("focus", back); };
  }, [at]);
  return said?.at === at ? said.event : undefined;
}
