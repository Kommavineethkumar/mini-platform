// The sites that Mini keeps nothing of: the person's own list, and what an organisation blocks.
import { NEVER_KV_KEY, readNeverList } from "./core/neverList";
import { mini } from "./mini";
import { blockFor } from "./orgPolicy";

/** The hosts the person told Mini never to keep. Unreadable: nothing is read then. */
export const neverKept = async (): Promise<string[]> => readNeverList((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: NEVER_KV_KEY }))?.value ?? undefined);
export const blockedByOrg = (url: string): boolean => !!blockFor(url);
