// A bot's runs that wait for its owner's Start (docs/design/company-and-federation.md § 2, "One gate for every fire"): one of
// its schedules whose rule asks first (the `schedule` row, `ask`), a trigger an app or an agent fired that the rules say waits
// (the `app` row or the app's own rule), or a Recipes heartbeat that does. They are the owner's own bot configuration, so they
// are kept on this device only (the Agent's storage in Mini's host), never on the portal: one list per bot, idempotent on the
// firing's id (a schedule's trigger and due time; an app's idempotency key), bounded, and kept across restarts. The Work page
// lists them; Start runs the firing through the gate again as the owner's (its results rule applies), Dismiss drops it. A
// firing the rules never take is not queued: it is recorded (`declinedRuns`) so the owner can see it did not run.
import { deadLetterLanded } from "./bot-engine";
import { K, sha256Hex, updateKvAtomic } from "./store";
import type { Conversation, KvStore } from "./types";

/** Where a waiting run came from: the bot's own schedule, an app or an agent firing one of its triggers, a Recipes heartbeat. */
export type QueuedSource = "schedule" | "app" | "heartbeat";

export interface ScheduledRun {
  /**
   * `<triggerId>@<scheduledAt>` for a schedule; `<caller>/<key>` for an app's or an agent's firing (`app:dev.mini.capital/k1`,
   * its idempotency key or a fire id); `hb:<routine>@<scheduledAt>` for a heartbeat.
   */
  id: string;
  botId: string;
  /** Absent on runs queued before app firings were (a schedule). */
  source?: QueuedSource;
  /** The bot's trigger, when the firing named one ("" for an app's or a heartbeat's words alone). */
  triggerId: string;
  /** The trigger's label (or what the caller called it), for the Work page. */
  label: string;
  /** When the schedule was due, or when the app fired it (unix ms), not when it was looked at. */
  scheduledAt: number;
  queuedAt: number;
  /** Start was requested. Keep the row through queue eviction until it is admitted or dismissed. */
  startRequested?: true;
  /** The app that fired it, as the host verified it (`ctx.actor`); none for an agent. */
  app?: string;
  /** Who it came from in the gate's words (`app:<id>`, `agent`): its words are quoted as theirs when it runs. */
  caller?: string;
  /** The results rule when it was queued (`ask`: what it sends back to anyone but the owner waits for their yes). */
  results?: "free" | "ask";
  /** A heartbeat's routine (Recipes), whose window it is. */
  routine?: string;
}

/** What an app's or a heartbeat's firing asked, kept beside the list (one key each) so the list stays small. */
export interface QueuedFiring {
  triggerId?: string;
  event?: string;
  kind?: string;
  payload?: unknown;
  prompt?: string;
  /** The mode a heartbeat asked for (`agent.ask.v1`'s `mode`): its run on Start is no looser. */
  mode?: "read" | "ask" | "full";
}

/** Most of a bot's own schedule runs kept waiting: the oldest goes first when another is due (the newest firing is the one worth starting). */
export const MAX_SCHEDULED_RUNS = 50;
/** Most app and heartbeat firings kept waiting, apart: they never push the bot's own schedule runs out. */
export const MAX_APP_RUNS = 20;
/** Most firings the rules declined that are remembered. */
export const MAX_DECLINED = 20;

export const scheduleQueueKey = (botId: string) => `bot-sched-queue:${botId}`;
export const queuedFiringKey = (botId: string, id: string) => `bot-sched-firing:${botId}:${id}`.slice(0, 400);
export const declinedKey = (botId: string) => `bot-sched-declined:${botId}`;
export const scheduledRunId = (triggerId: string, scheduledAt: number) => `${triggerId}@${Math.floor(scheduledAt)}`;

const valid = (x: unknown): x is ScheduledRun => !!x && typeof x === "object" && typeof (x as ScheduledRun).id === "string" && typeof (x as ScheduledRun).triggerId === "string" && typeof (x as ScheduledRun).scheduledAt === "number";
const listOf = (cur: unknown): ScheduledRun[] => (Array.isArray(cur) ? cur.filter(valid) : []);
const sourceOf = (r: Pick<ScheduledRun, "source">): QueuedSource => r.source ?? "schedule";

/** Keep requested starts and the newest waiting firings within each source's bound. */
function bounded(list: ScheduledRun[]): ScheduledRun[] {
  const keep = (rows: ScheduledRun[], cap: number) => {
    const requested = rows.filter((row) => row.startRequested);
    return [...requested, ...rows.filter((row) => !row.startRequested).slice(Math.max(0, rows.length - cap))];
  };
  const own = keep(list.filter((x) => sourceOf(x) === "schedule"), MAX_SCHEDULED_RUNS);
  const others = keep(list.filter((x) => sourceOf(x) !== "schedule"), MAX_APP_RUNS);
  return [...own, ...others].sort((a, b) => a.scheduledAt - b.scheduledAt || a.queuedAt - b.queuedAt);
}

/**
 * Keep one firing for its owner's Start. False when it was kept already (the same id). A schedule's id is its trigger and due
 * time; give `id` for any other (an app's names its caller, so two callers never share one). Nothing is written for an id
 * already listed. `firing` (an app's or a heartbeat's) is written first, under the run's id and only where none is (the first
 * firing's words stay, a repeat's never replace them), so a write that stops between the two leaves at most a body nobody
 * lists, which the next firing of that id is listed with.
 */
export async function queueScheduledRun(kv: KvStore, r: Omit<ScheduledRun, "id" | "queuedAt"> & { id?: string }, now = Date.now(), firing?: QueuedFiring): Promise<boolean> {
  const id = (r.id ?? scheduledRunId(r.triggerId, r.scheduledAt)).slice(0, 300);
  if ((await scheduledRuns(kv, r.botId)).some((x) => x.id === id)) return false;
  if (firing) await updateKvAtomic<QueuedFiring>(kv, queuedFiringKey(r.botId, id), (cur) => (cur && typeof cur === "object" ? undefined : firing));
  let added = false, out: ScheduledRun[] = [];
  await updateKvAtomic<unknown[]>(kv, scheduleQueueKey(r.botId), (cur) => {
    const list = listOf(cur);
    out = [];
    if (list.some((x) => x.id === id)) return undefined;
    const item: ScheduledRun = { ...r, id, scheduledAt: Math.floor(r.scheduledAt), label: r.label.slice(0, 120), queuedAt: now };
    const next = bounded([...list, item]);
    if (!next.includes(item)) throw Object.assign(new Error("The Work queue is full of runs with Start requested."), { code: "queue_full" });
    added = true;
    out = list.filter((x) => !next.includes(x));
    return next;
  });
  // the words of one that newer firings pushed out go with it: nothing lists them any more
  for (const x of out) await kv.delete?.(queuedFiringKey(r.botId, x.id)).catch(() => undefined);
  return added;
}

/** The runs waiting for the owner, oldest first. */
export async function scheduledRuns(kv: KvStore, botId: string): Promise<ScheduledRun[]> {
  return listOf(await kv.get(scheduleQueueKey(botId)));
}

/** Claim the waiting row in place before reading its payload. A later Start can pick the same row back up. */
export async function requestQueuedStart(kv: KvStore, botId: string, id: string): Promise<ScheduledRun | undefined> {
  const updated = await updateKvAtomic<unknown[]>(kv, scheduleQueueKey(botId), (cur) => {
    const rows = listOf(cur);
    const row = rows.find((item) => item.id === id);
    if (!row || row.startRequested) return undefined;
    return rows.map((item): ScheduledRun => item === row ? { ...row, startRequested: true } : item);
  });
  return listOf(updated).find((item) => item.id === id);
}

/** What an app's or a heartbeat's waiting firing asked (none for a schedule's, which runs its trigger as configured). */
export async function queuedFiring(kv: KvStore, botId: string, id: string): Promise<QueuedFiring | undefined> {
  const v = await kv.get<QueuedFiring>(queuedFiringKey(botId, id));
  return v && typeof v === "object" ? v : undefined;
}

/** Take one run off the list after admission or dismissal. */
export async function takeScheduledRun(kv: KvStore, botId: string, id: string, queuedAt?: number): Promise<ScheduledRun | undefined> {
  let taken: ScheduledRun | undefined;
  await updateKvAtomic<unknown[]>(kv, scheduleQueueKey(botId), (cur) => {
    const list = listOf(cur);
    taken = list.find((x) => x.id === id && (queuedAt === undefined || x.queuedAt === queuedAt));
    return taken ? list.filter((x) => x.id !== id) : undefined;
  });
  return taken;
}

/** A firing the rules never take: recorded, never run. */
export interface DeclinedRun { id: string; botId: string; source: QueuedSource; triggerId: string; label: string; scheduledAt: number; at: number; app?: string }

/** Record a firing the rules declined, once per id; the newest {@link MAX_DECLINED} are kept. */
export async function recordDeclinedRun(kv: KvStore, r: Omit<DeclinedRun, "at">, now = Date.now()): Promise<boolean> {
  let added = false;
  await updateKvAtomic<unknown[]>(kv, declinedKey(r.botId), (cur) => {
    const list = (Array.isArray(cur) ? cur : []).filter((x): x is DeclinedRun => !!x && typeof (x as DeclinedRun).id === "string");
    if (list.some((x) => x.id === r.id)) return undefined;
    added = true;
    return [...list, { ...r, label: r.label.slice(0, 120), at: now }].slice(-MAX_DECLINED);
  });
  return added;
}

export async function declinedRuns(kv: KvStore, botId: string): Promise<DeclinedRun[]> {
  const cur = await kv.get<unknown[]>(declinedKey(botId));
  return (Array.isArray(cur) ? cur : []).filter((x): x is DeclinedRun => !!x && typeof (x as DeclinedRun).id === "string");
}

/** The last window of one of a bot's schedules this device started (unix ms): the host delivers a trigger's windows in order. */
export const scheduleMarkKey = (botId: string, triggerId: string) => `bot-sched-mark:${botId}:${triggerId}`.slice(0, 400);

/** How far ahead of this device's clock a window may be and still be a real one (the host fires a window up to a second early). */
const MARK_AHEAD_MS = 5_000;

const coversWindow = (mark: unknown, at: number, now: number) => typeof mark === "number" && mark >= at && mark <= now + MARK_AHEAD_MS;

/** A mark stranded in the future after a clock correction does not cover real windows. */
export async function windowMarked(kv: KvStore, key: string, at: number): Promise<boolean> {
  return coversWindow(await kv.get(key), at, Date.now());
}

/** Advance the watermark only after the window is durably queued, admitted, or dismissed. */
export async function markWindow(kv: KvStore, key: string, at: number): Promise<void> {
  await updateKvAtomic<number>(kv, key, (cur) => coversWindow(cur, at, Math.max(Date.now(), at)) ? undefined : at);
}

/** Watermark for a Recipes heartbeat into a chat, separate from trigger ids. */
export const heartbeatMarkKey = (botId: string, routine: string) => `bot-hb-mark:${botId}:${routine}`.slice(0, 400);

/** The mark of the schedule a waiting run's window belongs to (a bot's own schedule's, a heartbeat's routine), if it has one. */
function windowMarkOf(r: ScheduledRun): string | undefined {
  if (sourceOf(r) === "schedule" && r.triggerId) return scheduleMarkKey(r.botId, r.triggerId);
  return sourceOf(r) === "heartbeat" && r.routine ? heartbeatMarkKey(r.botId, r.routine) : undefined;
}

/** Remove a queued firing only after admission or an explicit refusal/dismissal. */
export async function finishQueuedRun(kv: KvStore, r: ScheduledRun): Promise<boolean> {
  const mark = windowMarkOf(r);
  if (mark) await markWindow(kv, mark, r.scheduledAt);
  const removed = await takeScheduledRun(kv, r.botId, r.id, r.queuedAt);
  if (removed) await kv.delete?.(queuedFiringKey(r.botId, r.id)).catch(() => undefined);
  return !!removed;
}

/** A run has the same id on delivery, replay and Start, including across a crash before the watermark write. */
export function scheduledAdmission(kv: KvStore, r: ScheduledRun | (Pick<ScheduledRun, "botId" | "id" | "source" | "scheduledAt"> & { mark: string })) {
  const queued = "queuedAt" in r ? r : undefined;
  const mark = "mark" in r ? r.mark : windowMarkOf(r);
  const source = sourceOf(r);
  const digest = sha256Hex(JSON.stringify([r.botId, source, r.id, mark ? undefined : queued?.queuedAt]));
  const runId = `run_${digest}`;
  const deadLetterId = `dlq_${digest}`;
  const hasRun = async () => (await kv.get<{ conversationId?: string }>(K.run(runId)))?.conversationId === r.botId;
  const hasDurableAdmission = async () => await hasRun() || (source !== "heartbeat" && await deadLetterLanded(kv, deadLetterId));
  // Initial persistence saves the chat first. The transcript can show admission even before the run record exists.
  const hasSavedPrompt = (conv: Conversation) => conv.lastRunId === runId || conv.items.some((item) => item.kind === "run" && item.runId === runId);
  const checkPartialStart = (conv: Conversation) => {
    if (queued && hasSavedPrompt(conv)) {
      throw Object.assign(new Error("The waiting prompt is already saved in the chat. Check the chat before starting it again."), { code: "conflict", detail: { reason: "partially_admitted", id: queued.id } });
    }
  };
  const queuedRun = async () => (await scheduledRuns(kv, r.botId)).find((row) => row.id === r.id);
  const deliveryState = async (conv: Conversation) => {
    if (hasSavedPrompt(conv) || await hasDurableAdmission()) return "duplicate";
    if (conv.bot && await queuedRun()) return "queued";
    return mark && await windowMarked(kv, mark, r.scheduledAt) ? "duplicate" : "new";
  };
  return {
    runId,
    deadLetterId,
    hasDurableAdmission,
    checkPartialStart,
    hasRun,
    deliveryState,
    async checkAdmission(conv: Conversation) {
      if (queued && (await queuedRun())?.queuedAt !== queued.queuedAt) throw Object.assign(new Error("This waiting run was removed."), { code: "queue_gone" });
      if (queued ? await hasDurableAdmission() : await deliveryState(conv) !== "new") {
        throw Object.assign(new Error("This firing was already admitted."), { code: "window_duplicate" });
      }
      checkPartialStart(conv);
    },
    async onAdmitted() {
      if (queued) await finishQueuedRun(kv, queued);
      else if (mark) await markWindow(kv, mark, r.scheduledAt);
    },
  };
}
