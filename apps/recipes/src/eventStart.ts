// A routine started because something happened (`recipes.trigger.event.v1`): whose message counts, and what happened, kept
// beside the routine while the host starts the run. Pure but for the key-value calls it is handed.
import type { Creator, EventContext } from "./core";
import type { ChainSoFar } from "./chainStart";
import { within } from "./clock";
import { FINISHED, RECORD, knownEvent } from "./events";

/** `event-waiting:<routineId>`: what happened, for the firing the host is about to make. */
export const EVENT_KEY = "event-waiting:";
/** The host fires within a moment of being asked: one left longer belongs to no firing. */
export const EVENT_FRESH_MS = 120_000;

export interface SentEvent extends EventContext { by: Creator; at: number; /** What ran before, for a run that follows another recipe. */ chain?: ChainSoFar }

const RECIPES_ID = "dev.mini.recipes";

/** Whether this caller's message may start routines. */
export function eventStarts(event: string, actor: { kind?: string; appId?: string } | undefined): boolean {
  if (event === FINISHED || event === RECORD) return false; // only Recipes itself finds these out (chainStart.ts, recordWork.ts)
  if (actor?.kind !== "app") return true;
  if (actor.appId === RECIPES_ID) return false;
  const known = knownEvent(event);
  return !known || known.appId === actor.appId;
}

interface Kv<C> { get<T>(ctx: C, key: string): Promise<T | null>; del(ctx: C, key: string): Promise<unknown> }
/** Is what happened still waiting for its firing? */
export const isFresh = (e: SentEvent | null): boolean => !!e && typeof e.event === "string" && typeof e.at === "number" && within(e.at, Date.now(), EVENT_FRESH_MS);

export const waitingEvent = async <C>(kv: Kv<C>, ctx: C, id: string): Promise<boolean> => isFresh(await kv.get<SentEvent>(ctx, EVENT_KEY + id));

/** What happened, for this firing, taken once. `late`: a firing that can only be for it, however long the host took (the computer slept). */
export async function takeEvent<C>(kv: Kv<C>, ctx: C, id: string, late = false): Promise<SentEvent | undefined> {
  const e = await kv.get<SentEvent>(ctx, EVENT_KEY + id);
  if (e === null) return undefined;
  await kv.del(ctx, EVENT_KEY + id);
  return late || isFresh(e) ? e : undefined;
}
