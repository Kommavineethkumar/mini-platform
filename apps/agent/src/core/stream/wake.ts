// Waking Stream companions, inside the Agent app alone. The Notes app emits no event other apps can hear, and the host's
// `/api/v1/app-events` only reaches the app that sent it, so Stream does not wait to be told about a new note:
// - the composer, right after posting, asks the worker to wake every companion for that one entry;
// - the Agent's own host schedule (`STREAM_SWEEP_SCHEDULE_ID`, every `STREAM_SWEEP_MINUTES`) sweeps the workspace's notes for
//   ones made since each companion's cursor, so captures from Lasso, the Browser or the Notes app are answered too.
// Both reach the worker as `agent.bot.trigger.v1` with `event: STREAM_SWEEP_EVENT`, from the Agent itself, and fire each
// companion's own `stream.entry` trigger through `fireBotTrigger` with the entry as its (untrusted) payload and a key per
// (companion, note). A run's final answer is captured here, not written by the bot: PASS keeps nothing.
// No host contract changes: the schedule is the Agent's existing `schedule` capability firing one of its own actions.
import { updateKv } from "../store";
import type { BotTriggerInput, Conversation, KvStore } from "../types";
import {
  REPLIES_KEY, STREAM_SWEEP_EVENT, STREAM_SWEEP_MINUTES, STREAM_SWEEP_SCHEDULE_ID, SWEEP_KEY, SWEEP_LEASE_KEY, SWEEP_LEASE_MS,
  addReply, companionAwake, entryPayload, firingFor, isCompanion, markSeen, planSweep, readReplies, readSweepState, replyFrom, retryLater,
  type EntryPayload, type Firing, type SweepState,
} from "./companions";

/** A note as a sweep reads it. */
export interface NoteRow {
  id: string;
  body: string;
  createdAt: number;
}

/** What firing one companion's trigger came to (the parts of `agent.bot.trigger.v1`'s answer used here). */
export interface FireResult {
  fired?: boolean;
  runId?: string;
  text?: string;
  reason?: string;
  duplicate?: boolean;
}

export interface WakeDeps {
  kv: KvStore;
  /** Every bot on this device, read in full. */
  bots: () => Promise<readonly Conversation[]>;
  /** The workspace's notes as entries, or null when they could not be read now. */
  listNotes: () => Promise<readonly NoteRow[] | null>;
  /** Fire one companion's trigger (the worker's `fireBotTrigger`, as the Agent itself). */
  fire: (input: BotTriggerInput) => Promise<FireResult>;
  now?: () => number;
  /** Stop making new firings this close to the call's deadline. */
  deadlineAt?: number;
  log?: (...a: unknown[]) => void;
}

export interface WakeResult {
  companions: number;
  fired: number;
  replies: number;
  /** Why nothing was swept: no companion, the notes could not be read, or another sweep holds the lease. */
  reason?: "no_companions" | "notes_unreadable" | "busy";
}

/** Time a firing needs before the call's deadline: a companion's run is short, but never cut off half way. */
const DEADLINE_MARGIN_MS = 120_000;

type Lease = { id: string; until: number };

/** Take the sweep's lease for `ms`, unless another sweep holds one that has not run out. */
async function takeLease(kv: KvStore, now: number, ms = SWEEP_LEASE_MS): Promise<string | null> {
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const v = await updateKv<Lease>(kv, SWEEP_LEASE_KEY, (cur) => (typeof cur?.until === "number" && cur.until > now ? undefined : { id, until: now + ms }));
    return v?.id === id ? id : null;
  } catch {
    return null;
  }
}

async function dropLease(kv: KvStore, id: string): Promise<void> {
  await updateKv<Lease>(kv, SWEEP_LEASE_KEY, (cur) => (cur?.id === id ? { id, until: 0 } : undefined)).catch(() => undefined);
}

/**
 * Wake the companions: for `entry` alone (the composer's post), or for every note made since each companion's cursor (a
 * sweep, under its lease). Each firing goes through `deps.fire`; a final answer that says something is kept as the entry's
 * reply (`REPLIES_KEY`); the cursor remembers what was answered, so the next sweep skips it.
 */
export async function wakeCompanions(deps: WakeDeps, o: { entry?: EntryPayload } = {}): Promise<WakeResult> {
  const now = deps.now ?? Date.now;
  const companions = (await deps.bots()).filter((b) => isCompanion(b));
  if (!companions.length) return { companions: 0, fired: 0, replies: 0, reason: "no_companions" };
  const lease = o.entry ? null : await takeLease(deps.kv, now());
  if (!o.entry && !lease) return { companions: companions.length, fired: 0, replies: 0, reason: "busy" };
  try {
    const listed: readonly NoteRow[] | null = o.entry ? [{ id: o.entry.noteId, body: o.entry.text, createdAt: o.entry.createdAt }] : await deps.listNotes();
    if (!listed) return { companions: companions.length, fired: 0, replies: 0, reason: "notes_unreadable" };
    const entries = listed.filter((e) => e.body.trim());
    const createdOf = new Map(listed.map((e) => [e.id, e.createdAt]));
    const byId = new Map(companions.map((b) => [b.id, b]));
    // the plan is made under the cursors as they are now; the cursors it starts or moves are written before anything fires
    let plan: { firings: Firing<NoteRow>[]; state: SweepState } | undefined;
    await updateKv<unknown>(deps.kv, SWEEP_KEY, (cur) => {
      plan = planSweep(companions.map((b) => ({ id: b.id, createdAt: b.createdAt, awake: companionAwake(b) })), entries, readSweepState(cur), now());
      // a targeted wake never drops the cursor of a companion it was not given: it starts from the stored ones
      return o.entry ? { ...readSweepState(cur), ...plan.state } : plan.state;
    });
    let fired = 0;
    let replies = 0;
    for (const f of plan?.firings ?? []) {
      if (deps.deadlineAt !== undefined && now() > deps.deadlineAt - DEADLINE_MARGIN_MS) break;
      const bot = byId.get(f.botId)!;
      const payload = entryPayload(f.entry);
      const input = firingFor(bot, payload);
      if (!input) continue;
      let res: FireResult;
      try {
        res = await deps.fire(input);
      } catch (e) {
        deps.log?.("stream companion did not run", bot.id, e instanceof Error ? e.message : String(e));
        res = { reason: "error" };
      }
      if (res.fired) fired++;
      if (res.fired && res.runId) {
        const reply = replyFrom(res.text, { noteId: payload.noteId, botId: bot.id, botName: bot.title, runId: res.runId, at: now() });
        if (reply) {
          await updateKv<unknown>(deps.kv, REPLIES_KEY, (cur) => addReply(readReplies(cur), reply)).catch((e) => deps.log?.("stream reply not kept", bot.id, String(e)));
          replies++;
        }
      }
      if (retryLater(res.reason)) continue;
      await updateKv<unknown>(deps.kv, SWEEP_KEY, (cur) => {
        const st: SweepState = readSweepState(cur);
        const c = st[bot.id];
        if (!c) return undefined;
        return { ...st, [bot.id]: markSeen(c, payload.noteId, payload.createdAt, (id) => createdOf.get(id)) };
      }).catch(() => undefined);
    }
    return { companions: companions.length, fired, replies };
  } finally {
    if (lease) await dropLease(deps.kv, lease);
  }
}

// ---------------------------------------------------------------- the sweep's host schedule

/** The host entry that sweeps (the `schedule` capability's `set` arguments). */
export const sweepSchedule = (): Record<string, unknown> => ({
  id: STREAM_SWEEP_SCHEDULE_ID,
  action: "agent.bot.trigger.v1",
  input: { event: STREAM_SWEEP_EVENT },
  label: "Stream companions look for new notes",
  enabled: true,
  every: STREAM_SWEEP_MINUTES,
});

/** Whether the sweep should run: the Stream lab is on and at least one companion is awake. */
export const sweepWanted = (streamOn: boolean, bots: readonly Conversation[]): boolean => streamOn && bots.some((b) => isCompanion(b) && companionAwake(b));

type Cap = (op: "list" | "set" | "remove", args: Record<string, unknown>) => Promise<unknown>;

/** Set or remove the sweep's host entry to match `wanted`; an entry already as wanted is not written again. */
export async function syncSweepSchedule(cap: Cap, wanted: boolean): Promise<"set" | "removed" | "kept"> {
  const listed = (await cap("list", {})) as { schedules?: { id?: string; enabled?: boolean; action?: string; input?: { event?: string }; spec?: { kind?: string; minutes?: number } }[] } | undefined;
  const have = listed?.schedules?.find((e) => e?.id === STREAM_SWEEP_SCHEDULE_ID);
  if (!wanted) {
    if (!have) return "kept";
    await cap("remove", { id: STREAM_SWEEP_SCHEDULE_ID });
    return "removed";
  }
  if (have && have.enabled && have.action === "agent.bot.trigger.v1" && have.input?.event === STREAM_SWEEP_EVENT && have.spec?.kind === "every" && have.spec.minutes === STREAM_SWEEP_MINUTES) return "kept";
  await cap("set", sweepSchedule());
  return "set";
}
