// The messages this person has waiting for a time and the ones they saved, over a whole organisation: read when Messages opens, and
// again when any of their devices changed them, or the portal sent one.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Message } from "@mini/types";
import { mini } from "./host";
import { onMissed } from "./missed";
import type { Later, Saved } from "./ownMessages";
import * as api from "./portal";
import { bare } from "./util";

export interface OwnMessages {
  /** Nothing before it is known, and on a portal that has none of this. */
  later?: readonly Later[];
  saved?: readonly Saved[];
  /** What went wrong is thrown by each of these. */
  sendLater: (conversation: string, input: api.LaterInput) => Promise<Later>;
  change: (id: string, to: { body?: string; sendAt?: number }) => Promise<void>;
  sendNow: (id: string) => Promise<Message | null>;
  cancel: (id: string) => Promise<void>;
  save: (conversation: string, message: string, to: { on: boolean; remindAt?: number }) => Promise<void>;
}

type News = { action?: unknown; detail?: unknown };
/** One list: read, read again on `news`, and changed by what the portal answered. An answer asked for before a change is older than it. */
function useOwnList<T extends { id: string }>(on: boolean, read: () => Promise<T[] | null>, news: (e: News, held: readonly T[]) => boolean, account: string, org: string) {
  const [list, setList] = useState<readonly T[] | undefined>();
  const held = useRef(list), turn = useRef(0);
  const put = (next: readonly T[] | undefined) => { held.current = next; setList(next); };
  const load = useCallback(async () => {
    const mine = ++turn.current;
    // It could not be read: what is shown may still be right.
    const got = await read().catch(() => undefined);
    if (mine === turn.current && got !== undefined) put(got ?? undefined);
  }, [read]);
  useEffect(() => {
    put(undefined);
    if (!on) return;
    void load();
    const offs = [
      mini.on?.("portal.event", (e) => { if (e?.account === account && bare(String(e.orgId ?? "")) === org && news(e as News, held.current ?? [])) void load(); }),
      onMissed(account, org, () => void load()),
    ];
    return () => { turn.current++; for (const off of offs) off?.(); };
  }, [on, load]);
  /** The row as it is now, or gone. */
  const set = (id: string, now: T | null) => { turn.current++; put([...(now ? [now] : []), ...(held.current ?? []).filter((x) => x.id !== id)]); void load(); };
  return { list, set };
}

const laterNews = (e: News) => e.action === "message.later";
const savedNews = (e: News, held: readonly Saved[]) =>
  e.action === "message.saved" || (e.action === "message.changed" && held.some((s) => s.id === (e.detail as { message?: unknown } | undefined)?.message));

export function useOwnMessages(account: string, org: string, on: boolean): OwnMessages {
  const later = useOwnList<Later>(on, useCallback(() => api.laterMessages(account, org), [account, org]), laterNews, account, org);
  const saved = useOwnList<Saved>(on, useCallback(() => api.savedMessages(account, org), [account, org]), savedNews, account, org);
  // The same one until a list changed: the open conversation is drawn from it.
  return useMemo(() => ({
    ...(later.list ? { later: later.list } : {}), ...(saved.list ? { saved: saved.list } : {}),
    sendLater: async (conversation, input) => { const now = await api.sendLater(account, org, conversation, input); later.set(now.id, now); return now; },
    change: async (id, to) => { later.set(id, await api.changeLater(account, org, id, to)); },
    sendNow: async (id) => { const m = await api.sendLaterNow(account, org, id); later.set(id, null); return m; },
    cancel: async (id) => { await api.cancelLater(account, org, id); later.set(id, null); },
    save: async (conversation, message, to) => { saved.set(message, await api.saveMessage(account, org, conversation, message, to)); },
  }), [account, org, later.list, saved.list]);
}
