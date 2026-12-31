// Chores of one's own that go to the team. Each is on the shared list first, then off the person's own, where Deleted chores still has it
// with its notes: nothing is lost between the two. When one of them stays, all of them do.
import { mini } from "@mini/sdk";
import type { ChoreRow } from "./core";
import { lastOn, readDayWords } from "./fixed";
import { MOVED } from "./shared";
import { chores } from "./useChores";
import type { Back, Shared } from "./useShared";

/** The shared chore that one's own became, for a link that was made before. */
export const movedTo = async (own: string): Promise<string | null> => {
  const { value } = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: MOVED + own });
  return typeof value === "string" ? value : null;
};

export async function shareOwn(rows: readonly ChoreRow[], shared: Shared, reload: () => Promise<unknown>): Promise<{ ids: string[]; back: Back }> {
  const all = await Promise.all(rows.map(async (row) => {
    const { history } = await chores.call("chores.last.v1", { id: row.id, limit: 60 });
    // One put off is due on another day than the one it keeps, and stays put off from that.
    const keeps = row.onDay && readDayWords(row.onDay, row.unit), from = keeps && !row.lastDone && row.due ? ` from ${lastOn(keeps, row.due)}` : "";
    return { ...row, rhythm: `${row.every} ${row.unit}${row.onDay ? ` on ${row.onDay}${from}` : ""}`, months: row.months ?? [], past: { days: history.map((e) => e.date), ...(row.putOff && row.due ? { putOff: row.due } : {}) } };
  }));
  const added = await shared.addMany(all), undos: { action: string; input: unknown }[] = [];
  const back = async (): Promise<void> => {
    try { for (const u of undos.splice(0).reverse()) await mini.call(u.action, u.input); } finally { await reload(); }
    await added.back();
  };
  try { for (const row of rows) undos.push((await chores.call("chores.delete.v1", { id: row.id })).undo); } catch (e) { await back().catch(() => {}); throw e; }
  // Without it only links that were made before are lost.
  await Promise.all(rows.map((row, i) => mini.cap("storage.kv", "set", { key: MOVED + row.id, value: added.ids[i] }))).catch(() => {});
  await reload();
  return { ids: added.ids, back };
}
