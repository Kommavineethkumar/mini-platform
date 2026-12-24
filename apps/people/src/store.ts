// The person's own store as People's worker uses it (`storage.person`, crates/mini-host/src/personscope.rs): keys and values,
// many at once where the host can.
import type { WorkerCtx } from "@mini/sdk/worker";

const STORE = "storage.person";
/** What was there before a change, under the change's id. */
export const BEFORE = "before/";
/** Keys the host takes in one `getMany`. */
const MANY_KEYS = 500;
/** Calls to the host in flight. */
const IN_FLIGHT = 16;

/** Run `fn` over `items` with a few in flight. The first failure stops new work, and is thrown once what had started is over. */
export async function pool<T>(items: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  const waiting = items[Symbol.iterator]();
  const errors: unknown[] = [];
  await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, items.length) }, async () => {
    // Taken one at a time: no `return` is called on the shared iterator, as a `for of` over it would.
    for (let item = waiting.next(); !item.done; item = waiting.next()) {
      try { await fn(item.value); } catch (e) { errors.push(e); }
      if (errors.length) return;
    }
  }));
  if (errors.length) throw errors[0];
}

export const keysOf = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys: string[] }>(STORE, "list", { prefix })).keys;

export const read = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>(STORE, "get", { key })).value ?? null;

/**
 * Everything People keeps the person typed, imported or pressed for themselves, in the window in front of them: no agent can
 * reach these writes (`callerOf`; a lookup only reads) and nothing is taken from a workspace's own data. That is what `aboutMe` says to the host
 * (personscope.rs, D19): without it a contact could not be saved while an organisation's workspace is open.
 */
export const write = (ctx: WorkerCtx, key: string, value: unknown): Promise<unknown> => ctx.cap(STORE, "set", { key, value, aboutMe: true });
export const erase = (ctx: WorkerCtx, key: string): Promise<unknown> => ctx.cap(STORE, "delete", { key });

/** The host lacks the operation (an older Mini): the only failure a read goes on from. */
const unsupported = (e: unknown) => /has no operation|unknown op/i.test(String((e as Error)?.message ?? e));

/** The stored values of `keys`, many at once; one by one on a Mini whose person storage cannot. A key that is gone is left out. */
export async function readMany(ctx: WorkerCtx, keys: readonly string[]): Promise<Map<string, unknown>> {
  const found = new Map<string, unknown>();
  let many = true;
  for (let i = 0; many && i < keys.length; i += MANY_KEYS) {
    try {
      const { values } = await ctx.cap<{ values: Record<string, unknown> }>(STORE, "getMany", { keys: keys.slice(i, i + MANY_KEYS) });
      for (const [k, v] of Object.entries(values)) if (v !== null) found.set(k, v);
    } catch (e) {
      if (!unsupported(e)) throw e;
      many = false;
    }
  }
  if (!many) await pool(keys, async (k) => { const v = await read(ctx, k); if (v !== null) found.set(k, v); });
  return found;
}
