import type { KvStore } from "./types";

export function botStateKey(conversationId: string): string {
  return `bot-state:${conversationId}`;
}

export async function readBotState(store: KvStore, conversationId: string): Promise<string | undefined> {
  const value = await store.get<unknown>(botStateKey(conversationId));
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export async function clearBotState(store: KvStore, conversationId: string): Promise<void> {
  const key = botStateKey(conversationId);
  if (store.delete) await store.delete(key);
  else await store.set(key, undefined);
}
