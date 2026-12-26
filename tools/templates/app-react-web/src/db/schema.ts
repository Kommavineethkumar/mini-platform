// Your tables. Change this file first when the app needs to keep something new.
import { openDb, table, type Schema, type Store } from "./engine.ts";

export interface Item { id: string; name: string; note: string; changed: number }

const tables = {
  items: table<Item>({ needs: ["name"], search: ["name", "note"], defaults: { note: "" } }),
};
export type Tables = typeof tables;

/** A new field with a value in `defaults` needs no step. For any other change raise `version` and say what to do with the rows there are. */
export const schema: Schema<Tables> = {
  version: 1,
  tables,
  // upgrade: { 2: (t) => { for (const i of [...t.items.all()]) t.items.update(i.id, { name: i.name.trim() }); } },
};

export const open = (store: Store, how?: { retry: boolean }) => openDb(schema, store, how);
