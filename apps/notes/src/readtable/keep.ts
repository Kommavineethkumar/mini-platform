// Reads and writes this device's list of reading tables (index.ts), one change after another, so two views' changes in a row both stay.
import { mini } from "@mini/sdk";
import { TABLES_KEY, tablesOf, withTable, type TableRecord } from "./index";

export const readTables = async (): Promise<TableRecord[]> => tablesOf(await mini.kv.get(TABLES_KEY));
let last: Promise<unknown> = Promise.resolve();
export function keepTable(noteId: string, change: (was: TableRecord | undefined) => TableRecord | null): Promise<void> {
  const run = last.then(async () => {
    const all = await readTables(), was = all.find((r) => r.noteId === noteId), next = change(was);
    if (next && JSON.stringify(next) !== JSON.stringify(was)) await mini.kv.set(TABLES_KEY, withTable(all, next));
  });
  last = run.catch(() => {});
  return run;
}
