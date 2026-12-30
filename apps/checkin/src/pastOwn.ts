// A person's own check-ins from before the newest ones. The list this app keeps on the device holds 200 (service.ts), so that it
// opens quickly and older versions can read it. What a new check-in pushes out of it is put away here, a year to a key, and the
// calendar, the export and the agent's list read on from there. Versions before 0.42 let those go.
import type { Context, Update } from "./core";
import { keep, key, savedHistory, type Client } from "./service";

const PAST = "updates-past", YEARS = 30;
const yearOf = (at: number): number => new Date(at).getUTCFullYear();
const nameOf = (year: number): string => `${PAST}:${year}`;
/** Those that can be read. What cannot is left where it is (`putAway` writes it back). */
const readable = (value: unknown): Update[] => (Array.isArray(value) ? value : []).filter((u): u is Update => { try { return savedHistory([u]).length === 1; } catch { return false; } });

/** Puts check-ins away before they leave the list, so that whatever goes wrong they are in one place or the other. */
export async function putAway(client: Client, c: Context, list: readonly Update[]): Promise<void> {
  for (const year of new Set(list.map(u => yearOf(u.createdAt)))) await keep(client, c, nameOf(year), value => {
    if (value !== undefined && value !== null && !Array.isArray(value)) throw new Error("The earlier check-ins could not be read.");
    const come = list.filter(u => yearOf(u.createdAt) === year), ids = new Set<unknown>(come.map(u => u.id));
    return [...come, ...(value as unknown[] ?? []).filter(u => !ids.has((u as Partial<Update> | null)?.id))];
  });
}

/** Everything that was put away before one check-in, newest first. */
export async function pastOwn(client: Client, c: Context, before: Pick<Update, "id" | "createdAt">): Promise<Update[]> {
  if (!client.history || !c.workspace) return [];
  const last = yearOf(before.createdAt), keys = Array.from({ length: YEARS }, (_, i) => key(c, nameOf(last - i)));
  const values = (await client.history("getMany", { keys, expectedWorkspace: c.workspace }))?.values;
  if (!values || typeof values !== "object") throw new Error("The earlier check-ins could not be read.");
  return keys.flatMap(k => readable(values[k])).filter(u => u.createdAt < before.createdAt || (u.createdAt === before.createdAt && u.id < before.id))
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
}

/** Takes the copy of one that was deleted from there as well: one that came back into the list stands in both. */
export async function forget(client: Client, c: Context, u: Pick<Update, "id" | "createdAt">): Promise<void> {
  if (!client.history || !c.workspace) return;
  const name = nameOf(yearOf(u.createdAt)), k = key(c, name), isIt = (x: unknown): boolean => (x as Partial<Update> | null)?.id === u.id;
  const value = (await client.history("getMany", { keys: [k], expectedWorkspace: c.workspace }))?.values?.[k];
  if (Array.isArray(value) && value.some(isIt)) await keep(client, c, name, v => Array.isArray(v) ? v.filter(x => !isIt(x)) : v);
}
