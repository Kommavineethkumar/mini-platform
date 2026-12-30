// The hourly look at other apps for the routines that wait for a day or a sum there (appLooks.ts): the one host entry it needs,
// what it reads, and starting each routine once for each thing. And the things that wait their turn (eventRest.ts), which the
// same look goes on with when nothing else did. An app the person made is looked at the same way, more often, by an entry of its
// own (recordWork.ts): somebody just changed something there, where a day comes only once.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY, type Routine } from "./core";
import { type Told, dayAt, isLookedFor, isTime, lookFor, newTo } from "./appLooks";
import { eventWhen, knownEvent } from "./events";
import { HELD_KEY } from "./pageChange";
import type { SentEvent } from "./eventStart";
import { LOOK_EVERY, readRecordStart } from "./recordStart";
import { beginRecord, isRecordRoutine, lookForRecord, sentRecord } from "./recordWork";
import { ARM_ACTION } from "./whenHost";

/** The host entries: for Mini's own apps, and for the ones the person made. No routine's id looks like them. */
export const LOOK = "when:apps";
export const LOOK_MADE = "when:made";
const LOOK_MINUTES = 60;
/** Looks in a row that an app refuses, or that find none, before its routines are paused: an update takes it away for a moment. */
const MISSES = 3;
const GONE = ["not_found", "denied_by_rule", "request_denied", "forbidden", "capability_not_granted"];

export interface LookDeps {
  get: <T>(ctx: WorkerCtx, key: string) => Promise<T | null>;
  set: (ctx: WorkerCtx, key: string, value: unknown) => Promise<unknown>;
  del: (ctx: WorkerCtx, key: string) => Promise<unknown>;
  keys: (ctx: WorkerCtx, prefix: string) => Promise<string[]>;
  /** Write `next` only if the stored value is still `last`. */
  swap: (ctx: WorkerCtx, key: string, last: unknown, next: unknown) => Promise<boolean>;
  routines: (ctx: WorkerCtx) => Promise<Routine[]>;
  entries: (ctx: WorkerCtx) => Promise<Map<string, { enabled: boolean }>>;
  pause: (ctx: WorkerCtx, r: Routine, reason: string) => Promise<void>;
  /** Start it for this, or keep it for its turn. */
  offer: (ctx: WorkerCtx, r: Routine, sent: SentEvent) => Promise<unknown>;
  /** So many records at once are not run for one by one. Answers whether one run without any of them does. */
  crowd: (ctx: WorkerCtx, r: Routine, what: string) => Promise<boolean>;
  /** Start it for the first thing that waits, if it can take one now. */
  goOn: (ctx: WorkerCtx, id: string) => Promise<unknown>;
}

const codeOf = (e: unknown): string => (e as { code?: string } | null)?.code ?? "";

export function lookHost(d: LookDeps) {
  /** The routines something waits for: an app's event, or a page that changed while a run was going (`event-next:<routine>:<page>`). */
  const waiting = async (ctx: WorkerCtx): Promise<string[]> => [...new Set([
    ...(await d.keys(ctx, KEY.next)).map((k) => k.slice(KEY.next.length)), ...(await d.keys(ctx, HELD_KEY)).map((k) => k.slice(HELD_KEY.length).split(":")[0] ?? ""),
  ])];

  /** Keep each look while a routine needs it, the hourly one also while something still waits its turn, and only then. */
  async function tick(ctx: WorkerCtx, routines?: Routine[]): Promise<void> {
    const on = (routines ?? (await d.routines(ctx))).filter((r) => r.enabled && isLookedFor(r)), made = on.filter(isRecordRoutine);
    const entries = await d.entries(ctx);
    const keep = async (id: string, wanted: boolean, every: number, input: { id?: string }, label: string) => {
      const has = entries.get(id)?.enabled === true;
      if (wanted && !has) await ctx.cap("schedule", "set", { id, every, catchUp: true, action: ARM_ACTION, input, label, enabled: true, pauseAfterFailures: 0 });
      else if (!wanted && has) await ctx.cap("schedule", "remove", { id }).catch((e: unknown) => { if (codeOf(e) !== "not_found") throw e; });
    };
    await keep(LOOK, on.length > made.length || (await waiting(ctx)).length > 0, LOOK_MINUTES, {}, "Look for what routines wait for in your apps");
    await keep(LOOK_MADE, made.length > 0, LOOK_EVERY, { id: LOOK_MADE }, "Look for what routines wait for in the apps you made");
  }

  /** What the app says for this event, asked once a look. Null: it can't say now. */
  const asker = (ctx: WorkerCtx, day: string) => {
    const asked = new Map<string, Promise<unknown>>();
    return async (event: string) => {
      const look = lookFor(event);
      if (!look) return null;
      const key = JSON.stringify([look.action, look.input]);
      const answer = asked.get(key) ?? Promise.resolve(ctx.invoke(look.action, look.input));
      asked.set(key, answer);
      return { look, found: look.find(await answer, day) };
    };
  };

  /** A routine that begins to wait: what is over already is no news to it. What it can't ask now, the first look does. */
  async function begin(ctx: WorkerCtx, r: Routine): Promise<void> {
    await beginRecord(ctx, r, d).catch((e: unknown) => ctx.log("made app not looked at", codeOf(e)));
    const event = r.triggerOnEvent ?? "", key = KEY.appTold + r.id;
    if (!r.enabled || !lookFor(event)?.over || (await d.get<Told>(ctx, key))?.event === event) return;
    const now = Date.now(), got = await asker(ctx, dayAt(now))(event).catch(() => null);
    if (got) await d.set(ctx, key, newTo(event, got.look, got.found, null, now).told);
  }

  /** An app that can't be asked: gone for good after a few looks, and then its routine is paused. */
  async function missed(ctx: WorkerCtx, r: Routine, e: unknown, why: string): Promise<void> {
    ctx.log("look for a routine failed", r.id, codeOf(e));
    if (!GONE.includes(codeOf(e))) return;
    const misses = KEY.appMisses + r.id, n = ((await d.get<number>(ctx, misses)) ?? 0) + 1;
    if (n < MISSES) { await d.set(ctx, misses, n); return; }
    await d.del(ctx, misses);
    await d.pause(ctx, r, why);
  }

  /** What waits its turn goes on, when nothing else did: the run it waited for was cut off by Mini closing, say. */
  const goOnAll = async (ctx: WorkerCtx) => {
    for (const id of await waiting(ctx)) await Promise.resolve(d.goOn(ctx, id)).catch((e: unknown) => ctx.log("next one not started", codeOf(e)));
  };

  /** The look at the apps the person made. Returns how many routines it looked for. */
  async function lookMade(ctx: WorkerCtx): Promise<number> {
    const on = (await d.routines(ctx)).filter((r) => r.enabled && isRecordRoutine(r));
    // All of them look before any starts: what one's steps change is then no part of what another one finds.
    const found: (() => Promise<unknown>)[] = [];
    for (const r of on) {
      const start = readRecordStart(r.record), misses = KEY.appMisses + r.id;
      try {
        const { sent, many } = await lookForRecord(ctx, r, d);
        if ((await d.get(ctx, misses)) !== null) await d.del(ctx, misses);
        if (many && start) found.push(async () => { if (await d.crowd(ctx, r, `${many} ${start.many}`)) await d.offer(ctx, r, sentRecord(start, {})); });
        for (const s of sent) found.push(() => d.offer(ctx, r, { ...s, at: Date.now() }));
      } catch (e) { await missed(ctx, r, e, start ? `${start.app} isn’t here, or no longer keeps ${start.many}.` : "What it waits for can’t be read any more. Pick it again."); }
    }
    for (const start of found) await start().catch((e: unknown) => ctx.log("routine not started", codeOf(e)));
    await goOnAll(ctx);
    await tick(ctx);
    return on.length;
  }

  /** The look at Mini's own apps. Returns how many routines it looked for. */
  async function look(ctx: WorkerCtx): Promise<number> {
    const routines = await d.routines(ctx), on = routines.filter((r) => r.enabled && lookFor(r.triggerOnEvent));
    const now = Date.now(), ask = asker(ctx, dayAt(now));
    for (const r of on) {
      const event = r.triggerOnEvent as string, told = KEY.appTold + r.id, misses = KEY.appMisses + r.id;
      try {
        const rule = lookFor(event);
        if (!rule || !isTime(rule, now)) continue;
        const got = await ask(event);
        if ((await d.get(ctx, misses)) !== null) await d.del(ctx, misses);
        const kept = await d.get<Told>(ctx, told), n = got && newTo(event, got.look, got.found, kept, now);
        // Kept first: a look cut short leaves one out and never starts one twice.
        if (!n?.changed || !(await d.swap(ctx, told, kept, n.told))) continue;
        const { appId = "" } = knownEvent(event) ?? {};
        for (const f of n.fresh) await d.offer(ctx, r, { event, payload: f.payload, from: `app:${appId}`, by: `app:${appId}`, at: Date.now() });
      } catch (e) {
        await missed(ctx, r, e, `${knownEvent(event)?.app ?? "The app"} can’t be asked here, so nothing can tell when ${eventWhen(event)}.`);
      }
    }
    await goOnAll(ctx);
    await tick(ctx);
    return on.length;
  }

  /** A deleted routine, or one that waits for something else now, leaves nothing behind. */
  async function forget(ctx: WorkerCtx, id: string): Promise<void> {
    await Promise.all([KEY.appTold, KEY.appMisses, KEY.recordLook, KEY.day, KEY.next].map((k) => d.del(ctx, k + id)));
    await tick(ctx);
  }

  return { tick, begin, look, lookMade, forget };
}
