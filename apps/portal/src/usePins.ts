// The messages pinned to the top of one open conversation: read with it, followed live, and changed for everyone in it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "./host";
import * as api from "./portal";
import { bare } from "./util";

export interface Pins {
  /** The newest first. */
  list: readonly api.Pin[];
  /** Pins a message or takes it off, for everyone; what went wrong is thrown. Absent where this person may not. */
  set?: (message: string, on: boolean) => Promise<void>;
}

export function usePins({ account, org, conversation, ready }: { account: string; org: string; conversation: string; ready: boolean }): Pins {
  const [got, setGot] = useState<{ canPin: boolean; pins: readonly api.Pin[] }>({ canPin: false, pins: [] });
  const held = useRef(got.pins);
  held.current = got.pins;
  // An answer asked for earlier than the one shown is older news.
  const asked = useRef(0), shown = useRef(0);
  const put = (turn: number, next: Partial<typeof got>) => { if (turn > shown.current) { shown.current = turn; setGot((was) => ({ ...was, ...next })); } };

  const read = useCallback(async () => {
    const turn = ++asked.current;
    const now = await api.messagePins(account, org, conversation).catch(() => undefined);
    // It could not be read: what is shown may still be right.
    if (now !== undefined) put(turn, now ?? { canPin: false, pins: [] });
  }, [account, org, conversation]);

  useEffect(() => {
    if (!ready) return;
    void read();
    const offs = [
      mini.on?.("portal.event", (e) => {
        if (e?.account !== account || bare(String(e.orgId ?? "")) !== org || e.targetId !== conversation) return;
        // A pinned message that was corrected reads as it does now; one taken back is no longer pinned.
        const message = (e.detail as { message?: unknown } | undefined)?.message;
        if (e.action === "message.pinned" || (e.action === "message.changed" && held.current.some((p) => p.id === message))) void read();
      }),
      mini.on?.("portal.resync", (e) => { if (!e?.account || e.account === account) void read(); }),
    ];
    return () => { asked.current++; shown.current = asked.current; for (const off of offs) off?.(); };
  }, [account, org, conversation, ready, read]);

  const set = async (message: string, on: boolean) => {
    const now = await api.pinMessage(account, org, conversation, message, on);
    put(++asked.current, { pins: now });
  };
  return { list: got.pins, ...(got.canPin ? { set } : {}) };
}
