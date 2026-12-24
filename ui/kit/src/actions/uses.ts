// How often each action is used (search.ts), kept in the app's own storage. It is only ever a help: with storage out of reach the
// list opens all the same, and remembers for as long as the app is open.
import { readUses, type Uses } from "./search";

interface Kv { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }
export const USES_KEY = "actions-used";

export function keepUses(kv: () => Kv | undefined): { read(): Promise<Uses>; keep(uses: Uses): void } {
  let known: Uses | null = null;
  return {
    read: async () => (known ??= readUses(await kv()?.get(USES_KEY).catch(() => null))),
    keep: (uses) => { known = uses; void Promise.resolve().then(() => kv()?.set(USES_KEY, uses)).catch(() => {}); },
  };
}
