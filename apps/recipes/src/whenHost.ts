// What is registered with the host for a routine with a `when` (docs/design/recipes-when.md), and starting it when an event on
// Schedule is near. The rules are in whenFire.ts.
//
//   file            the host watches the folder and fires the routine with the files (`schedule/set` with `when`)
//   meeting         the host wakes the routine at the exact minutes; one shared entry (`TICK`) reads Schedule again now and then
//                   while such a routine is on, so an event made, moved or cancelled since is seen
//   download        nothing: the Browser says so (`recipes.trigger.event.v1`)
import type { WorkerCtx } from "@mini/sdk/worker";
import { FIRE_ACTION, KEY, PAUSE_AFTER_FAILURES, type Routine, type RunRecord } from "./core";
import { type EventFacts, FLOOD_REASON, type When } from "./when";
import { type Happened, type Meeting, askSchedule, countStart, dueMeetings, meetingContext, meetingSlots, meetingsIn, slotArgs, stillTold, turnOf } from "./whenFire";

export const ARM_ACTION = "recipes.routine.arm.v1";
/** The one host entry that reads Schedule again. No routine's id looks like it. */
export const TICK = "when:schedule";
const TICK_MINUTES = 10, MINUTE = 60_000;
const EVENTS_LIST = "schedule.events.list.v1";
/** Looks in a row that find no Schedule before its routines are paused: an update takes it away for a moment. */
const MISSES = 3;
export const NO_SCHEDULE = "Schedule is not available here, so nothing can tell when an event starts.";
const OLD_HOST = "This version of Mini can’t watch a folder. Update Mini, then try again.";

type Waiting<K extends When["on"]> = Routine & { when: Extract<When, { on: K }> };
const waitsFor = <K extends When["on"]>(r: Routine | null | undefined, on: K): r is Waiting<K> => r?.when?.on === on;

/** What the worker lends this module: its storage, its routines and its way to run one. */
export interface WhenDeps<Entry> {
  get: <T>(ctx: WorkerCtx, key: string) => Promise<T | null>;
  set: (ctx: WorkerCtx, key: string, value: unknown) => Promise<unknown>;
  del: (ctx: WorkerCtx, key: string) => Promise<unknown>;
  /** Write `next` only if the stored value is still `last`. */
  swap: (ctx: WorkerCtx, key: string, last: unknown, next: unknown) => Promise<boolean>;
  routines: (ctx: WorkerCtx) => Promise<Routine[]>;
  entries: (ctx: WorkerCtx) => Promise<Map<string, Entry>>;
  pause: (ctx: WorkerCtx, r: Routine, reason: string) => Promise<void>;
  /** Run it for this event. Throws, as a scheduled run does, when the run failed. */
  start: (ctx: WorkerCtx, id: string, event: Happened) => Promise<RunRecord>;
  /** Say in its history that it was not started for this, because it is paused. */
  missed: (ctx: WorkerCtx, id: string, facts: EventFacts) => Promise<void>;
  /** Does a pause of all routines (pauseAll.ts) keep back what was to start at `due`? If so, its history says it. */
  held: (ctx: WorkerCtx, r: Routine, due: number, say: () => Promise<boolean>) => Promise<boolean>;
}

const codeOf = (e: unknown): string => (e as { code?: string } | null)?.code ?? "";
const coded = (message: string, code: string) => Object.assign(new Error(message), { code });

export function whenHost<Entry extends { enabled: boolean }>(d: WhenDeps<Entry>) {
  const routineOf = (ctx: WorkerCtx, id: string) => d.get<Routine>(ctx, KEY.routine + id);
  const removeEntry = (ctx: WorkerCtx, id: string) => ctx.cap("schedule", "remove", { id }).catch((e: unknown) => { if (codeOf(e) !== "not_found") throw e; });

  async function set(ctx: WorkerCtx, r: Routine, args: Record<string, unknown>): Promise<Entry> {
    const res = await ctx.cap<{ schedule: Entry }>("schedule", "set", { id: r.id, ...args, action: FIRE_ACTION, input: { routineId: r.id }, label: r.label, enabled: r.enabled, pauseAfterFailures: PAUSE_AFTER_FAILURES });
    return res.schedule;
  }

  /** Schedule's coming events. Null: it is there but could not read them now. Throws when it is not there, or may not be asked. */
  async function meetings(ctx: WorkerCtx, now: number): Promise<Meeting[] | null> {
    try {
      return meetingsIn(await ctx.invoke(EVENTS_LIST, askSchedule(now)));
    } catch (e) {
      if (codeOf(e) === "not_found") throw coded(NO_SCHEDULE, "not_found");
      if (["denied_by_rule", "request_denied", "forbidden", "capability_not_granted"].includes(codeOf(e))) throw coded("Recipes may not read your Schedule, so it can’t tell when an event starts.", codeOf(e));
      return null;
    }
  }

  /** Ask the host for the minutes of the coming events, when they are not the ones it has. `fresh`: ask whatever it has. */
  async function setSlots(ctx: WorkerCtx, r: Waiting<"meeting">, all: Meeting[] | null, now: number, fresh = false): Promise<Entry | undefined> {
    const held = (await d.get<number[]>(ctx, KEY.slots + r.id)) ?? [];
    const coming = held.filter((s) => s > now);
    const slots = all ? meetingSlots(r.when, all, stillTold(await d.get(ctx, KEY.told + r.id), now), now, held) : coming;
    if (!fresh && slots.length === coming.length && slots.every((s, i) => s === coming[i])) return undefined;
    const entry = await set(ctx, r, slotArgs(slots));
    await d.set(ctx, KEY.slots + r.id, slots);
    return entry;
  }

  /**
   * Schedule could not be read at the very minute an event was to start it, and by the next shared look that event may have begun: it
   * is asked again a minute on, until then. The minutes kept stay the events' own, so this ends by itself.
   */
  async function askSoon(ctx: WorkerCtx, r: Waiting<"meeting">, now: number): Promise<void> {
    const held = (await d.get<number[]>(ctx, KEY.slots + r.id)) ?? [], next = Math.floor(now / MINUTE) * MINUTE + MINUTE;
    if (held.some((s) => s <= now && next <= s + Math.min(r.when.before, TICK_MINUTES) * MINUTE + MINUTE)) await set(ctx, r, slotArgs([next, ...held.filter((s) => s > next)]));
  }

  /** Keep the shared look at Schedule while a routine that needs it is on, and only then. */
  async function tick(ctx: WorkerCtx, routines?: Routine[]): Promise<void> {
    const wanted = (routines ?? (await d.routines(ctx))).some((r) => r.enabled && waitsFor(r, "meeting"));
    const has = (await d.entries(ctx)).get(TICK)?.enabled === true;
    if (wanted && !has) await ctx.cap("schedule", "set", { id: TICK, every: TICK_MINUTES, catchUp: false, action: ARM_ACTION, input: {}, label: "Look at Schedule for events about to start", enabled: true, pauseAfterFailures: 0 });
    else if (!wanted && has) await removeEntry(ctx, TICK);
  }

  /** Register a stored routine that has a `when`, on or paused, as it is now. Safe to do again. Undefined: the host holds nothing for it. */
  async function register(ctx: WorkerCtx, r: Routine): Promise<Entry | undefined> {
    if (waitsFor(r, "meeting")) {
      const now = Date.now();
      const entry = await setSlots(ctx, r, r.enabled ? await meetings(ctx, now) : [], now, true);
      await tick(ctx);
      return entry;
    }
    await wasMeeting(ctx, r.id);
    if (!waitsFor(r, "file")) { await removeEntry(ctx, r.id); return undefined; }
    const { folder, match } = r.when;
    try {
      return await set(ctx, r, { when: { folder: `\${workspace}${folder && `/${folder}`}`, ...(match ? { match } : {}) } });
    } catch (e) {
      // A paused one needs no watch: a folder that is gone, or a permission taken back, must not keep it from being paused.
      if (!r.enabled) { await removeEntry(ctx, r.id); return undefined; }
      if (codeOf(e) === "invalid_input" && /exactly one of every/i.test((e as Error).message ?? "")) throw coded(OLD_HOST, "unsupported_role");
      throw e;
    }
  }

  /**
   * Watch its folder from now on, as if it was just turned on. The host counts the times it wakes a routine, and switches off one
   * it wakes more than 12 times in ten minutes: during a pause of all routines those were no starts, so the count begins again.
   * What is in the folder now is not new. The files that come between the two calls would have been kept back as well.
   */
  async function watchAgain(ctx: WorkerCtx, r: Routine): Promise<void> {
    if (!waitsFor(r, "file")) return;
    try { await register(ctx, { ...r, enabled: false }); } finally { await register(ctx, r); }
  }

  /** It waited for an event on Schedule and does not any more: its minutes go, and the shared look when it was the last. */
  async function wasMeeting(ctx: WorkerCtx, id: string): Promise<void> {
    if ((await d.get(ctx, KEY.slots + id)) === null) return;
    await Promise.all([d.del(ctx, KEY.slots + id), d.del(ctx, KEY.told + id)]);
    await tick(ctx);
  }

  /** A deleted routine leaves nothing behind. Its record is already gone. */
  async function forget(ctx: WorkerCtx, id: string): Promise<void> {
    await d.del(ctx, KEY.starts + id);
    await wasMeeting(ctx, id);
  }

  /** The shared look: read Schedule once and move every such routine's minutes. Returns how many there are. */
  async function look(ctx: WorkerCtx): Promise<number> {
    const routines = await d.routines(ctx);
    const on = routines.filter((r): r is Waiting<"meeting"> => r.enabled && waitsFor(r, "meeting"));
    if (!on.length) { await tick(ctx, routines); return 0; }
    const now = Date.now();
    let all: Meeting[] | null;
    try {
      all = await meetings(ctx, now);
      if ((await d.get(ctx, KEY.misses)) !== null) await d.del(ctx, KEY.misses);
    } catch (e) {
      const misses = ((await d.get<number>(ctx, KEY.misses)) ?? 0) + 1;
      await d.set(ctx, KEY.misses, misses);
      if (misses >= MISSES) {
        await d.del(ctx, KEY.misses);
        for (const r of on) await d.pause(ctx, r, (e as Error).message);
      }
      return on.length;
    }
    for (const r of on) await setSlots(ctx, r, all, now).catch((e: unknown) => ctx.log("event minutes not set", codeOf(e)));
    return on.length;
  }

  /**
   * One more start of this routine by something that happened, or false when it is one too many in ten minutes: it is paused
   * then, saying so, because it may be starting itself. (The host counts the files.)
   */
  async function mayStart(ctx: WorkerCtx, r: Routine, by?: { key: string; max: number; within: number; reason: string }): Promise<boolean> {
    const key = KEY.starts + (by ? by.key : r.id);
    for (let i = 0; i < 5; i++) {
      const last = await d.get<number[]>(ctx, key);
      const starts = countStart(last, Date.now(), by?.max, by?.within);
      if (!starts) {
        await d.del(ctx, key);
        await d.pause(ctx, r, by?.reason ?? FLOOD_REASON);
        return false;
      }
      if (await d.swap(ctx, key, last, starts)) return true;
    }
    return false;
  }

  /** Take an event for this routine: true once for each event and start time, whoever asks. */
  async function claim(ctx: WorkerCtx, id: string, m: Meeting, now: number): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
      const last = await d.get<Record<string, number>>(ctx, KEY.told + id);
      if (last && m.key in last) return false;
      if (await d.swap(ctx, KEY.told + id, last, { ...stillTold(last, now), [m.key]: m.start })) return true;
    }
    return false;
  }

  /**
   * The host woke a routine that waits for an event on Schedule. What is due is read from Schedule now, not from the minute it
   * was woken at, so an event moved or cancelled since starts nothing. One whose turn came during a pause of all routines counts
   * as told: it starts nothing when the pause is over either, though it may not have begun. `refresh`: only look at the coming ones again.
   * Undefined: nothing started.
   */
  async function wake(ctx: WorkerCtx, r: Routine, refresh: boolean): Promise<RunRecord | undefined> {
    if (!r.enabled || !waitsFor(r, "meeting")) return undefined;
    const began = Date.now();
    const all = await meetings(ctx, began).catch(() => null); // the shared look says so when Schedule stays away
    let rec: RunRecord | undefined;
    let failed: unknown;
    for (const m of refresh || !all ? [] : dueMeetings(r.when, all, stillTold(await d.get(ctx, KEY.told + r.id), began), began)) {
      // Asked again before each one: a run may take minutes, and the person may have paused it meanwhile.
      const cur = await routineOf(ctx, r.id);
      const event = meetingContext(m, Date.now()), { facts } = event;
      if (!cur?.enabled) { if (cur?.pausedReason) await d.missed(ctx, r.id, facts); continue; }
      if (await d.held(ctx, cur, turnOf(r.when, m), () => claim(ctx, r.id, m, Date.now()))) continue;
      if (!(await claim(ctx, r.id, m, Date.now()))) continue;
      if (!(await mayStart(ctx, cur))) { await d.missed(ctx, r.id, facts); continue; }
      try { rec = await d.start(ctx, r.id, event); } catch (e) { failed ??= e; }
    }
    const cur = await routineOf(ctx, r.id);
    if (cur?.enabled && waitsFor(cur, "meeting")) {
      const now = Date.now(), seen = now - began > 30_000 ? await meetings(ctx, now).catch(() => null) : all;
      await (seen || refresh ? setSlots(ctx, cur, seen, now) : askSoon(ctx, cur, now)).catch((e: unknown) => ctx.log("event minutes not set", codeOf(e)));
    }
    if (failed !== undefined) throw failed;
    return rec;
  }

  return { register, watchAgain, forget, look, mayStart, wake, removeEntry };
}
