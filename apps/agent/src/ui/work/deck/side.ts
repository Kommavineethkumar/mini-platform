// Which side of a chat is open, Chat or Canvas, for a chat that works by a setup. Kept for each chat; a new one begins as the last was left.
import { useEffect, useState } from "preact/hooks";
import type { Controller } from "../../controller";

const KEY = "ui:chat-sides", MAX = 200;
export type Side = "chat" | "canvas";
let kept: Record<string, Side> | undefined;
const listeners = new Set<() => void>();

const keep = (c: Controller, key: string, s: Side): void => {
  const { [key]: _was, ...rest } = kept ?? {};
  kept = Object.fromEntries([...Object.entries(rest).slice(-MAX), [key, s]]) as Record<string, Side>;
  for (const fn of listeners) fn();
  void Promise.resolve(c.store.kv.set(KEY, kept)).catch(() => { /* kept until the page closes */ });
};
const load = async (c: Controller): Promise<void> => {
  if (kept) return;
  const v = await Promise.resolve(c.store.kv.get<unknown>(KEY)).catch(() => undefined);
  kept ??= typeof v === "object" && v ? (v as Record<string, Side>) : {};
};
/** Sets the side of a chat before it is opened from somewhere else. */
export async function turnTo(c: Controller, chat: string, side: Side): Promise<void> { await load(c); keep(c, chat, side); }

export function useSide(c: Controller, chat: string | undefined, can: boolean): [Side, (s: Side) => void] {
  const [, again] = useState(0), key = chat ?? "new";
  useEffect(() => {
    const fn = () => again((n) => n + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  useEffect(() => { if (can && !kept) void load(c).then(() => again((n) => n + 1)); }, [can]);
  // The first message made the chat: it stays on the side it was written on.
  useEffect(() => { if (can && chat && kept && !kept[chat] && kept.new) keep(c, chat, kept.new); }, [chat, can]);
  const side = can ? kept?.[key] ?? (chat ? "chat" : kept?.new) ?? "chat" : "chat";
  return [side, (s) => { keep(c, key, s); }];
}
