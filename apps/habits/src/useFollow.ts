// The habits that tick themselves, looked at when Habits is opened, comes back on screen or is clicked into again. Never on a timer.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { TICKERS, type Ticker } from "./core";
import { ASKS, type Followed } from "./follow";

/** `on`: whether any habit ticks itself. `look` asks at once and answers what was ticked. */
export function useFollow(on: boolean, look: () => Promise<Followed[]>, onTicked: (ticked: Followed[]) => void): void {
  const now = useRef({ look, onTicked }), busy = useRef(false);
  now.current = { look, onTicked };
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const ask = async () => {
      if (busy.current) return;
      busy.current = true;
      // Nothing to say when it fails: the person can always tick it, and the next look counts what this one missed.
      const ticked = await now.current.look().catch(() => []);
      busy.current = false;
      if (!gone && ticked.length) now.current.onTicked(ticked);
    };
    const back = () => void ask(), off = mini.onActive((active) => { if (active) back(); });
    window.addEventListener("focus", back);
    return () => { gone = true; off(); window.removeEventListener("focus", back); };
  }, [on]);
}

/** The apps on this device a habit can tick itself with. */
export function useTickers(): Ticker[] {
  const [there, setThere] = useState<Ticker[]>([]);
  useEffect(() => {
    let gone = false;
    void mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).then((l) => {
      const ids = new Set((Array.isArray(l?.actions) ? l.actions : []).map((a) => a?.id));
      if (!gone) setThere(TICKERS.filter((t) => ids.has(ASKS[t].action)));
    }, () => { /* cannot tell: nothing is offered */ });
    return () => { gone = true; };
  }, []);
  return there;
}
