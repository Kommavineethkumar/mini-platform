// The team's list as this device last read it, for the morning reminder: a worker can not open a room, but the SDK keeps a copy of each
// room in the app's own storage. The copy does not say who this person is there, so the view keeps that beside it when a room opens.
import type { WorkerCtx } from "@mini/sdk/worker";
import { addDays, isDay } from "./days";

/** Who I am in a workspace or project, by its key, and the day its list was last opened here. */
const ME = "me:";
/** A list nobody opened here for this long says nothing any more: the person may have left, and what it says is old. */
const STALE_DAYS = 30;

type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
interface Kept { key: string; value: unknown }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export const keepMe = (cap: Cap, scope: string, id: string, today: string): Promise<unknown> => cap("storage.kv", "set", { key: ME + scope, value: { v: 1, id, on: today } });

export interface Copy<T> { me: string; entries: { id: string; value: T; seq: number; by: string; at: number }[] }
/** The room of that name in this workspace and those of its projects it was opened in lately: Mini keeps each workspace's storage apart.
 *  One that was closed to this person is left out. */
export async function readCopies<T>(ctx: WorkerCtx, room: string, problemOf: (id: string, value: unknown) => string | null, today: string): Promise<Copy<T>[]> {
  const under = async (prefix: string) => (await ctx.cap<{ entries: Kept[] }>("storage.kv", "getPrefix", { prefix, limit: 2000 })).entries;
  const places = (await under(ME)).flatMap(({ key, value: v }) => (isObj(v) && typeof v.id === "string" && v.id && isDay(v.on) && v.on >= addDays(today, -STALE_DAYS) ? [{ scope: key.slice(ME.length), me: v.id }] : []));
  return (await Promise.all(places.map(async ({ scope, me }): Promise<Copy<T>[]> => {
    const at = `collab/v1/t/${scope}/${room}`, [{ values }, kept] = await Promise.all([
      ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: [`${at}/meta`, `${at}/access-removed`] }), under(`${at}/e/`),
    ]);
    if (!values[`${at}/meta`] || values[`${at}/access-removed`] === true) return [];
    return [{ me, entries: kept.flatMap(({ key, value: e }) => {
      const id = key.slice(at.length + 3);
      return isObj(e) && e.tomb !== true && typeof e.seq === "number" && typeof e.by === "string" && typeof e.at === "number" && problemOf(id, e.value) === null
        ? [{ id, value: e.value as T, seq: e.seq, by: e.by, at: e.at }] : [];
    }) }];
  }))).flat();
}
