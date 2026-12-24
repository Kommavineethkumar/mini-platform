// Undo for a message just sent (Labs, with "Conversations as briefs"). The person pressed Send, so it will go: it waits a few
// seconds first, and goes at once when they send another, leave the conversation or hide the window. Nothing is ever dropped:
// what could not be sent goes back to where it was written.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Address, PendingMessage } from "@mini/types";
import { mini } from "@mini/sdk";

export const HOLD_MS = 5_000;
export interface Held {
  message: PendingMessage;
  /** Undo is over and it is on its way. */
  going: boolean;
}
interface Job { message: PendingMessage; run: () => Promise<boolean>; back: () => void }
let count = 0;

export interface HeldSend {
  held: Held | null;
  hold: (o: { conversation: string; from: Address; body: string; subject?: string; replyTo?: string }, run: Job["run"], back: Job["back"]) => void;
  /** Takes it back; false when it has already gone. */
  undo: () => boolean;
}

export function useHeldSend(on: boolean): HeldSend {
  const [held, setHeld] = useState<Held | null>(null);
  const job = useRef<Job | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const live = useRef(true);

  const go = useCallback(() => {
    clearTimeout(timer.current);
    const j = job.current;
    job.current = null;
    if (!j) return;
    if (live.current) setHeld({ message: j.message, going: true });
    const over = (ok: boolean) => {
      if (live.current) setHeld((h) => (h?.message === j.message ? null : h));
      if (!ok) j.back();
    };
    j.run().then(over, () => over(false));
  }, []);

  const hold = useCallback<HeldSend["hold"]>((o, run, back) => {
    go();
    const message: PendingMessage = { pending: true, clientId: `held:${++count}`, at: Date.now(), ...o };
    job.current = { message, run, back };
    setHeld({ message, going: false });
    timer.current = setTimeout(go, HOLD_MS);
  }, [go]);

  const undo = useCallback(() => {
    clearTimeout(timer.current);
    const j = job.current;
    job.current = null;
    if (!j) return false;
    setHeld(null);
    j.back();
    return true;
  }, []);

  useEffect(() => { if (!on) go(); }, [on, go]);
  useEffect(() => {
    live.current = true;
    const hidden = () => { if (document.visibilityState === "hidden") go(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", go);
    const off = mini.on("visibility", (v) => { if (!v) go(); });
    return () => {
      live.current = false;
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", go);
      off();
      go();
    };
  }, [go]);
  return { held, hold, undo };
}
