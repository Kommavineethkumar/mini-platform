import { useEffect, useState } from "preact/hooks";
import { mini } from "./host";
import { updatedWords } from "./live";

/** How often the words are redrawn. The timer runs only while the shell shows the Portal (`mini.activeInterval`). */
export const UPDATED_TICK_MS = 10_000;

/** "Updated just now", fed by the live coalescer's last flush (`liveAt`); nothing until a change has arrived. */
export function LiveUpdated({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!(at > 0)) return;
    return mini.activeInterval?.(() => setNow(Date.now()), UPDATED_TICK_MS, { resume: "always" });
  }, [at]);
  const words = updatedWords(at, Math.max(now, at));
  return words ? <span class="ell" data-testid="live-updated" title="When a change from your organisation last refreshed this view">{words}</span> : null;
}
