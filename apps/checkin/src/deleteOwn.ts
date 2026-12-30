// Deleting one of your own check-ins, and putting it back. Only in a workspace that is the person's own, where this app keeps the
// list on this device and nobody else reads it: what is posted to a shared project has been read and answered by others.
import { personal, type Context, type Update } from "./core";
import { forget, pastOwn } from "./pastOwn";
import { key, OWN_LISTED, savedHistory, type Client } from "./service";

/** Change the list as it is stored now. Another window can post meanwhile; only a confirmed conflict is tried again. */
async function change(client: Client, c: Context, next: (list: Update[]) => Update[], first?: () => Promise<void>): Promise<void> {
  const k = key(c, "updates"), expectedWorkspace = c.workspace;
  if (!personal(c) || !client.history || !expectedWorkspace) throw new Error("Only your own check-ins on this device can be deleted.");
  for (let attempt = 0; attempt < 5; attempt++) {
    const read = await client.history("getMany", { keys: [k], expectedWorkspace }).catch(() => null);
    const list = read?.values && Object.hasOwn(read.values, k) ? savedHistory(read.values[k]) : null;
    if (!list) throw new Error("Could not read your check-ins. Nothing was changed.");
    const kept = next(list), last = kept.at(-1);
    if (kept === list) return;
    await first?.();
    // A full list stays full while there are earlier ones: a shorter one says that nothing came before it, and what was marked in or
    // shown with those would count as taken back.
    const value = last && list.length >= OWN_LISTED && kept.length < OWN_LISTED ? [...kept, ...(await pastOwn(client, c, last)).slice(0, OWN_LISTED - kept.length)] : kept;
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: { present: true, value: list }, replacement: { present: true, value },
    }).catch(() => null);
    if (result?.swapped === true) return;
    if (result?.swapped !== false) throw new Error("Could not confirm the change. Check the list before trying again.");
  }
  throw new Error("Your check-ins kept changing. Try again.");
}

/** `list` with `u` where its time puts it, newest first; the same list when it is there already. */
export function withUpdate(list: Update[], u: Update): Update[] {
  if (list.some(x => x.id === u.id)) return list;
  const at = list.findIndex(x => x.createdAt < u.createdAt);
  return at < 0 ? [...list, u] : [...list.slice(0, at), u, ...list.slice(at)];
}

/** Take a check-in out as it was read. One changed since in another window is left alone; one already gone is what was asked. */
export const deleteOwn = (client: Client, c: Context, was: Update): Promise<void> => change(client, c, list => {
  const now = list.find(u => u.id === was.id);
  if (!now) return list;
  if (now.body !== was.body || now.health !== was.health) throw new Error("This check-in was changed somewhere else. It was not deleted.");
  return list.filter(u => u.id !== was.id);
}, () => forget(client, c, was));

export const putBackOwn = (client: Client, c: Context, was: Update): Promise<void> => change(client, c, list => withUpdate(list, was));
