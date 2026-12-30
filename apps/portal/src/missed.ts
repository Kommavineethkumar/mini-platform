// "Something may have changed that nobody told of": one place to hear it, for everything that reads itself again by the portal's events.
import { mini } from "./host";
import { bare } from "./util";

/**
 * `again()` when changes in this organisation may have been missed: the host's feed had a gap (`portal.resync`), or this page did not
 * hear the host for a while, because the computer slept, Mini was started again or it had too much to tell. Returns the stop function.
 */
export function onMissed(account: string, org: string, again: () => void): () => void {
  const offs: ((() => void) | undefined)[] = [];
  try {
    offs.push(mini.on?.("portal.resync", (e) => {
      if ((!e?.account || e.account === account) && (typeof e?.orgId !== "string" || bare(e.orgId) === bare(org))) again();
    }));
    offs.push(mini.onResync?.(again));
  } catch { /* no host events: it is read again when it is opened again */ }
  return () => { for (const off of offs) off?.(); };
}
