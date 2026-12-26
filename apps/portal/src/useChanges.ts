// The messages of one open conversation follow what their writers correct or take back, live.
import { useCallback, useEffect, useRef } from "preact/hooks";
import type { ChatMessage, Message, MiniEvent } from "@mini/types";
import type { ConversationHandle } from "@mini/sdk";
import { mini } from "./host";
import { bare } from "./util";

/** The most messages one read covers. */
const SPAN = 100;

/** Reads a changed message again, and what is held after news was missed; `onRead` gets what the portal has now. */
export function useChanges({ account, org, conversation, handle, items, ready, onRead }: {
  account: string; org: string; conversation: string; handle: { current: ConversationHandle | null }; items: readonly ChatMessage[]; ready: boolean; onRead: (m: Message[]) => void;
}): void {
  const held = useRef(items), tell = useRef(onRead);
  held.current = items; tell.current = onRead;
  // The last read asked for each message: an earlier one that answers after it is older news.
  const asked = useRef(new Map<number, number>()), count = useRef(0);

  const read = useCallback(async (h: ConversationHandle, seq: number) => {
    const turn = ++count.current;
    asked.current.set(seq, turn);
    const page = await h.history(seq - 1, 1).catch((): ChatMessage[] => []);
    const m = page.find((x): x is Message => !x.pending && x.seq === seq);
    if (m && handle.current === h && asked.current.get(seq) === turn) tell.current([m]);
  }, [handle]);

  useEffect(() => {
    if (!ready) return;
    const ours = (e: MiniEvent) => e.account === account && bare(String(e.orgId ?? "")) === org;
    const seqs = () => held.current.flatMap((m) => (m.pending ? [] : [m.seq]));
    const offs = [
      mini.on?.("portal.event", (e) => {
        const h = handle.current;
        if (!h || e?.action !== "message.changed" || !ours(e) || e.targetId !== conversation) return;
        const seq = (e.detail as { seq?: unknown } | undefined)?.seq;
        if (typeof seq === "number" && seqs().includes(seq)) void read(h, seq);
      }),
      mini.on?.("portal.resync", async (e) => {
        const h = handle.current, all = seqs();
        if (!h || !all.length || (e?.account && e.account !== account)) return;
        const last = Math.max(...all), turn = count.current;
        for (let from = Math.min(...all) - 1; from < last; from += SPAN) {
          const page = await h.history(from, Math.min(SPAN, last - from)).catch(() => null);
          if (!page || handle.current !== h) return;
          tell.current(page.filter((x): x is Message => !x.pending && (asked.current.get(x.seq) ?? 0) <= turn));
        }
      }),
    ];
    return () => { for (const off of offs) off?.(); };
  }, [account, org, conversation, ready, handle, read]);
}
