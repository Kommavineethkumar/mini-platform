// The hourly look at other apps for the routines that wait for a day or a sum there (appLooks.ts): the one host entry it needs,
// what it reads, and starting each routine once for each thing. And the things that wait their turn (eventRest.ts), which the
// same look goes on with when nothing else did.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY, type Routine } from "./core";
import { type Told, dayAt, isLookedFor, isTime, lookFor, newTo } from "./appLooks";
import { eventWhen, knownEvent } from "./events";
import type { SentEvent } from "./eventStart";
import { ARM_ACTION } from "./whenHost";

/** The host entry. No routine's id looks like it. */
export const LOOK = "when:apps";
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
  /** Start it for the first thing that waits, if it can take one now. */
  goOn: (ctx: WorkerCtx, id: string) => Promise<unknown>;
}

const codeOf = (e: unknown): string => (e as { code?: string } | null)?.code ?? "";

export function lookHost(d: LookDeps) {
  /** Keep the hourly look while a routine needs it, or something still waits its turn, and only then. */
  async function tick(ctx: WorkerCtx, routines?: Routine[]): Promise<void> {
    const all = routines ?? (await d.routines(ctx));
    const wanted = all.some((r) => r.enabled && isLookedFor(r)) || (await d.keys(ctx, KEY.next)).length > 0;
    const has = (await d.entries(ctx)).get(LOOK)?.enabled === true;
    if (wanted && !has) await ctx.cap("schedule", "set", { id: LOOK, every: LOOK_MINUTES, catchUp: true, action: ARM_ACTION, input: {}, label: "Look for what routines wait for in your apps", enabled: true, pauseAfterFailures: 0 });
    else if (!wanted && has) await ctx.cap("schedule", "remove", { id: LOOK }).catch((e: unknown) => { if (codeOf(e) !== "not_found") throw e; });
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
    const event = r.triggerOnEvent ?? "", key = KEY.appTold + r.id;
    if (!r.enabled || !lookFor(event)?.over || (await d.get<Told>(ctx, key))?.event === event) return;
    const now = Date.now(), got = await asker(ctx, dayAt(now))(event).catch(() => null);
    if (got) await d.set(ctx, key, newTo(event, got.look, got.found, null, now).told);
  }

  /** The look itself. Returns how many routines it looked for. */
  async function look(ctx: WorkerCtx): Promise<number> {
    const routines = await d.routines(ctx), on = routines.filter((r) => r.enabled && isLookedFor(r));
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
        ctx.log("look for a routine failed", r.id, codeOf(e));
        if (!GONE.includes(codeOf(e))) continue;
        const n = ((await d.get<number>(ctx, misses)) ?? 0) + 1;
        if (n < MISSES) { await d.set(ctx, misses, n); continue; }
        await d.del(ctx, misses);
        await d.pause(ctx, r, `${knownEvent(event)?.app ?? "The app"} can’t be asked here, so nothing can tell when ${eventWhen(event)}.`);
      }
    }
    for (const key of await d.keys(ctx, KEY.next)) await Promise.resolve(d.goOn(ctx, key.slice(KEY.next.length))).catch((e: unknown) => ctx.log("next one not started", codeOf(e)));
    await tick(ctx);
    return on.length;
  }

  /** A deleted routine, or one that waits for something else now, leaves nothing behind. */
  async function forget(ctx: WorkerCtx, id: string): Promise<void> {
    await Promise.all([KEY.appTold, KEY.appMisses, KEY.day, KEY.next].map((k) => d.del(ctx, k + id)));
    await tick(ctx);
  }

  return { tick, begin, look, forget };
}
