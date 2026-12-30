// A person's own check-ins from before the newest ones. The list this app keeps on the device holds 200 (service.ts), so that it
// opens quickly and older versions can read it. What a new check-in pushes out of it is put away here, a year to a key and a full year
// to a few, and the calendar, the export and the agent's list read on from there. Versions before 0.42 let those go.
import type { Context, Update } from "./core";
import { bytesOf, keep, key, savedHistory, VALUE_BYTES, type Client } from "./service";

const PAST = "updates-past", YEARS = 30, PARTS = 8;
const yearOf = (at: number): number => new Date(at).getUTCFullYear();
/** The keys of a year. One value holds 1 MB, and what does not fit goes on in the next. */
const namesOf = (year: number): string[] => Array.from({ length: PARTS }, (_, i) => (i ? `${PAST}:${year}:${i + 1}` : `${PAST}:${year}`));
const idOf = (x: unknown): unknown => (x as Partial<Update> | null)?.id;
async function valuesOf(client: Client, c: Context, names: readonly string[]): Promise<unknown[]> {
  const keys = names.map(n => key(c, n)), values = (await client.history?.("getMany", { keys, expectedWorkspace: c.workspace }))?.values;
  if (!values || typeof values !== "object") throw new Error("The earlier check-ins could not be read.");
  return keys.map(k => values[k]);
}
/** Those that can be read. What cannot is left where it is (`putAway` writes it back). */
const readable = (value: unknown): Update[] => (Array.isArray(value) ? value : []).filter((u): u is Update => { try { return savedHistory([u]).length === 1; } catch { return false; } });

/** Puts check-ins away before they leave the list, so that whatever goes wrong they are in one place or the other. */
export async function putAway(client: Client, c: Context, list: readonly Update[]): Promise<void> {
  for (const year of new Set(list.map(u => yearOf(u.createdAt)))) {
    const names = namesOf(year), there = await valuesOf(client, c, names);
    let left = list.filter(u => yearOf(u.createdAt) === year);
    for (const [i, name] of names.entries()) {
      const first = left[0], has = there[i], come = left, ids = new Set<unknown>(come.map(u => u.id));
      if (!first) break;
      // One that is full, and has none of these, is not written again.
      if (Array.isArray(has) && !has.some(x => ids.has(idOf(x))) && bytesOf(has) + bytesOf(first) > VALUE_BYTES) continue;
      await keep(client, c, name, value => {
        if (value !== undefined && value !== null && !Array.isArray(value)) throw new Error("The earlier check-ins could not be read.");
        const old = (value as unknown[] ?? []).filter(x => !ids.has(idOf(x)));
        let bytes = bytesOf(old), n = 0;
        while (n < come.length && (bytes += bytesOf(come[n]) + 1) <= VALUE_BYTES) n++;
        left = come.slice(n);
        return [...come.slice(0, n), ...old];
      });
    }
    if (left.length) throw new Error("There is no more room for earlier check-ins.");
  }
}

/** Everything that was put away before one check-in, newest first. */
export async function pastOwn(client: Client, c: Context, before: Pick<Update, "id" | "createdAt">): Promise<Update[]> {
  if (!client.history || !c.workspace) return [];
  const last = yearOf(before.createdAt), all = (await valuesOf(client, c, Array.from({ length: YEARS }, (_, i) => namesOf(last - i)).flat())).flatMap(readable);
  return [...new Map(all.map(u => [u.id, u])).values()].filter(u => u.createdAt < before.createdAt || (u.createdAt === before.createdAt && u.id < before.id))
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
}

/** Takes the copy of one that was deleted from there as well: one that came back into the list stands in both. */
export async function forget(client: Client, c: Context, u: Pick<Update, "id" | "createdAt">): Promise<void> {
  if (!client.history || !c.workspace) return;
  const names = namesOf(yearOf(u.createdAt)), values = await valuesOf(client, c, names), isIt = (x: unknown): boolean => idOf(x) === u.id;
  for (const [i, name] of names.entries()) { const value = values[i]; if (Array.isArray(value) && value.some(isIt)) await keep(client, c, name, v => Array.isArray(v) ? v.filter(x => !isIt(x)) : v); }
}
