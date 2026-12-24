// Chores of one's own that go to the team. Each is on the shared list first, then off the person's own, where Deleted chores still has it
// with its notes: nothing is lost between the two. When one of them stays, all of them do.
import { mini } from "@mini/sdk";
import type { ChoreRow } from "./core";
import { chores } from "./useChores";
import type { Back, Shared } from "./useShared";

export async function shareOwn(rows: readonly ChoreRow[], shared: Shared, reload: () => Promise<unknown>): Promise<{ ids: string[]; back: Back }> {
  const all = await Promise.all(rows.map(async (row) => {
    const { history } = await chores.call("chores.last.v1", { id: row.id, limit: 60 });
    return { ...row, rhythm: `${row.every} ${row.unit}`, months: row.months ?? [], past: { days: history.map((e) => e.date), ...(row.putOff && row.due ? { putOff: row.due } : {}) } };
  }));
  const added = await shared.addMany(all), undos: { action: string; input: unknown }[] = [];
  const back = async (): Promise<void> => {
    try { for (const u of undos.splice(0).reverse()) await mini.call(u.action, u.input); } finally { await reload(); }
    await added.back();
  };
  try { for (const row of rows) undos.push((await chores.call("chores.delete.v1", { id: row.id })).undo); } catch (e) { await back().catch(() => {}); throw e; }
  await reload();
  return { ids: added.ids, back };
}
