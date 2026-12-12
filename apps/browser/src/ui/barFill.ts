// The Browser's answer to the bar's fills (core/barFill.ts), read from what the view holds when the bar asks.
import { useEffect, useRef } from "preact/hooks";
import { browserFill, type FillAnswer, type FillAsk, type FillTab } from "../core/barFill";

/** The part of `mini.bar` this uses; absent with an older SDK, and then nothing is filled. */
export interface FillBarLike { onFill?: (h: (req: FillAsk) => FillAnswer | null) => () => void }

/** Answer the bar's fills with the tab in front when it asks (`read` gives it). */
export function useBarFill(read: () => FillTab, bar: FillBarLike | undefined): void {
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onFill) return;
    return bar.onFill((req) => browserFill(req, held.current()));
  }, [bar]);
}
