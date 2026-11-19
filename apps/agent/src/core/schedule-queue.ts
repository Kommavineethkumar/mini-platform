// A bot's scheduled runs that wait for its owner's Start: its rules say a schedule of theirs asks first (`schedule` row, `ask`).
// They are the owner's own bot configuration, so they are kept on this device only (the Agent's storage), never on the portal:
// one list per bot, idempotent on (trigger, scheduled time), bounded, and kept across restarts. The Work page lists them; Start
// runs the schedule's prompt as the owner, Dismiss drops it.
import { updateKvAtomic } from "./store";
import type { KvStore } from "./types";

export interface ScheduledRun {
  /** `<triggerId>@<scheduledAt>`: one item per firing of a schedule, whoever fires it again. */
  id: string;
  botId: string;
  triggerId: string;
  /** The trigger's label, for the Work page. */
  label: string;
  /** When the schedule was due (unix ms), not when it was looked at. */
  scheduledAt: number;
  queuedAt: number;
}

/** Most runs one bot keeps waiting: the oldest goes first when another is due (the newest firing is the one worth starting). */
export const MAX_SCHEDULED_RUNS = 50;

export const scheduleQueueKey = (botId: string) => `bot-sched-queue:${botId}`;
export const scheduledRunId = (triggerId: string, scheduledAt: number) => `${triggerId}@${Math.floor(scheduledAt)}`;

const valid = (x: unknown): x is ScheduledRun => !!x && typeof x === "object" && typeof (x as ScheduledRun).id === "string" && typeof (x as ScheduledRun).triggerId === "string" && typeof (x as ScheduledRun).scheduledAt === "number";
const listOf = (cur: unknown): ScheduledRun[] => (Array.isArray(cur) ? cur.filter(valid) : []);

/** Keep one firing for its owner's Start. False when it was kept already (the same trigger and time). */
export async function queueScheduledRun(kv: KvStore, r: Omit<ScheduledRun, "id" | "queuedAt">, now = Date.now()): Promise<boolean> {
  const id = scheduledRunId(r.triggerId, r.scheduledAt);
  let added = false;
  await updateKvAtomic<unknown[]>(kv, scheduleQueueKey(r.botId), (cur) => {
    const list = listOf(cur);
    if (list.some((x) => x.id === id)) return undefined;
    added = true;
    const next = [...list, { ...r, id, scheduledAt: Math.floor(r.scheduledAt), label: r.label.slice(0, 120), queuedAt: now }].sort((a, b) => a.scheduledAt - b.scheduledAt);
    return next.slice(-MAX_SCHEDULED_RUNS);
  });
  return added;
}

/** The runs waiting for the owner, oldest first. */
export async function scheduledRuns(kv: KvStore, botId: string): Promise<ScheduledRun[]> {
  return listOf(await kv.get(scheduleQueueKey(botId)));
}

/** Take one run off the list (Start or Dismiss): the run, or undefined when another view took it first. */
export async function takeScheduledRun(kv: KvStore, botId: string, id: string): Promise<ScheduledRun | undefined> {
  let taken: ScheduledRun | undefined;
  await updateKvAtomic<unknown[]>(kv, scheduleQueueKey(botId), (cur) => {
    const list = listOf(cur);
    taken = list.find((x) => x.id === id);
    return taken ? list.filter((x) => x.id !== id) : undefined;
  });
  return taken;
}
