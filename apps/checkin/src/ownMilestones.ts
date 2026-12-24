// Taking a milestone of one's own out of Release gates, and putting it back. Only where this app keeps the list itself, on this
// computer; a team's milestones are closed on the Board. The sign-offs under it stay stored, so putting it back brings them too.
import { personal, type Context, type Milestone } from "./core";
import { key, type Client } from "./service";

/** Change the list as it is stored now. Another window can add one meanwhile; only a confirmed conflict is tried again. */
async function change(client: Client, c: Context, next: (list: Milestone[]) => Milestone[]): Promise<Milestone[]> {
  const k = key(c, "milestones"), expectedWorkspace = c.workspace;
  if (!personal(c) || !client.history || !expectedWorkspace) throw new Error("Only your own milestones can be removed here.");
  for (let attempt = 0; attempt < 5; attempt++) {
    const read = await client.history("getMany", { keys: [k], expectedWorkspace }).catch(() => null);
    const list = read?.values && Object.hasOwn(read.values, k) ? read.values[k] : null;
    if (!Array.isArray(list)) throw new Error("Could not read your milestones. Nothing was changed.");
    const value = next(list as Milestone[]);
    if (value === list) return value;
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: { present: true, value: list }, replacement: { present: true, value },
    }).catch(() => null);
    if (result?.swapped === true) return value;
    if (result?.swapped !== false) throw new Error("Could not confirm the change. Reopen Release gates before trying again.");
  }
  throw new Error("Your milestones kept changing. Try again.");
}

export const removeOwnMilestone = (client: Client, c: Context, id: string): Promise<Milestone[]> =>
  change(client, c, list => (list.some(m => m.id === id) ? list.filter(m => m.id !== id) : list));
/** `at`: where it was in the list. */
export const putBackMilestone = (client: Client, c: Context, m: Milestone, at: number): Promise<Milestone[]> =>
  change(client, c, list => (list.some(x => x.id === m.id) ? list : [...list.slice(0, at), m, ...list.slice(at)]));
