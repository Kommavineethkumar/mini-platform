// What another app answers, read while the view is on screen: again each time it is shown, and at once in another workspace.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { LoadOptions } from "../ask";

/** `who` says what is asked about: `load` runs again when it changes. The last answer stays while a newer one is on its way. */
export function useWhileShown<T>(who: string, load: (o: LoadOptions) => Promise<T>): { found: T | undefined; read: (fresh: boolean) => void; /** What is known now, in place of any answer on its way. */ put: (v: T) => void } {
  const [found, setFound] = useState<T>(), reading = useRef({ read: (_fresh: boolean): void => {}, stop: (): void => {} });
  useEffect(() => {
    let run: AbortController | undefined, shown = false;
    const stop = () => run?.abort();
    const read = (fresh: boolean) => {
      stop();
      const mine = new AbortController();
      run = mine;
      load({ signal: mine.signal, fresh }).then((v) => { if (!mine.signal.aborted) setFound(() => v); }, () => { /* stopped: a newer one is on its way, or the page has gone */ });
    };
    reading.current = { read, stop };
    const offActive = mini.onActive((active) => {
      if (!active) { stop(); return; }
      read(shown);
      shown = true;
    });
    // Another workspace holds other things: the ones of this one go at once.
    const offContext = mini.on("context", () => { setFound(undefined); if (mini.visible) read(false); });
    return () => { stop(); offActive(); offContext(); };
  }, [who]);
  return { found, read: (fresh) => reading.current.read(fresh), put: (v) => { reading.current.stop(); setFound(() => v); } };
}
