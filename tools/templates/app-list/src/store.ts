// A small typed store over `storage.kv`: one key per record, so two writers never overwrite each other's items.
import type { WorkerCtx } from "@mini/sdk/worker";

/** One read brings back at most this many records. The app refuses to add more, so nothing is ever left out without a word. */
export const MAX_RECORDS = 2000;

export interface Store<T extends { id: string }> {
  all(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  put(record: T): Promise<void>;
  remove(id: string): Promise<void>;
}

/** `prefix` keeps one kind of record together ("item:"). `clean` turns stored data into a record, or null to leave it out. */
export function createStore<T extends { id: string }>(ctx: Pick<WorkerCtx, "cap">, prefix: string, clean: (raw: unknown) => T | null): Store<T> {
  return {
    async all() {
      const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: MAX_RECORDS });
      return entries.map((e) => clean(e.value)).filter((r): r is T => r !== null);
    },
    async get(id) {
      const { value } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: prefix + id });
      return clean(value);
    },
    async put(record) { await ctx.cap("storage.kv", "set", { key: prefix + record.id, value: record }); },
    async remove(id) { await ctx.cap("storage.kv", "delete", { key: prefix + id }); },
  };
}
